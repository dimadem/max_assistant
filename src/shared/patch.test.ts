import { expect, test } from "bun:test";
import { convertMaxpat, type RawMaxpat } from "./patch.ts";

const empty = { boxes: [], lines: [] };
const base = { patching_rect: [10, 20, 60, 22] as [number, number, number, number], numinlets: 1, numoutlets: 1 };

// The four ways a box holds or loads a patcher, as Max writes them (taken from its help patches).
const raw: RawMaxpat = {
	patcher: {
		boxes: [
			{
				box: {
					...base,
					id: "obj-1",
					maxclass: "newobj",
					text: "p voice",
					patcher: { ...empty, classnamespace: "box" },
				},
			},
			{
				box: {
					...base,
					id: "obj-2",
					maxclass: "newobj",
					text: "gen~",
					patcher: { ...empty, classnamespace: "dsp.gen" },
				},
			},
			{ box: { ...base, id: "obj-3", maxclass: "newobj", text: "my.abstraction 1", varname: "abs" } },
			{ box: { ...base, id: "obj-4", maxclass: "bpatcher" } },
		],
		lines: [{ patchline: { source: ["obj-1", 0], destination: ["obj-3", 0] } }],
	},
};

test("convertMaxpat marks only the embedded Max subpatcher", () => {
	const ctx = convertMaxpat(raw);
	expect(ctx.boxes.map((b) => [b.id, b.subpatcher])).toEqual([
		["obj-1", true],
		["obj-2", false],
		["abs", false],
		["obj-4", false],
	]);
});

test("convertMaxpat: a file is a top level, with connections by varname where there is one", () => {
	const ctx = convertMaxpat(raw);
	expect({ patch: ctx.patch, path: ctx.path }).toEqual({ patch: "", path: [] });
	expect(ctx.connections).toEqual([{ from: "obj-1", outlet: 0, to: "abs", inlet: 0 }]);
});
