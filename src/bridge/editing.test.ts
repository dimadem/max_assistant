/** The commands that edit, in a patch whose user has just been in it. */

import { beforeEach, describe, expect, test } from "bun:test";
import type { BridgeCommands } from "../shared/bridge-contract.ts";
import { bridgeBox, FakeBox, FakePatcher, type RunningBridge, startBridge, startMax, visit } from "./fake-max.ts";

type NewBox = BridgeCommands["create_objects"]["params"]["objects"][number];
type Cords = BridgeCommands["create_objects"]["params"]["connections"];
const box = (text: string, x: number) => new FakeBox(text, x, null);
const named = (varname: string, text: string, x: number) => Object.assign(box(text, x), { varname });
const object = (name: string | null, text: string): NewBox => ({ box: "object", text, name, x: null, y: null });
const cord = (from: string, outlet: number, to: string, inlet: number) => ({ from, outlet, to, inlet });

let bridge: RunningBridge;
let patch: FakePatcher;
const create = (objects: NewBox[], connections: Cords) => bridge.run("create_objects", { objects, connections });
const contextOf = async () => (await bridge.run("get_context", {})).context;
/** How often the patch was marked as modified. */
const marks = () => patch.got.filter((message) => message === "dirty").length;

beforeEach(() => {
	const host = bridgeBox();
	startMax(new FakePatcher("Max Assistant Bridge", "HD:/bridge.maxpat", [host]));
	bridge = startBridge(host, "standalone");
	patch = new FakePatcher("main", "HD:/main.maxpat");
	visit(patch);
});

describe("create_objects: the text", () => {
	test("of an object goes to Max as one string, for Max to read", async () => {
		for (const text of ["scale 0 127 0. 1.", "print a, b", 'print "my file.wav" @popup 1'])
			await create([object(null, text)], []);
		expect(patch.boxes.map(({ typed }) => typed)).toEqual([
			"scale 0 127 0. 1.",
			"print a, b",
			'print "my file.wav" @popup 1',
		]);
	});

	test("of a message and a comment is kept as it is, and read back", async () => {
		const texts = ["1 10, 0 500", "0. 1. $1; max quit", ""];
		for (const kind of ["message", "comment"] as const) {
			patch.fill([]);
			const { context } = await create(
				texts.map((text) => ({ ...object(null, text), box: kind })),
				[],
			);
			expect(patch.boxes.map(({ typed, shown }) => [typed, shown])).toEqual(texts.map((text) => [kind, text]));
			expect(context.boxes.map(({ text }) => text)).toEqual(texts);
		}
	});

	test("that starts with @ is set in atoms: @text would take it for an attribute", async () => {
		const { context } = await create([{ ...object("at", "@phase 0.5, bang;"), box: "message" }], []);
		expect(patch.boxes[0]?.set).toEqual(["@phase", 0.5, ",", "bang", ";"]);
		expect(context.boxes).toMatchObject([{ id: "at", maxclass: "message", text: "@phase 0.5, bang;" }]);
	});
});

describe("create_objects", () => {
	test("makes boxes and cords, laid out by flow below what is there", async () => {
		patch.fill([box("button", 100)]);
		const reply = await create([object("osc", "cycle~ 440"), object("out", "dac~")], [cord("osc", 0, "out", 1)]);
		expect(reply).toMatchObject({
			objects: [
				{ name: "osc", id: "osc" },
				{ name: "out", id: "out" },
			],
			connected: 1,
			failed: { objects: [], connections: [] },
			context: { patch: { title: "main" }, level: [], connections: [cord("osc", 0, "out", 1)] },
		});
		expect(reply.context.boxes.map(({ rect: [x, y] }) => [x, y])).toEqual([
			[100, 0],
			[100, 62],
			[100, 112],
		]);
	});

	test("builds what it can and lists the rest; a cord to a box that failed goes to no other of that name", async () => {
		patch.fill([named("osc", "cycle~", 0)]);
		const reply = await create(
			[object("osc", "nosuchobject 1"), object("gain", "*~ 0.5"), object(null, "")],
			[cord("osc", 0, "gain", 0), cord("gain", 7, "gain", 0)],
		);
		expect(reply.objects).toEqual([{ name: "gain", id: "gain" }]);
		expect(reply.failed).toEqual({
			objects: [
				{ name: "osc", error: expect.stringContaining('"nosuchobject" is not a Max object') },
				{ name: null, error: "empty text" },
			],
			connections: [
				{ ...cord("osc", 0, "gain", 0), error: "source object not found: osc" },
				{ ...cord("gain", 7, "gain", 0), error: expect.stringContaining("Max refused the cord") },
			],
		});
		expect(patch.boxes.map(({ varname }) => varname)).toEqual(["osc", "gain"]);
	});

	test("a name that is taken gets a number, a box without a name one of its kind", async () => {
		patch.fill([named("osc", "cycle~", 0)]);
		const message: NewBox = { ...object(null, "bang"), box: "message" };
		const { objects } = await create([object("osc", "cycle~"), object(null, "button"), message], []);
		expect(objects).toEqual([
			{ name: "osc", id: "osc_2" },
			{ name: null, id: "mcp" },
			{ name: null, id: "message" },
		]);
	});

	test("with cords alone joins boxes that are there", async () => {
		patch.fill([named("osc", "cycle~", 0), named("out", "dac~", 60)]);
		expect(await create([], [cord("osc", 0, "out", 0)])).toMatchObject({ objects: [], connected: 1 });
		expect(patch.cords.length).toBe(1);
	});
});

describe("ids", () => {
	test("two buttons in one place are two boxes", async () => {
		patch.fill([box("button", 10), box("button", 10), named("osc", "cycle~", 10)]);
		const [first = "", second = ""] = (await contextOf()).boxes.map(({ id }) => id);
		expect(first).not.toBe(second);
		await bridge.run("connect_objects", cord("osc", 0, first, 0));
		expect(await bridge.refused("disconnect_objects", cord("osc", 0, second, 0))).toContain("no patchcord");
		const { context } = await bridge.run("connect_objects", cord("osc", 0, second, 0));
		expect(context.connections).toEqual([cord("osc", 0, first, 0), cord("osc", 0, second, 0)]);
		const reply = await bridge.run("delete_object", { id: second });
		expect(reply.context.boxes.map(({ id }) => id)).toEqual([first, "osc"]);
		expect(reply.context.connections).toEqual([cord("osc", 0, first, 0)]);
	});

	test("a varname that looks like an id is given to no other box", async () => {
		patch.fill([named("obj-13", "dac~", 0), ...Array.from({ length: 20 }, (_, i) => box("button", 60 * i))]);
		const ids = (await contextOf()).boxes.map(({ id }) => id);
		expect(new Set(ids).size).toBe(21);
		// Named by the user after the bridge gave the same id to another box.
		const [, first = "", second = ""] = ids;
		const [, one, two] = patch.boxes;
		if (two) two.varname = first;
		const renamed = (await contextOf()).boxes.map(({ id }) => id);
		expect([renamed[2], new Set(renamed).size]).toEqual([first, 21]);
		await bridge.run("delete_object", { id: first });
		expect(patch.boxes.some((left) => left === two)).toBe(false);
		expect(patch.boxes.some((left) => left === one)).toBe(true);
		expect(await bridge.refused("delete_object", { id: second })).toContain("object not found");
	});

	test("a name like an id becomes another varname", async () => {
		patch.fill([box("button", 0)]);
		const { objects } = await create([object("obj-1", "dac~")], []);
		expect(objects).toEqual([{ name: "obj-1", id: "obj_1" }]);
		expect(patch.boxes[1]?.varname).toBe("obj_1");
	});
});

test("the patch is marked as modified by a change, and by nothing else", async () => {
	patch.fill([named("osc", "cycle~", 0), named("out", "dac~", 60)]);
	const cords = [cord("osc", 0, "out", 0)];
	await create([object("a", "button")], []);
	expect(marks()).toBe(1);
	await create([], cords);
	expect(marks()).toBe(2);
	await create([object("b", "nosuchobject")], cords);
	await bridge.run("connect_objects", cord("osc", 0, "out", 0));
	await bridge.refused("connect_objects", cord("osc", 9, "out", 0));
	await bridge.refused("delete_object", { id: "gone" });
	await contextOf();
	expect(marks()).toBe(2);
	await bridge.run("connect_objects", cord("osc", 0, "out", 1));
	await bridge.run("disconnect_objects", cord("osc", 0, "out", 1));
	await bridge.run("delete_object", { id: "a" });
	expect(marks()).toBe(5);
});
