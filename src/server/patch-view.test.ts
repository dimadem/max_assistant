import { describe, expect, test } from "bun:test";
import type { Box } from "../shared/patch.ts";
import { checkPatch } from "./patch-view.ts";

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

describe("checkPatch", () => {
	test("flags a direct signal feedback loop", () => {
		const content = {
			boxes: [box("osc", "cycle~ 440"), box("gain", "*~ 0.2")],
			connections: [
				{ from: "osc", outlet: 0, to: "gain", inlet: 0 },
				{ from: "gain", outlet: 0, to: "osc", inlet: 0 },
			],
		};
		const w = checkPatch(content);
		expect(w).toHaveLength(1);
		expect(w[0]).toContain("feedback loop");
		expect(w[0]).toContain("osc [cycle~ 440]");
	});

	test("allows feedback through tapin~/tapout~", () => {
		const content = {
			boxes: [box("in", "tapin~ 1000"), box("out", "tapout~ 250"), box("fb", "*~ 0.5")],
			connections: [
				{ from: "in", outlet: 0, to: "out", inlet: 0 },
				{ from: "out", outlet: 0, to: "fb", inlet: 0 },
				{ from: "fb", outlet: 0, to: "in", inlet: 0 },
			],
		};
		expect(checkPatch(content)).toEqual([]);
	});

	test("ignores control-rate loops and flags bogus objects", () => {
		const content = {
			boxes: [box("a", "t b"), box("b", "+ 1"), box("x", "sine~ 440", "jbogus")],
			connections: [
				{ from: "a", outlet: 0, to: "b", inlet: 0 },
				{ from: "b", outlet: 0, to: "a", inlet: 0 },
			],
		};
		const w = checkPatch(content);
		expect(w).toHaveLength(1);
		expect(w[0]).toContain("not a valid Max object");
	});
});
