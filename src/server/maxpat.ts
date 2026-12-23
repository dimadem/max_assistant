/**
 * .maxpat JSON — Cycling '74's file format, so its optional fields stay
 * optional here; convertMaxpat is the boundary that turns them into nulls.
 */

import type { Box, PatchContent } from "../shared/patch.ts";

interface RawBox {
	id: string;
	varname?: string;
	maxclass: string;
	text?: string;
	patching_rect: Box["rect"];
	numinlets: number;
	numoutlets: number;
	/** The patcher a box holds: `box` for a Max subpatcher, `dsp.gen` / `jit.gen` for gen. Boxes that load a file have none. */
	patcher?: RawPatcher & { classnamespace: string; showontab?: 0 | 1 };
}

interface RawPatchline {
	source: [string, number];
	destination: [string, number];
}

interface RawPatcher {
	boxes: { box: RawBox }[];
	lines: { patchline: RawPatchline }[];
}

export interface RawMaxpat {
	patcher: RawPatcher;
}

/** The top level of a parsed .maxpat (varname wins as id). */
export function convertMaxpat(raw: RawMaxpat): PatchContent {
	const idOf = new Map(raw.patcher.boxes.map(({ box: b }) => [b.id, b.varname ?? b.id]));
	return {
		boxes: raw.patcher.boxes.map(({ box: b }) => ({
			id: idOf.get(b.id) ?? b.id,
			maxclass: b.maxclass,
			text: b.text ?? "",
			rect: b.patching_rect,
			inlets: b.numinlets,
			outlets: b.numoutlets,
			selected: false,
			subpatcher: b.maxclass === "newobj" && b.patcher?.classnamespace === "box",
		})),
		connections: raw.patcher.lines.flatMap(({ patchline: { source, destination } }) => {
			const from = idOf.get(source[0]);
			const to = idOf.get(destination[0]);
			return from && to ? [{ from, outlet: source[1], to, inlet: destination[1] }] : [];
		}),
	};
}
