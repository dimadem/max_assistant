/**
 * Help for the model when Max refuses a patchcord: the ports the two objects
 * have according to their reference pages. Port counts can't be read from a
 * live patch, so this is the nearest thing to the truth we can show.
 */

import type { Connection, PatchContent } from "../shared/patch.ts";
import type { Port, RefSummary } from "./object-index.ts";
import { className } from "./patch-view.ts";

/** Documented ports by object class: outlets of cord sources, inlets of cord destinations. */
export interface PortHints {
	outlets: Record<string, Port[]>;
	inlets: Record<string, Port[]>;
	note: string;
}

const NOTE =
	"Ports as documented for the object's defaults. Objects whose ports depend on their arguments (pack, route, trigger…) may have more or fewer.";

/**
 * Hints for cords (by box id) that could not be made. A cord counts only when
 * both its boxes are in the patch — otherwise a missing object is the problem,
 * not a port. `null` when there is nothing to show.
 */
export function portHints(
	cords: Connection[],
	{ boxes }: PatchContent,
	reference: (name: string) => RefSummary | null,
): PortHints | null {
	const classOf = new Map(boxes.map((b) => [b.id, className(b)]));
	const outlets: Record<string, Port[]> = {};
	const inlets: Record<string, Port[]> = {};
	for (const cord of cords) {
		const from = classOf.get(cord.from) ?? null;
		const to = classOf.get(cord.to) ?? null;
		if (from === null || to === null) continue;
		const source = reference(from);
		const destination = reference(to);
		if (source) outlets[from] = source.outlets;
		if (destination) inlets[to] = destination.inlets;
	}
	const found = Object.keys(outlets).length + Object.keys(inlets).length;
	return found ? { outlets, inlets, note: NOTE } : null;
}
