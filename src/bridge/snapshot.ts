/**
 * The live patch as the contract shows it, and the way from an id back to its
 * object.
 */

import type { Connection, PatchContext } from "../shared/patch.ts";
import { xywh } from "./box.ts";
import { identify } from "./ids.ts";
import { type CurrentLevel, isSubpatcher, listObjects } from "./location.ts";
import { identityOf } from "./open-patch.ts";

// `boxtext` reads back EMPTY for message boxes (Max 9.2), so the bridge
// remembers what it wrote. By box: when Max read the patch from its file again
// the boxes are others, and their texts may be, too.
const written = new Map<Maxobj, string>();

export function rememberText(obj: Maxobj, text: string): void {
	written.set(obj, text);
}

function isSelected(obj: Maxobj): boolean {
	try {
		return obj.selected === 1;
	} catch {
		return false;
	}
}

function boxText(obj: Maxobj): string {
	try {
		return obj.boxtext || "";
	} catch {
		return "";
	}
}

export function snapshot({ patcher, patch, level }: CurrentLevel): PatchContext {
	const ids = identify(listObjects(patcher));
	const boxes = [...ids].map(([obj, id]) => ({
		id,
		maxclass: obj.maxclass,
		text: boxText(obj) || (written.get(obj) ?? ""),
		rect: xywh(obj.rect),
		inlets: null, // port counts aren't readable from [v8] (Max 9.2)
		outlets: null,
		selected: isSelected(obj),
		subpatcher: isSubpatcher(obj),
	}));
	const connections: Connection[] = [];
	for (const [obj, from] of ids) {
		for (const { srcoutlet, dstobject, dstinlet } of obj.patchcords.outputs) {
			const to = ids.get(dstobject);
			if (to) connections.push({ from, outlet: srcoutlet, to, inlet: dstinlet });
		}
	}
	return { patch: identityOf(patch), level, boxes, connections };
}

/** The objects of a level by id; the box that hosts the bridge is not among them. */
export function objectsById(patcher: Patcher): Map<string, Maxobj> {
	return new Map([...identify(listObjects(patcher))].map(([obj, id]) => [id, obj]));
}

/** An `obj-<n>` id is good until the level changes or Max reads the patch from its file again. */
export function notFound(id: string): string {
	const hint = /^obj-\d+$/.test(id) ? " (the ids may be new: read the patch again)" : "";
	return `object not found: ${id}${hint}`;
}

/** A varname no box of the level has, made from `base`. Without the "-" of an `obj-<n>`, so it never looks like the id of a box that has no name. */
export function uniqueName(patcher: Patcher, base: string): string {
	const clean = base.replace(/[^A-Za-z0-9_]/g, "_");
	let name = clean;
	for (let i = 2; patcher.getnamed(name); i++) name = `${clean}_${i}`;
	return name;
}
