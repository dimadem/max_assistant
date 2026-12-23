import { describe, expect, test } from "bun:test";
import type { BridgeCommands } from "../../shared/bridge-contract.ts";
import type { Box } from "../../shared/patch.ts";
import { creationReport, toBoxSpec } from "./editing.ts";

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
	test("without a kind of box, the word message, msg or comment in front is one", () => {
		expect(toBoxSpec("message 1 10, 0 500", null)).toEqual({ box: "message", text: "1 10, 0 500" });
		expect(toBoxSpec("msg\nbang", null)).toEqual({ box: "message", text: "bang" });
		expect(toBoxSpec("message", null)).toEqual({ box: "message", text: "" });
		expect(toBoxSpec("comment volume", null)).toEqual({ box: "comment", text: "volume" });
	});
	test("not as a part of another word", () => {
		for (const text of ["message.in 3", "msg-x", "comment~ 1", "messages 1"])
			expect(toBoxSpec(text, null)).toEqual({ box: "object", text });
	});
	test("with a kind of box, the first word is a part of the text", () => {
		for (const box of ["message", "comment", "object"] as const)
			for (const text of ["message to osc", "msg bang", "comment on this"])
				expect(toBoxSpec(text, box)).toEqual({ box, text });
	});
});

describe("creationReport", () => {
	const NOTHING = { objects: [], connections: [] };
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
			patch: { title: "demo", path: null },
			level: [],
			boxes: [box("osc", "phasor~"), box("osc_2", "cycle~ 440"), box("gain", "*~ 0.2")],
			connections: [],
		},
	};

	test("lists what was refused with the bridge's failures and hints the refused cord by its real id", () => {
		const refused = {
			objects: [{ name: "code", error: "refused" }],
			connections: [{ from: "code", outlet: 0, to: "gain", inlet: 0, error: "refused" }],
		};
		expect(creationReport(result, refused, reference)).toEqual({
			objects: result.objects,
			connected: 1,
			failed: {
				objects: [...refused.objects, ...result.failed.objects],
				connections: [...refused.connections, ...result.failed.connections],
			},
			ports: { outlets: { "cycle~": [outlet] }, inlets: {}, note: expect.any(String) },
		});
	});

	test("no hints for a box that was not created, though its name is the id of another", () => {
		const cord = { from: "osc_2", outlet: 0, to: "gain", inlet: 0, error: "source object not found: osc_2" };
		const failed = { objects: [{ name: "osc_2", error: "not a Max object" }], connections: [cord] };
		expect(creationReport({ ...result, objects: [], failed }, NOTHING, reference).ports).toBeNull();
	});

	test("nothing failed → empty lists, no hints", () => {
		expect(creationReport({ ...result, failed: NOTHING }, NOTHING, reference)).toMatchObject({
			failed: NOTHING,
			ports: null,
		});
	});
});
