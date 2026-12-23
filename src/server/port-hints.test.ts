import { expect, test } from "bun:test";
import type { Box, PatchContent } from "../shared/patch.ts";
import type { RefSummary } from "./object-index.ts";
import { portHints } from "./port-hints.ts";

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
const content: PatchContent = {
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
	const hints = portHints([{ from: "osc", outlet: 3, to: "out", inlet: 0 }], content, reference);
	expect(hints).toEqual({
		outlets: { "cycle~": [output] },
		inlets: { "ezdac~": [left] },
		note: expect.stringContaining("may have more or fewer"),
	});
});

test("no hint when an end of the cord is not in the patch", () => {
	expect(portHints([{ from: "osc", outlet: 0, to: "gone", inlet: 0 }], content, reference)).toBeNull();
	expect(portHints([{ from: "gone", outlet: 0, to: "out", inlet: 0 }], content, reference)).toBeNull();
});

test("an object without a reference page leaves only its side out", () => {
	const hints = portHints([{ from: "mine", outlet: 0, to: "osc", inlet: 5 }], content, reference);
	expect(hints).toMatchObject({ outlets: {}, inlets: { "cycle~": [frequency] } });
	expect(portHints([{ from: "mine", outlet: 0, to: "mine", inlet: 9 }], content, reference)).toBeNull();
});

test("several cords share one entry per class", () => {
	const hints = portHints(
		[
			{ from: "osc", outlet: 1, to: "out", inlet: 0 },
			{ from: "osc", outlet: 2, to: "out", inlet: 1 },
			{ from: "out", outlet: 0, to: "osc", inlet: 0 },
		],
		content,
		reference,
	);
	expect(hints).toMatchObject({
		outlets: { "cycle~": [output], "ezdac~": [] },
		inlets: { "ezdac~": [left], "cycle~": [frequency] },
	});
});
