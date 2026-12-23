/**
 * Where the caller is: the patch it saw last, and the level in it, the patch
 * itself or the subpatcher `location` leads to. It never changes unasked: when
 * the user went to another patch, or the subpatcher is gone, one command fails
 * and says so.
 */

import { type BoxRecord, fits } from "./box.ts";
import type { Outcome } from "./handler.ts";
import { hostBox } from "./host.ts";
import { type Chosen, isSame, label, type Patch } from "./open-patch.ts";

/** A subpatcher box that was entered, as last seen. */
interface Step {
	box: Maxobj;
	/** The boxes of the level it is on */
	among: Set<Maxobj>;
	record: BoxRecord;
}

/** The level a command acts on. */
export interface CurrentLevel {
	patcher: Patcher;
	patch: Patch;
	/** Subpatcher names from the top of the patch down to it */
	level: string[];
}

let seen: Chosen | null = null; // the patch the caller saw or chose last; `null`: none yet
let location: Step[] = []; // from its top level down, outermost first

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

/** The caller chose this patch and starts at its top level; `null`: the one the user goes to next, which it has not seen. */
export function startAt(patch: Chosen | null): void {
	seen = patch ?? seen;
	location = [];
}

/** A caller at the top level goes along to the target, for a command that shows it; one in a subpatcher does not. */
export function goAlong(target: Patch): void {
	if (location.length === 0) seen = target;
}

function recordOf(box: Maxobj): BoxRecord {
	const { varname, maxclass, rect } = box;
	return { varname, maxclass, rect, inside: subpatcherOf(box)?.name ?? "" };
}

function stepInto(box: Maxobj, among: Maxobj[]): Step {
	return { box, among: new Set(among), record: recordOf(box) };
}

// The box of a step among those of its level now. When none of the boxes it was
// among is left, Max has read the file again, and the one box that fits the
// record is taken for it; otherwise it was deleted.
function findStep(step: Step, boxes: Maxobj[]): Maxobj | null {
	if (boxes.includes(step.box)) return step.box;
	if (boxes.some((box) => step.among.has(box))) return null;
	const [found, ...others] = boxes.filter((box) => fits(recordOf(box), step.record));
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
		steps.push(stepInto(box, boxes));
		patcher = inside;
	}
	location = steps;
	return patcher;
}

/** The level to act on: the one the caller saw, or the failure to answer with when it is gone. After that the caller is at the top level of the target. */
export function currentLevel(target: Patch): Outcome<CurrentLevel> {
	const last = seen;
	seen = target;
	const moved = last !== null && !isSame(last, target);
	const patcher = moved ? null : follow(target.p);
	if (patcher) return { ok: true, patcher, patch: target, level: location.map(({ record }) => record.inside) };
	location = [];
	const why = moved
		? `The user went to another patch, and nothing was done: you were in ${label(last)}, edits go to ${label(target)} now, at its top level. Read that patch before you edit it, or choose the other one with select_patch.`
		: `The subpatcher you were in is gone (deleted, or not in the file Max read again), and nothing was done. You are at the top level of ${label(target)} now: read the patch again.`;
	return { ok: false, error: why };
}

/** One level down, into a subpatcher box of the current level. */
export function enter(box: Maxobj, { patcher }: CurrentLevel): void {
	location.push(stepInto(box, listObjects(patcher)));
}

/** One level up; false at the top level. */
export function leave(): boolean {
	return location.pop() !== undefined;
}
