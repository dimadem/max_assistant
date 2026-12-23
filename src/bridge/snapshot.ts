/**
 * The live patch as the contract shows it, and the way from an id back to its
 * object.
 */

import type { Connection, PatchContext } from "../shared/patch.ts";
import { sameObj, xywh } from "./box.ts";
import { hostBox } from "./host.ts";
import { idFor, pruneIds, registered } from "./ids.ts";
import { isSubpatcher, listObjects, where } from "./location.ts";

// `boxtext` reads back EMPTY for message boxes (Max 9.2), so the bridge
// remembers what it wrote.
const knownText = new Map<string, string>(); // varname → content of message boxes we created

export function rememberText(varname: string, text: string): void {
	knownText.set(varname, text);
}

/** For a patch that is read from its file again: the texts there may be others. */
export function forgetTexts(): void {
	knownText.clear();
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

// The objects of a level with their ids; the registry then holds this level.
function identify(level: Patcher): { obj: Maxobj; id: string }[] {
	const objs = listObjects(level);
	pruneIds(objs);
	return objs.map((obj) => ({ obj, id: idFor(obj) }));
}

// level: a patcher currentLevel() returned.
export function snapshot(level: Patcher): PatchContext {
	const listed = identify(level);
	const idOf = (o: Maxobj) => listed.find(({ obj }) => sameObj(obj, o))?.id ?? null;
	const boxes = listed.map(({ obj, id }) => ({
		id,
		maxclass: obj.maxclass,
		text: boxText(obj) || (knownText.get(obj.varname) ?? ""),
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
	let obj = level.getnamed(id);
	if (!obj?.maxclass) {
		identify(level); // make sure the registry is current
		obj = registered(id);
	}
	if (!obj?.maxclass) return null;
	return sameObj(obj, hostBox()) ? null : obj; // never touch the assistant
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
