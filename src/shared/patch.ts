/**
 * The patch as the MCP tools see it — one shape for the live patch (from
 * [v8 max_assistant.bridge.js]) and for .maxpat files (help patches). Connections reference
 * boxes by id, the same shape the model sees.
 */

/** [x, y, width, height] in pixels */
type Rect = [number, number, number, number];

/** A single object (box) in the patch */
export interface Box {
	/** varname if set, otherwise a stable id (e.g. "obj-2") */
	id: string;
	/** Object type, e.g. "newobj", "message", "button", "cycle~" */
	maxclass: string;
	/** Full text as typed in the box, e.g. "prepend string" */
	text: string;
	rect: Rect;
	/** Port counts: known for .maxpat files, `null` for a live patch ([v8] can't read them) */
	inlets: number | null;
	outlets: number | null;
	/** Selected by the user in the patcher (always false for files) */
	selected: boolean;
	/** A subpatcher embedded in the patch (`p name`), not an abstraction or bpatcher that loads a file */
	subpatcher: boolean;
}

/** The object class of a box: `newobj` (and invalid) boxes carry it as the first word of their text. */
export function className(b: Box): string {
	if (b.maxclass === "newobj" || b.maxclass === "jbogus") {
		return b.text.trim().split(/\s+/)[0] || b.maxclass;
	}
	return b.maxclass;
}

/** A patchcord `from:outlet → to:inlet` (box ids) */
export interface Connection {
	from: string;
	outlet: number;
	to: string;
	inlet: number;
}

export interface PatchContext {
	/** Window title of the live patch; "" for files and when no patch is open */
	patch: string;
	/** Subpatcher names from the top-level patch down to the level shown; empty at the top */
	path: string[];
	boxes: Box[];
	connections: Connection[];
}

export const EMPTY_PATCH: PatchContext = { patch: "", path: [], boxes: [], connections: [] };

// ---------------------------------------------------------------------------
// .maxpat JSON — Cycling '74's file format, so its optional fields stay
// optional here; convertMaxpat is the boundary that turns them into nulls.
// ---------------------------------------------------------------------------

interface RawBox {
	id: string;
	varname?: string;
	maxclass: string;
	text?: string;
	patching_rect: Rect;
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

/** Convert a parsed .maxpat JSON into PatchContext (varname wins as id). */
export function convertMaxpat(raw: RawMaxpat): PatchContext {
	const idOf = new Map(raw.patcher.boxes.map(({ box: b }) => [b.id, b.varname ?? b.id]));
	return {
		patch: "",
		path: [],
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
