/**
 * Auto-layout for create_objects: a box with `null` x or y goes top-to-bottom
 * by signal flow (depth = longest path from a source) and left-to-right within
 * a row, below what is on the level already. No Max API here.
 */

import type { Box, Connection } from "../shared/patch.ts";

interface Placeable {
	name: string | null;
	x: number | null;
	y: number | null;
}
interface Point {
	x: number;
	y: number;
}

const COL = 150;
const ROW = 50;
const MARGIN = 40;

/** The top left corner for new boxes on a level with boxes at `rects`. */
export function originBelow(rects: Box["rect"][]): Point {
	if (rects.length === 0) return { x: MARGIN, y: MARGIN };
	const left = Math.min(...rects.map(([x]) => x));
	const bottom = Math.max(...rects.map(([, y, , height]) => y + height));
	return { x: Math.max(left, MARGIN), y: bottom + MARGIN };
}

/** The objects with a place each; `cords` name their ends as the objects are named. */
export function layout<T extends Placeable>(
	objects: T[],
	cords: Connection[],
	origin: Point,
): (Omit<T, "x" | "y"> & Point)[] {
	// Longest-path depth by name, bounded to tolerate cycles.
	const depth = new Map<string, number>();
	for (const { name } of objects) if (name !== null) depth.set(name, 0);
	const local = cords.filter(({ from, to }) => depth.has(from) && depth.has(to) && from !== to);
	for (let pass = 0; pass < objects.length; pass++) {
		let changed = false;
		for (const { from, to } of local) {
			const d = (depth.get(from) ?? 0) + 1;
			if (d > (depth.get(to) ?? 0) && d < objects.length) {
				depth.set(to, d);
				changed = true;
			}
		}
		if (!changed) break;
	}

	const inRow = new Map<number, number>();
	return objects.map((object) => {
		const row = (object.name === null ? null : depth.get(object.name)) ?? 0;
		const col = inRow.get(row) ?? 0;
		inRow.set(row, col + 1);
		return { ...object, x: object.x ?? origin.x + col * COL, y: object.y ?? origin.y + row * ROW };
	});
}
