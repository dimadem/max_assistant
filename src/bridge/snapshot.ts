/**
 * The live patch as the contract shows it, and the way from an id back to its
 * object.
 */

import type { Connection, PatchContext } from "../shared/patch.ts";
import { sameObj, xywh } from "./box.ts";
import { hostBox } from "./host.ts";
import { identify } from "./ids.ts";
import { isSubpatcher, listObjects, where } from "./location.ts";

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

// level: a patcher currentLevel() returned.
export function snapshot(level: Patcher): PatchContext {
	const listed = identify(listObjects(level));
	const idOf = (o: Maxobj) => listed.find(({ obj }) => sameObj(obj, o))?.id ?? null;
	const boxes = listed.map(({ obj, id }) => ({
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
	for (const { obj, id } of listed) {
		for (const c of obj.patchcords.outputs) {
			const to = idOf(c.dstobject);
			if (to) connections.push({ from: id, outlet: c.srcoutlet, to, inlet: c.dstinlet });
		}
	}
	return { ...where(), boxes, connections };
}

export function resolveById(level: Patcher, id: string): Maxobj | null {
	if (!id) return null;
	const named = level.getnamed(id);
	const obj = named?.maxclass ? named : identify(listObjects(level)).find((listed) => listed.id === id)?.obj;
	if (!obj?.maxclass) return null;
	return sameObj(obj, hostBox()) ? null : obj; // never touch the assistant
}

/** An `obj-<n>` id is good until the level changes or Max reads the patch from its file again. */
export function notFound(id: string): string {
	const hint = /^obj-\d+$/.test(id) ? " (the ids may be new: read the patch again)" : "";
	return `object not found: ${id}${hint}`;
}

export function nameInUse(level: Patcher, name: string): boolean {
	return !!level.getnamed(name)?.maxclass;
}

export function uniqueName(level: Patcher, base: string): string {
	const clean = base.replace(/[^A-Za-z0-9_]/g, "_");
	if (!nameInUse(level, clean)) return clean;
	for (let i = 2; i < 10000; i++) {
		const n = `${clean}_${i}`;
		if (!nameInUse(level, n)) return n;
	}
	return `${clean}_${Date.now()}`;
}
