/**
 * The shape of a patch, one for the live patch, for .maxpat files and for the
 * answers of the MCP tools. Connections reference boxes by id.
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

/** A patchcord `from:outlet → to:inlet` (box ids) */
export interface Connection {
	from: string;
	outlet: number;
	to: string;
	inlet: number;
}

/** What is on one level of a patch. */
export interface PatchContent {
	boxes: Box[];
	connections: Connection[];
}

/** Which patch: the one of a top-level patcher window. */
export interface PatchIdentity {
	/** Window title without its "(unlocked)"… suffix */
	title: string;
	/** Its file; `null` when it was never saved */
	path: string | null;
}

/** One level of the live patch: where it is, and what is there. */
export interface PatchContext extends PatchContent {
	/** `null` when there is no patch */
	patch: PatchIdentity | null;
	/** Subpatcher names from the top of the patch down to this level; empty at the top */
	level: string[];
}
