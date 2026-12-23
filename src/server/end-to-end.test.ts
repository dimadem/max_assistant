/** The real tools on the real bridge, which runs in a fake Max. */

import { expect, test } from "bun:test";
import { bridgeBox, FakeBox, FakePatcher, startBridge, startMax, visit } from "../bridge/fake-max.ts";
import { openServer } from "./test-client.ts";

const named = (varname: string, text: string) => Object.assign(new FakeBox(text, 0, null), { varname });

/** An agent, and a Max with these patches open behind the window of the bridge. `run` gives the data of an answer and throws an error. */
async function start(...open: FakePatcher[]) {
	const host = bridgeBox();
	startMax(new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [host]), ...open);
	const { call } = await openServer(startBridge(host, "standalone"), "2025-11-25");
	const run = async (name: string, args: object) => {
		const { isError, text } = await call(name, args);
		if (isError) throw new Error(text);
		return JSON.parse(text);
	};
	return { call, run };
}

test("an agent builds, connects and deletes, works in a subpatcher, and loses it", async () => {
	const { call, run } = await start();
	const main = new FakePatcher("main", "No Such Disk:/main.maxpat");
	visit(main);
	const top = { patch: { title: "main", path: "/Volumes/No Such Disk/main.maxpat" }, level: [] };
	const inSub = { ...top, level: ["voice"] };
	const cord = { from: "osc", outlet: 0, to: "out", inlet: 1 };

	const objects = [
		{ name: "osc", text: "cycle~ 440" },
		{ name: "out", text: "dac~" },
		{ name: "sub", text: "p voice" },
	];
	expect(await run("create_objects", { objects, connections: [{ ...cord, inlet: 0 }] })).toEqual({
		...top,
		objects: objects.map(({ name }) => ({ name, id: name })),
		connected: 1,
		failed: { objects: [], connections: [] },
	});
	expect(await run("connect_objects", cord)).toEqual(top);
	expect(await run("get_object_connections", { id: "osc" })).toMatchObject({
		object: { text: "cycle~ 440" },
		outputs: [{ ...cord, inlet: 0 }, cord],
	});
	expect((await call("connect_objects", { ...cord, outlet: 7 })).text).toContain("Max refused the cord");
	expect(await run("disconnect_objects", cord)).toEqual(top);

	expect(await run("open_subpatcher", { id: "sub" })).toEqual({ ...inSub, objects: [], connections: [] });
	expect(await run("create_objects", { objects: [{ name: "gain", text: "*~ 0.5" }] })).toMatchObject(inSub);
	expect(await run("delete_object", { id: "gain" })).toEqual(inSub);

	main.fill([]); // Max reads the file again, and there is no such subpatcher in it
	const lost = await call("create_objects", { objects: [{ text: "button" }] });
	expect(lost).toEqual({ isError: true, text: expect.stringContaining("The subpatcher you were in is gone") });
	expect(await run("get_patch_context", {})).toEqual({ ...top, objects: [], connections: [] });
	expect(await run("list_patches", {})).toEqual({ patches: [{ ...top.patch, target: true }] });
});

test("a box of the patch the user went to is not deleted for one of the same id in the patch the agent read", async () => {
	const [main, other] = ["main", "other"].map((name) => new FakePatcher(name, "", [named("mcp", "button")]));
	const { call, run } = await start();
	if (!main || !other) throw new Error("no patches");
	visit(main);
	expect(await run("get_patch_context", {})).toMatchObject({ patch: { title: "main" }, objects: [{ id: "mcp" }] });
	visit(other);
	const { isError, text } = await call("delete_object", { id: "mcp" });
	expect({ isError, text }).toEqual({
		isError: true,
		text: expect.stringMatching(/you were in "main".* go to "other"/),
	});
	expect([main.boxes.length, other.boxes.length]).toEqual([1, 1]);
	expect(await run("get_patch_context", {})).toMatchObject({ patch: { title: "other" } });
	expect(await run("delete_object", { id: "mcp" })).toEqual({ patch: { title: "other", path: null }, level: [] });
	expect([main.boxes.length, other.boxes.length]).toEqual([1, 0]);
});

test("a patchcord of a refused box is not made to the box that has its name", async () => {
	const main = new FakePatcher("main", "", [named("osc", "cycle~"), named("vol", "*~")]);
	const { call } = await start(main);
	visit(main);
	const cord = { from: "osc", outlet: 0, to: "vol", inlet: 0 };
	const { isError, text } = await call("create_objects", {
		objects: [
			{ name: "osc", text: "js osc.js" },
			{ name: "out", text: "dac~" },
		],
		connections: [cord, { ...cord, from: "vol", to: "out" }],
	});
	expect(isError).toBe(true);
	expect(JSON.parse(text)).toEqual({
		error: "2 item(s) failed — see failed",
		patch: { title: "main", path: null },
		level: [],
		objects: [{ name: "out", id: "out" }],
		connected: 1,
		failed: {
			objects: [{ name: "osc", error: expect.stringContaining("by hand") }],
			connections: [{ ...cord, error: 'the box "osc" was refused: see failed.objects' }],
		},
	});
	expect(main.cords.map(({ src, dst }) => [src.varname, dst.varname])).toEqual([["vol", "out"]]);
});

test("open patches and none chosen: they are named, and no new one is opened", async () => {
	const main = new FakePatcher("main", "");
	const { call, run } = await start(main, new FakePatcher("other", ""));
	const objects = [{ text: "button" }];
	for (const [tool, args] of [
		["get_patch_context", {}],
		["create_objects", { objects }],
	] as const) {
		const { isError, text } = await call(tool, args);
		expect({ isError, text }).toEqual({
			isError: true,
			text: expect.stringContaining('Open patches: "main", "other"'),
		});
	}
	expect((await run("list_patches", {})).patches).toHaveLength(2);
	await run("select_patch", { title: "main" });
	expect(await run("create_objects", { objects })).toMatchObject({ patch: { title: "main" }, connected: 0 });
	expect(main.boxes.length).toBe(1);
});

test("the text of a message is what was asked for, and the id is the name in plain characters", async () => {
	const main = new FakePatcher("main", "");
	const { run } = await start(main);
	visit(main);
	const reply = await run("create_objects", {
		objects: [
			{ name: "to osc!", box: "message", text: "message to osc" },
			{ name: "to-osc?", text: "message 440" },
			{ name: "print", text: "print" },
		],
		connections: [
			{ from: "to osc!", outlet: 0, to: "print", inlet: 0 },
			{ from: "to-osc?", outlet: 0, to: "print", inlet: 0 },
		],
	});
	expect(reply).toMatchObject({
		objects: [{ id: "to_osc_" }, { id: "to_osc__2" }, { id: "print" }],
		connected: 2,
	});
	expect(main.boxes.map(({ shown }) => shown)).toEqual(["message to osc", "440", null]);
});
