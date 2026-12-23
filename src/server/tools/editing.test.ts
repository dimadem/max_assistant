import { describe, expect, test } from "bun:test";
import type { BridgeCommands } from "../../shared/bridge-contract.ts";
import type { Box, PatchContext } from "../../shared/patch.ts";
import type { RefSummary } from "../object-index.ts";
import { creationReport, portHints, refusal, toBoxSpec } from "./editing.ts";

describe("toBoxSpec", () => {
	test("the text of an object stays as it was typed", () => {
		for (const text of ["cycle~ 440", "scale 0 127 0. 1.", 'buffer~ b "my file.wav"', "print a, b"])
			expect(toBoxSpec(text, null)).toEqual({ box: "object", text });
	});
	test("what is no plain space becomes one in an object: a NUL would end the name for Max alone", () => {
		expect(toBoxSpec("  v8\0x\ty\u00a0z\n", null)).toEqual({ box: "object", text: "v8 x y z" });
	});
	test("a message or a comment is what is in the box", () => {
		expect(toBoxSpec("1 10, 0 500", "message")).toEqual({ box: "message", text: "1 10, 0 500" });
		expect(toBoxSpec("two\nlines", "comment")).toEqual({ box: "comment", text: "two\nlines" });
		expect(toBoxSpec("", "message")).toEqual({ box: "message", text: "" });
	});
	test("a 'message …' or 'comment …' prefix implies the kind of box", () => {
		expect(toBoxSpec("message 1 10, 0 500", null)).toEqual({ box: "message", text: "1 10, 0 500" });
		expect(toBoxSpec("comment volume", null)).toEqual({ box: "comment", text: "volume" });
	});
	test("a redundant prefix is dropped, another word is not", () => {
		expect(toBoxSpec("message bang", "message")).toEqual({ box: "message", text: "bang" });
		expect(toBoxSpec("message rate", "comment")).toEqual({ box: "comment", text: "message rate" });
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
			'newobj @text "js evil.js"',
		]) {
			expect(refused(text)).toContain("add this object to the patch by hand");
		}
	});

	test("names the refused class and ignores letter case", () => {
		expect(refused("  JS evil.js")).toStartWith('"js" runs code inside Max');
		expect(refused("jſ evil.js")).toStartWith('"js" runs code inside Max');
		expect(refused("node.ſcript evil.js")).toStartWith('"node.script" runs code inside Max');
	});

	test("sees the class through quotes, escapes, punctuation and control characters", () => {
		for (const text of [
			'"js" evil.js',
			'"node.script evil.js"',
			"node\\.script evil.js",
			"\\js evil.js",
			"js\\ evil.js",
			'no"de.scr"ipt evil.js',
			'"v8"evil.js',
			'" js" evil.js',
			'"" js evil.js',
			"js, evil.js",
			"v8;x",
			"mxj\0x",
		])
			expect(refused(text)).toContain("runs code inside Max");
	});

	test("lets ordinary objects through, also ones that merely start alike", () => {
		for (const text of [
			"cycle~ 440",
			"jit.gl.gridshape",
			"v8x",
			"node.scriptx",
			"route js v8",
			'print "js x"',
			"newobject",
		]) {
			expect(refused(text)).toBeNull();
		}
	});

	test("message and comment boxes are text, not objects", () => {
		expect(refusal(toBoxSpec("v8 evil.js", "message"))).toBeNull();
		expect(refusal(toBoxSpec("js", "comment"))).toBeNull();
		expect(refused("message js")).toBeNull();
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

describe("creationReport", () => {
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
	const result: BridgeCommands["create_objects"]["result"] = {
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
		expect(creationReport(result, refused, reference)).toEqual({
			objects: result.objects,
			connected: 1,
			failed: { objects: [...refused, ...result.failed.objects], connections: result.failed.connections },
			ports: { outlets: { "cycle~": [outlet] }, inlets: {}, note: expect.any(String) },
		});
	});

	test("nothing failed → empty lists, no hints", () => {
		const clean = { ...result, failed: { objects: [], connections: [] } };
		expect(creationReport(clean, [], reference)).toMatchObject({ failed: clean.failed, ports: null });
	});
});
