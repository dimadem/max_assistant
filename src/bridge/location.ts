/**
 * Location inside the target. Commands act on one level of the target patch:
 * the patch itself, or the subpatcher `location` leads to. It never changes
 * unasked: when the subpatcher is gone, one command fails and says so.
 */

import { type BoxRecord, fits } from "./box.ts";
import type { Outcome } from "./handler.ts";
import { hostBox } from "./host.ts";
import { isSame, type Patch } from "./open-patch.ts";

/** A subpatcher box that was entered, as last seen. */
interface Step {
	box: Maxobj;
	/** The boxes of the level it is on */
	among: Set<Maxobj>;
	record: BoxRecord;
	/** Of its patcher */
	name: string;
}

/** The level a command acts on. */
export interface CurrentLevel {
	patcher: Patcher;
	patch: Patch;
	/** Subpatcher names from the top of the patch down to it */
	level: string[];
}

let location: Step[] = []; // outermost first
let located: Patch | null = null; // the patch `location` belongs to

/** The boxes of one level, without the one that hosts the bridge. */
export function listObjects(patcher: Patcher): Maxobj[] {
	const skip = hostBox();
	const objs: Maxobj[] = [];
	patcher.apply((obj) => {
		if (obj !== skip) objs.push(obj);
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

export function toTopLevel(): void {
	location = [];
}

function stepInto(box: Maxobj, among: Maxobj[], name: string): Step {
	const { varname, maxclass, rect } = box;
	return { box, among: new Set(among), record: { varname, maxclass, rect }, name };
}

// The box of a step among those of its level now. When none of the boxes it was
// among is left, Max has read the file again, and the one box that fits the
// record is taken for it; otherwise it was deleted.
function findStep(step: Step, boxes: Maxobj[]): Maxobj | null {
	if (boxes.includes(step.box)) return step.box;
	if (boxes.some((box) => step.among.has(box))) return null;
	const [found, ...others] = boxes.filter((box) => fits(box, step.record));
	return found && others.length === 0 ? found : null;
}

function follow(target: Patcher): Patcher | null {
	let patcher = target;
	const steps: Step[] = [];
	for (const step of location) {
		const boxes = listObjects(patcher);
		const box = findStep(step, boxes);
		const inside = box && subpatcherOf(box);
		if (!inside) return null;
		steps.push(stepInto(box, boxes, inside.name));
		patcher = inside;
	}
	location = steps;
	return patcher;
}

/** The level to act on: the one the caller saw, or the failure to answer with when it is gone. After that the location is the top level. */
export function currentLevel(target: Patch): Outcome<CurrentLevel> {
	const elsewhere = location.length > 0 && located !== null && !isSame(located, target);
	located = target;
	const patcher = elsewhere ? null : follow(target.p);
	if (patcher) return { ok: true, patcher, patch: target, level: location.map(({ name }) => name) };
	toTopLevel();
	return {
		ok: false,
		error: `The subpatcher you were in is gone (deleted, not in the file Max read again, or another patch is the target now), and nothing was done. You are at the top level of "${target.title}" now: read the patch again.`,
	};
}

/** One level down, into a subpatcher box of the current level. */
export function enter(box: Maxobj, { patcher }: CurrentLevel): void {
	location.push(stepInto(box, listObjects(patcher), ""));
}

/** One level up; false at the top level. */
export function leave(): boolean {
	return location.pop() !== undefined;
}
