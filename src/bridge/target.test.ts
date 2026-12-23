/** Which patch, and which level of it, the commands of a standalone bridge act on. */

import { beforeEach, describe, expect, test } from "bun:test";
import {
	bridgeBox,
	FakeBox,
	FakePatcher,
	openWindow,
	printed,
	type RunningBridge,
	sent,
	startBridge,
	startMax,
	visit,
} from "./fake-max.ts";

const box = (text: string, x: number) => new FakeBox(text, x, null);
const subpatcher = (name: string, x: number, ...boxes: FakeBox[]) =>
	new FakeBox(`p ${name}`, x, new FakePatcher(name, "", boxes));
const BUTTON = { box: "object", text: "button", name: null, x: 90, y: 0 } as const;
const NOT_OPEN = "but it is not open";
const MOVED = "The user went to another patch, and nothing was done";
const GONE = "The subpatcher you were in is gone";

let bridge: RunningBridge;
let extras: FakePatcher; // hosts the bridge
let main: FakePatcher;
let other: FakePatcher;
const context = async () => (await bridge.run("get_context", {})).context;
const create = async () => (await bridge.run("create_objects", { objects: [BUTTON], connections: [] })).context;
const refusedCreate = () => bridge.refused("create_objects", { objects: [BUTTON], connections: [] });
const select = (title: string | null) => bridge.run("select_patch", { title, path: null });
const titles = async () => (await bridge.run("list_patches", {})).patches.map(({ title }) => title);
/** Goes into the first subpatcher of the level. */
async function enter(): Promise<string[]> {
	const id = (await context()).boxes.find((one) => one.subpatcher)?.id ?? "";
	return (await bridge.run("open_subpatcher", { id })).context.level;
}

beforeEach(async () => {
	const host = bridgeBox();
	extras = new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [host]);
	main = new FakePatcher("main", "HD:/main.maxpat", [box("cycle~", 0), subpatcher("sub", 60, box("dac~", 0))]);
	other = new FakePatcher("other", "HD:/other.maxpat", [box("button", 0)]);
	startMax(extras, other);
	bridge = startBridge(host, "standalone");
	visit(main); // main, extras, other
	await select("main");
});

describe("the target", () => {
	test("Max read the file again, out of sight of the bridge: work goes on, with new ids", async () => {
		const [old] = (await context()).boxes;
		main.fill([box("cycle~", 0)]);
		expect(await bridge.refused("delete_object", { id: old?.id ?? "" })).toContain("the ids may be new");
		expect((await context()).boxes).toMatchObject([{ maxclass: "cycle~" }]);
		await create();
		expect([main.boxes.length, other.boxes.length, printed.lines]).toEqual([2, 1, 0]);
	});

	test("the chosen patch was closed: refused until its file is open again, never another patch", async () => {
		main.close();
		for (let i = 0; i < 3; i++) expect(await refusedCreate()).toContain(NOT_OPEN);
		expect((await bridge.run("list_patches", {})).patches).toEqual([
			{ title: "other", path: "HD:/other.maxpat", target: false },
		]);
		visit(other);
		expect(await refusedCreate()).toContain(NOT_OPEN);
		expect([other.boxes.length, printed.lines]).toEqual([1, 14]);
		const reopened = new FakePatcher("main", "HD:/main.maxpat");
		openWindow(reopened, extras);
		expect((await create()).patch).toEqual({ title: "main", path: "HD:/main.maxpat" });
		expect(reopened.boxes.length).toBe(1);
	});

	test("close_patch and open_patch keep the target locked to the file, and ask nothing of the closed patch", async () => {
		visit(other);
		expect(await bridge.run("close_patch", {})).toEqual({
			patch: { title: "main", path: "HD:/main.maxpat" },
		});
		expect(await refusedCreate()).toContain(NOT_OPEN);
		await bridge.run("open_patch", { path: "HD:/new.maxpat" });
		expect(await refusedCreate()).toContain(NOT_OPEN);
		openWindow(new FakePatcher("new", "HD:/new.maxpat"), extras);
		expect((await create()).patch).toEqual({ title: "new", path: "HD:/new.maxpat" });
		expect([other.boxes.length, printed.lines]).toEqual([1, 0]);
	});

	test("following the focus: the patch the user was in, also of two empty ones of one title", async () => {
		const [one, two] = [new FakePatcher("Untitled"), new FakePatcher("Untitled")];
		visit(one);
		visit(two);
		await select(null);
		const { patches } = await bridge.run("list_patches", {});
		expect(patches.map(({ title, target }) => [title, target])).toEqual([
			["other", false],
			["Untitled", true],
			["Untitled", false],
			["main", false],
		]);
		await create();
		await create();
		expect([one.boxes.length, two.boxes.length]).toEqual([0, 2]);
		two.close();
		expect(await refusedCreate()).toContain(NOT_OPEN);
		visit(one);
		expect(await refusedCreate()).toContain(MOVED);
		await create();
		expect([one.boxes.length, printed.lines]).toEqual([1, 14]);
	});

	test("a patch that is not the target closes without a line in the console", async () => {
		visit(other);
		other.close();
		visit(main);
		await create();
		expect(printed.lines).toBe(0);
	});

	test("without a patch nothing is opened to read, and a new one to edit", async () => {
		const host = bridgeBox();
		startMax(new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [host]));
		bridge = startBridge(host, "standalone");
		expect(await bridge.run("get_context", {})).toMatchObject({
			context: { patch: null, level: [] },
			note: expect.any(String),
		});
		expect(await create()).toMatchObject({
			patch: { title: "assistant work", path: null },
			level: [],
			boxes: [{ maxclass: "button" }],
		});
		expect(await titles()).toEqual(["assistant work"]);
	});
});

describe("no patch was chosen, and some are open", () => {
	beforeEach(() => {
		const host = bridgeBox();
		extras = new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [host]);
		startMax(extras, main, other);
		bridge = startBridge(host, "standalone");
	});

	test("reading and editing name them and create nothing, until one is chosen", async () => {
		const id = "osc";
		const errors = [
			await bridge.refused("get_context", {}),
			await refusedCreate(),
			await bridge.refused("delete_object", { id }),
			await bridge.refused("open_subpatcher", { id }),
		];
		for (const error of errors) expect(error).toMatch(/Open patches: "main", "other"\. .*select_patch/);
		expect(await titles()).toEqual(["main", "other"]);
		expect([main.boxes.length, other.boxes.length]).toEqual([2, 1]);
		await select("other");
		expect((await create()).patch?.title).toBe("other");
	});

	test("nor when the last one closed and the focus is followed", async () => {
		visit(main);
		await context();
		main.close();
		await select(null);
		expect(await refusedCreate()).toContain('Open patches: "other"');
		visit(other);
		expect(await refusedCreate()).toContain(MOVED);
		expect((await create()).patch?.title).toBe("other");
	});

	test("when that was the only one, an edit opens a new one and is not refused", async () => {
		visit(main);
		await context();
		main.close();
		other.close();
		await select(null);
		expect((await create()).patch?.title).toBe("assistant work");
	});
});

describe("the user goes to another patch while the focus is followed", () => {
	const named = (varname: string, text: string) => Object.assign(box(text, 0), { varname });
	const cord = { from: "mcp", outlet: 0, to: "out", inlet: 0 };
	const counts = () => [main, other].map(({ boxes, cords }) => [boxes.length, cords.length]);
	beforeEach(async () => {
		await select(null);
		for (const patch of [main, other]) {
			const [osc, out] = [named("mcp", "cycle~"), named("out", "dac~")];
			patch.fill([osc, out, Object.assign(subpatcher("sub", 60), { varname: "sub" })]);
			patch.connect(osc, 0, out, 0);
		}
	});

	test("every edit and open_subpatcher is refused once, does nothing and names both patches", async () => {
		const commands = [
			() => bridge.call("delete_object", { id: "mcp" }),
			() => bridge.call("disconnect_objects", cord),
			() => bridge.call("connect_objects", { ...cord, inlet: 1 }),
			() => bridge.call("create_objects", { objects: [BUTTON], connections: [] }),
			() => bridge.call("open_subpatcher", { id: "sub" }),
		];
		for (const command of commands) {
			visit(main);
			await context();
			visit(other);
			const reply = await command();
			const error = reply.ok ? "" : reply.error;
			expect(error).toContain(MOVED);
			expect(error).toContain('you were in "main" (HD:/main.maxpat), edits go to "other" (HD:/other.maxpat)');
		}
		expect(counts()).toEqual([
			[3, 1],
			[3, 1],
		]);
		await bridge.run("delete_object", { id: "mcp" });
		expect(counts()).toEqual([
			[3, 1],
			[2, 0],
		]);
	});

	test("one who saw no patch yet is not refused", async () => {
		const host = bridgeBox();
		startMax(new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [host]), main, other);
		bridge = startBridge(host, "standalone");
		visit(main);
		visit(other);
		await bridge.run("delete_object", { id: "mcp" });
		expect(counts()[1]).toEqual([2, 0]);
	});

	test("reading at the top level shows the other patch, and edits go on there", async () => {
		await context();
		visit(other);
		expect((await context()).patch?.title).toBe("other");
		expect((await create()).patch?.title).toBe("other");
	});

	test("reading in a subpatcher is refused", async () => {
		await bridge.run("open_subpatcher", { id: "sub" });
		visit(other);
		expect(await bridge.refused("get_context", {})).toContain(MOVED);
		expect(await context()).toMatchObject({ patch: { title: "other" }, level: [] });
	});

	test("a patch the caller chose counts as seen, whatever it saw before", async () => {
		await context();
		await select("other");
		expect((await create()).patch?.title).toBe("other");
		visit(main);
		await select(null);
		expect((await create()).patch?.title).toBe("main");
		await bridge.run("open_patch", { path: "HD:/new.maxpat" });
		openWindow(new FakePatcher("new", "HD:/new.maxpat"), extras);
		expect((await create()).patch?.title).toBe("new");
	});
});

describe("open_patch: a file Max has not shown yet", () => {
	const path = "HD:/new.maxpat";
	const open = async () => (await bridge.run("open_patch", { path })).asked;
	const asks = () => sent.map(([receiver, message, , file]) => [receiver, message, file]);

	test("is not asked for again, or Max would open a second copy; the target stays locked to it", async () => {
		expect([await open(), await open()]).toEqual([true, false]);
		expect(asks()).toEqual([["max", "openfile", path]]);
		expect(await refusedCreate()).toContain("do not repeat open_patch");
		await select("other");
		expect([await titles(), await open()]).toEqual([["other", "main"], false]);
		expect(await refusedCreate()).toContain(NOT_OPEN);
	});

	test("is asked for again once it was seen and closed", async () => {
		await open();
		const opened = new FakePatcher("new", path);
		openWindow(opened, extras);
		expect(await titles()).toContain("new");
		opened.close();
		expect(await refusedCreate()).toContain("it was closed");
		expect(await open()).toBe(true);
	});

	test("is asked for again when the user was back at Max and it was not there: Max could not open it", async () => {
		await open();
		visit(other);
		expect(await open()).toBe(true);
	});
});

describe("Max in the background: the open patches", () => {
	test("behind the bridge's window and behind every patch known before; not one in front of them all", async () => {
		openWindow(new FakePatcher("hidden", "HD:/hidden.maxpat"), null);
		openWindow(new FakePatcher("between", "HD:/between.maxpat"), main);
		// hidden, main, between, extras, other
		expect(await titles()).toEqual(["other", "main", "between"]);
		expect(await titles()).toEqual(["other", "main", "between"]);
	});

	test("a closed one is asked once", async () => {
		await titles();
		other.close();
		expect(await titles()).toEqual(["main"]);
		expect(await titles()).toEqual(["main"]);
		expect(printed.lines).toBe(14);
	});
});

describe("the level inside the target", () => {
	test("is found again when Max read the file, or one command says that it is gone", async () => {
		expect(await enter()).toEqual(["sub"]);
		main.fill([subpatcher("sub", 60, box("button", 0))]);
		expect(await context()).toMatchObject({ level: ["sub"], boxes: [{ maxclass: "button" }] });
		main.fill([box("cycle~", 0)]);
		expect(await refusedCreate()).toContain(GONE);
		expect((await create()).level).toEqual([]);
		expect(printed.lines).toBe(0);
	});

	test("is found again two levels down, and in the file opened anew", async () => {
		const deep = () => subpatcher("sub", 60, subpatcher("deep", 5, box("dac~", 0)));
		main.fill([deep()]);
		await enter();
		expect(await enter()).toEqual(["sub", "deep"]);
		main.fill([deep(), box("button", 0)]);
		expect((await context()).level).toEqual(["sub", "deep"]);
		main.close();
		expect(await refusedCreate()).toContain(NOT_OPEN);
		openWindow(new FakePatcher("main", "HD:/main.maxpat", [deep()]), extras);
		expect((await create()).level).toEqual(["sub", "deep"]);
	});

	test("reading a patch says that the level is gone as an edit does, once", async () => {
		await enter();
		main.fill([box("cycle~", 0)]);
		expect(await bridge.refused("get_context", {})).toContain(GONE);
		expect((await context()).level).toEqual([]);
	});

	test("the box moved: still there", async () => {
		await enter();
		const [, sub] = main.boxes;
		if (sub) sub.rect = [400, 0, 450, 22];
		expect((await context()).level).toEqual(["sub"]);
		main.fill([subpatcher("sub", 400), subpatcher("old place", 60)]); // saved, and read again
		expect((await context()).level).toEqual(["sub"]);
	});

	test("another subpatcher in its place is not taken for it", async () => {
		main.fill([subpatcher("osc", 60)]);
		await enter();
		const filter = subpatcher("filter", 60);
		main.fill([filter]);
		expect(await refusedCreate()).toContain(GONE);
		expect(filter.inside?.boxes).toEqual([]);
	});

	test("the box was deleted: another one in its place is not taken for it", async () => {
		const [entered, twin] = [subpatcher("sub", 60), subpatcher("sub", 60)];
		main.fill([entered, twin]);
		await enter();
		main.remove(entered);
		expect(await refusedCreate()).toContain(GONE);
		expect(twin.inside?.boxes).toEqual([]);
	});

	test("read again with two boxes that fit: neither is taken", async () => {
		await enter();
		main.fill([subpatcher("sub", 60), subpatcher("sub", 60)]);
		expect(await bridge.refused("get_context", {})).toContain(GONE);
	});

	test("the user went to another patch: refused, and nothing is created anywhere", async () => {
		await select(null);
		await enter();
		other.fill([subpatcher("sub", 60)]); // where the one in main is
		visit(other);
		const error = await refusedCreate();
		expect(error).toContain(MOVED);
		const levels = [main, main.boxes[1]?.inside, other, other.boxes[0]?.inside];
		expect(levels.map((level) => level?.boxes.length)).toEqual([2, 1, 1, 0]);
		expect(await create()).toMatchObject({ patch: { title: "other" }, level: [] });
	});

	test("the user went to another patch and came back: still inside", async () => {
		await select(null);
		await enter();
		visit(other);
		visit(main);
		expect(await create()).toMatchObject({ patch: { title: "main" }, level: ["sub"] });
	});
});
