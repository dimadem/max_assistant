import { describe, expect, test } from "bun:test";
import type { BridgeCommands } from "../../shared/bridge-contract.ts";
import type { Box, PatchContext } from "../../shared/patch.ts";
import type { RefSummary } from "../object-index.ts";
import { fragmentReport, layout, originBelow, portHints, refusal, toAtoms, toBoxSpec } from "./editing.ts";

describe("toAtoms", () => {
	test("numbers become numbers, words stay symbols", () => {
		expect(toAtoms("prepend 1.5 abc -2 .5 1e3", false)).toEqual(["prepend", 1.5, "abc", -2, 0.5, 1000]);
	});
	test("number-like symbols stay symbols", () => {
		expect(toAtoms("foo 0x10 inf 1.2.3", false)).toEqual(["foo", "0x10", "inf", "1.2.3"]);
	});
	test("whitespace collapses; empty → []", () => {
		expect(toAtoms("   cycle~    440 ", false)).toEqual(["cycle~", 440]);
		expect(toAtoms("   ", false)).toEqual([]);
	});
	test("control characters separate like spaces", () => {
		expect(toAtoms("v8\0x \x01js", false)).toEqual(["v8", "x", "js"]);
	});
	test("commas and semicolons are separate atoms only on request", () => {
		expect(toAtoms("1 10, 0 500;", true)).toEqual([1, 10, ",", 0, 500, ";"]);
		expect(toAtoms("1 10, 0", false)).toEqual([1, "10,", 0]);
	});
});

describe("toBoxSpec", () => {
	test("plain object text", () => {
		expect(toBoxSpec("cycle~ 440", null)).toEqual({ box: "object", atoms: ["cycle~", 440], text: "cycle~ 440" });
	});
	test("explicit message box splits commas into atoms", () => {
		expect(toBoxSpec("1 10, 0 500", "message")).toEqual({
			box: "message",
			atoms: [1, 10, ",", 0, 500],
			text: "1 10, 0 500",
		});
	});
	test("'message …' prefix implies a message box", () => {
		expect(toBoxSpec("message 1 10, 0 500", null)).toMatchObject({ box: "message", text: "1 10, 0 500" });
	});
	test("comment box", () => {
		expect(toBoxSpec("comment volume", null)).toMatchObject({ box: "comment", text: "volume" });
		expect(toBoxSpec("press to play", "comment")).toMatchObject({ box: "comment", text: "press to play" });
	});
	test("explicit box + redundant prefix", () => {
		expect(toBoxSpec("message bang", "message")).toMatchObject({ box: "message", atoms: ["bang"] });
	});
	test("explicit comment keeps a leading 'message' word", () => {
		expect(toBoxSpec("message rate", "comment")).toMatchObject({ box: "comment", text: "message rate" });
	});
});

describe("refusal", () => {
	const refused = (text: string) => refusal(toBoxSpec(text, null));

	test("refuses every object that runs code, with or without arguments", () => {
		for (const text of [
			"js",
			"jsui",
			"v8 evil.js",
			"v8ui",
			"v8.codebox",
			"jstrigger (post(1))",
			"node.script evil.js @autostart 1",
			"node.codebox",
			"mxj net.Evil",
			"mxj~ Evil",
			"jit.gl.lua",
		]) {
			expect(refused(text)).toContain("add this object to the patch by hand");
		}
	});

	test("names the refused class and ignores letter case", () => {
		expect(refused("  JS evil.js")).toStartWith('"js" runs code inside Max');
	});

	test("sees the class through quotes, escapes, punctuation and control characters", () => {
		for (const text of [
			'"js" evil.js',
			'"node.script evil.js"',
			"node\\.script evil.js",
			"js, evil.js",
			"v8;x",
			"mxj\0x",
		])
			expect(refused(text)).toContain("runs code inside Max");
	});

	test("lets ordinary objects through, also ones that merely start alike", () => {
		for (const text of ["cycle~ 440", "jit.gl.gridshape", "v8x", "node.scriptx", "route js v8"]) {
			expect(refused(text)).toBeNull();
		}
	});

	test("message and comment boxes are text, not objects", () => {
		expect(refusal(toBoxSpec("v8 evil.js", "message"))).toBeNull();
		expect(refusal(toBoxSpec("js", "comment"))).toBeNull();
		expect(refused("message js")).toBeNull();
	});
});

describe("layout", () => {
	const box = (id: string, text: string, maxclass = "newobj"): Box => ({
		id,
		maxclass,
		text,
		rect: [0, 0, 60, 22],
		inlets: 2,
		outlets: 1,
		selected: false,
		subpatcher: false,
	});
	const free = (name: string) => ({ name, x: null, y: null });
	const patch = (boxes: Box[], connections: PatchContext["connections"]): PatchContext => ({
		patch: "",
		path: [],
		boxes,
		connections,
	});

	test("rows follow signal flow, columns within a row", () => {
		const out = layout(
			[free("osc"), free("lfo"), free("mul"), free("dac")],
			[
				{ from: "osc", to: "mul" },
				{ from: "lfo", to: "mul" },
				{ from: "mul", to: "dac" },
			],
			{ x: 40, y: 100 },
		);
		const at = Object.fromEntries(out.map((o) => [o.name, [o.x, o.y]]));
		expect(at).toEqual({ osc: [40, 100], lfo: [190, 100], mul: [40, 150], dac: [40, 200] });
	});

	test("keeps explicit coordinates and survives cycles", () => {
		const out = layout(
			[{ name: "a", x: 5, y: 6 }, free("b")],
			[
				{ from: "a", to: "b" },
				{ from: "b", to: "a" },
			],
			{ x: 0, y: 0 },
		);
		expect(out[0]).toMatchObject({ x: 5, y: 6 });
		expect(out[1]?.y).toBeGreaterThanOrEqual(0);
	});

	test("origin goes below existing objects", () => {
		const ctx = patch([{ ...box("a", "x"), rect: [100, 50, 60, 22] }], []);
		expect(originBelow(ctx)).toEqual({ x: 100, y: 112 });
		expect(originBelow(patch([], []))).toEqual({ x: 40, y: 40 });
	});
});

describe("portHints", () => {
	const box = (id: string, maxclass: string, text: string): Box => ({
		id,
		maxclass,
		text,
		rect: [0, 0, 60, 22],
		inlets: null,
		outlets: null,
		selected: false,
		subpatcher: false,
	});
	const ctx: PatchContext = {
		patch: "",
		path: [],
		boxes: [box("osc", "newobj", "cycle~ 440"), box("out", "ezdac~", ""), box("mine", "newobj", "my.abstraction 1")],
		connections: [],
	};

	const page = (name: string, inlets: RefSummary["inlets"], outlets: RefSummary["outlets"]): RefSummary => ({
		name,
		category: "",
		digest: "",
		description: "",
		inlets,
		outlets,
		arguments: [],
		messages: [],
		attributes: [],
		seealso: [],
	});
	const frequency = { id: 0, type: "signal/float", digest: "Frequency" };
	const output = { id: 0, type: "signal", digest: "Output" };
	const left = { id: 0, type: "signal", digest: "Left channel" };
	const pages = [page("cycle~", [frequency], [output]), page("ezdac~", [left], [])];
	const reference = (name: string) => pages.find((p) => p.name === name) ?? null;

	test("source outlets and destination inlets, keyed by object class", () => {
		const hints = portHints([{ from: "osc", outlet: 3, to: "out", inlet: 0 }], ctx, reference);
		expect(hints).toEqual({
			outlets: { "cycle~": [output] },
			inlets: { "ezdac~": [left] },
			note: expect.stringContaining("may have more or fewer"),
		});
	});

	test("no hint when an end of the cord is not in the patch", () => {
		expect(portHints([{ from: "osc", outlet: 0, to: "gone", inlet: 0 }], ctx, reference)).toBeNull();
		expect(portHints([{ from: "gone", outlet: 0, to: "out", inlet: 0 }], ctx, reference)).toBeNull();
	});

	test("an object without a reference page leaves only its side out", () => {
		const hints = portHints([{ from: "mine", outlet: 0, to: "osc", inlet: 5 }], ctx, reference);
		expect(hints).toMatchObject({ outlets: {}, inlets: { "cycle~": [frequency] } });
		expect(portHints([{ from: "mine", outlet: 0, to: "mine", inlet: 9 }], ctx, reference)).toBeNull();
	});

	test("several cords share one entry per class", () => {
		const hints = portHints(
			[
				{ from: "osc", outlet: 1, to: "out", inlet: 0 },
				{ from: "osc", outlet: 2, to: "out", inlet: 1 },
				{ from: "out", outlet: 0, to: "osc", inlet: 0 },
			],
			ctx,
			reference,
		);
		expect(hints).toMatchObject({
			outlets: { "cycle~": [output], "ezdac~": [] },
			inlets: { "ezdac~": [left], "cycle~": [frequency] },
		});
	});
});

describe("fragmentReport", () => {
	const box = (id: string, text: string): Box => ({
		id,
		maxclass: "newobj",
		text,
		rect: [0, 0, 60, 22],
		inlets: null,
		outlets: null,
		selected: false,
		subpatcher: false,
	});
	const outlet = { id: 0, type: "signal", digest: "Output" };
	const reference = (name: string) =>
		name === "cycle~"
			? {
					name,
					category: "",
					digest: "",
					description: "",
					inlets: [],
					outlets: [outlet],
					arguments: [],
					messages: [],
					attributes: [],
					seealso: [],
				}
			: null;

	// "osc" was renamed by the bridge (the name was taken), "gain" already existed.
	const result: BridgeCommands["create_fragment"]["result"] = {
		objects: [{ name: "osc", id: "osc_2" }],
		connected: 1,
		failed: {
			objects: [{ name: "bad", error: '"sine~" is not a Max object' }],
			connections: [
				{ from: "osc", outlet: 4, to: "gain", inlet: 0, error: "Max refused the cord" },
				{ from: "osc", outlet: 0, to: "bad", inlet: 0, error: "object not found: bad" },
			],
		},
		context: {
			patch: "demo",
			path: [],
			boxes: [box("osc", "phasor~"), box("osc_2", "cycle~ 440"), box("gain", "*~ 0.2")],
			connections: [],
		},
	};

	test("lists refused boxes with the bridge's failures and hints the refused cord by its real id", () => {
		const refused = [{ name: "code", error: "refused" }];
		expect(fragmentReport(result, refused, reference)).toEqual({
			objects: result.objects,
			connected: 1,
			failed: { objects: [...refused, ...result.failed.objects], connections: result.failed.connections },
			ports: { outlets: { "cycle~": [outlet] }, inlets: {}, note: expect.any(String) },
		});
	});

	test("nothing failed → empty lists, no hints", () => {
		const clean = { ...result, failed: { objects: [], connections: [] } };
		expect(fragmentReport(clean, [], reference)).toMatchObject({ failed: clean.failed, ports: null });
	});
});
