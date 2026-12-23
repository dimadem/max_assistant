/**
 * Location inside the target. Commands act on one level of the target patch:
 * the patch itself, or the subpatcher `location` leads to. The steps are
 * records, not Maxobjs: after Max read the patch from its file again its boxes
 * are others, and the same subpatcher is found by what its box looks like.
 */

import type { BridgeFailure } from "../shared/bridge-contract.ts";
import { type BoxIdentity, sameObj } from "./box.ts";
import { isSame, type Patch } from "./entry.ts";
import type { Outcome } from "./handler.ts";
import { hostBox } from "./host.ts";

/** A subpatcher box that was entered, and the name of its patcher as last seen */
interface Step extends BoxIdentity {
	name: string;
}

let location: Step[] = []; // subpatcher boxes entered, outermost first
let located: Patch | null = null; // the patch `location` belongs to

/** The boxes of one level, without the one that hosts the bridge. */
export function listObjects(level: Patcher): Maxobj[] {
	const skip = hostBox();
	const objs: Maxobj[] = [];
	level.apply((obj) => {
		if (!sameObj(obj, skip)) objs.push(obj);
		return true;
	});
	return objs;
}

// The patcher of a [p name] box: it belongs to the patch. Abstractions and
// bpatchers that load a file are "jpatcher" boxes too, but their patcher has a
// filepath (verified in Max 9.2).
function subpatcherOf(obj: Maxobj): Patcher | null {
	if (obj.maxclass !== "jpatcher") return null;
	const inside = obj.subpatcher();
	return inside?.filepath === "" ? inside : null;
}

export function isSubpatcher(obj: Maxobj): boolean {
	return subpatcherOf(obj) !== null;
}

/** Where a snapshot is taken: the patch the location belongs to, and the subpatcher names from its top. */
export function where(): { patch: string; path: string[] } {
	return { patch: located?.title ?? "", path: location.map((step) => step.name) };
}

export function toTopLevel(): void {
	location = [];
}

function followLocation(target: Patcher): Patcher | null {
	let level = target;
	for (const step of location) {
		const box = listObjects(level).find((obj) => sameObj(obj, step));
		const inside = box ? subpatcherOf(box) : null;
		if (!inside) return null;
		level = inside;
		step.name = level.name;
	}
	return level;
}

// The patcher to act on. null: the subpatcher we were in is gone — deleted, or
// the target is another patch now — and we are back at the top level.
export function currentLevel(target: Patch): Patcher | null {
	const level = located && isSame(located, target) ? followLocation(target.p) : null;
	located = target;
	if (level) return level;
	const lost = location.length > 0;
	toTopLevel();
	return lost ? null : target.p;
}

const LOST_LEVEL: BridgeFailure = {
	ok: false,
	error:
		"The subpatcher you were in is gone (deleted, not in the file Max read again, or another patch is the target now). You are at the top level: read the patch again.",
};

// For commands that need the level to still be the one the caller saw.
export function sameLevel(target: Patch): Outcome<{ level: Patcher }> {
	const level = currentLevel(target);
	return level ? { ok: true, level } : LOST_LEVEL;
}

/** One level down, into a subpatcher box of the current level. */
export function enter(box: Maxobj): void {
	location.push({ varname: box.varname, maxclass: box.maxclass, rect: box.rect, name: "" });
}

/** One level up; false at the top level. */
export function leave(): boolean {
	if (location.length === 0) return false;
	location.pop();
	return true;
}
