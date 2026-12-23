/**
 * What the bridge keeps of a box beside the Maxobj, and its rectangle as the
 * patch shows it. No Max API here.
 */

import type { Box } from "../shared/patch.ts";

/** [left, top, right, bottom], as Maxobj.rect */
type Edges = [number, number, number, number];

/** What a box looked like: enough to find it when Max has read the patch from its file again and every Maxobj is another. */
export interface BoxRecord {
	/** "" when the box has no name */
	varname: string;
	maxclass: string;
	rect: Edges;
	/** Name of the subpatcher in it, "osc" for [p osc]; "" for any other box */
	inside: string;
}

/** Whether `box` may be the one of the record: the one of that name, or without a name, one of the same class in the same place, with a subpatcher of the same name. */
export function fits(box: BoxRecord, record: BoxRecord): boolean {
	if (record.varname) return box.varname === record.varname;
	return (
		box.maxclass === record.maxclass &&
		box.inside === record.inside &&
		box.rect.every((edge, i) => edge === record.rect[i])
	);
}

/** Maxobj.rect → [x, y, width, height], like .maxpat's patching_rect. */
export function xywh(r: Edges): Box["rect"] {
	const round = (n: number) => Math.round(n * 100) / 100;
	const h = r[3] - r[1];
	return [round(r[0]), round(r[1]), round(r[2] - r[0]), round(h > 0 ? h : 22)]; // new boxes report 0 height until drawn
}
