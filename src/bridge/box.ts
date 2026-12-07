/**
 * What the bridge keeps of a box once the Maxobj is out of reach: enough to
 * find the box again, and its rectangle as the patch shows it. No Max API here.
 */

import type { Box } from "../shared/patch.ts";

/** [left, top, right, bottom], as Maxobj.rect */
type Edges = [number, number, number, number];

/** A Maxobj, or the record of one: a new Maxobj is made for the same box on every read, so boxes are compared by these. */
export interface BoxIdentity {
	/** "" when the box has no name */
	varname: string;
	maxclass: string;
	rect: Edges;
}

function rectEquals(a: Edges, b: Edges): boolean {
	return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

export function sameObj(a: BoxIdentity | null, b: BoxIdentity | null): boolean {
	if (!a || !b) return false;
	if (a === b) return true;
	if (a.varname && a.varname === b.varname) return true;
	return a.maxclass === b.maxclass && rectEquals(a.rect, b.rect);
}

/** Maxobj.rect → [x, y, width, height], like .maxpat's patching_rect. */
export function xywh(r: Edges): Box["rect"] {
	const round = (n: number) => Math.round(n * 100) / 100;
	const h = r[3] - r[1];
	return [round(r[0]), round(r[1]), round(r[2] - r[0]), round(h > 0 ? h : 22)]; // new boxes report 0 height until drawn
}
