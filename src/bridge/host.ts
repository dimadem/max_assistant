/**
 * Where this [v8] sits, and with it the mode of the bridge:
 *
 * Embedded (default): the bridge sits in the user's patch, directly or inside
 *   a bpatcher → edit that top-level patch, hiding and protecting the hosting
 *   box.
 * Standalone (`standalone` argument, the abstraction typed straight into a
 *   patch opened as its own window — the Extras patcher) → edit the most
 *   recently focused OTHER patcher window (target.ts).
 */

import { type Patch, read } from "./entry.ts";
import { BRIDGE_ID, type HostRecord, shared } from "./shared.ts";

// The argument is matched by name: the abstraction passes it on as `#1`, and
// what an unfilled `#1` turns into is not documented.
const STANDALONE = jsarguments.indexOf("standalone") > 0;

// Climbs by `box`, not `parentpatcher`: a window made with `new Patcher` has
// this script's patcher as its parent, and no box.
export function topLevel(p: Patcher): Patcher {
	let cur = p;
	while (cur.box) cur = cur.box.patcher;
	return cur;
}

export function ownTop(): Patcher {
	return topLevel(globalThis.patcher);
}

// The [v8]'s patcher is the abstraction and its parent the patch the abstraction
// was typed into. Only when that patch is a window of its own is the bridge
// standalone: the Extras patcher hosted in a bpatcher is embedded there.
export function isStandalone(): boolean {
	const host = globalThis.patcher.parentpatcher;
	return STANDALONE && !!host && !host.parentpatcher;
}

// Embedded only: the box of the edited patch that holds the bridge — the
// abstraction, or the bpatcher or subpatcher it is in.
export function hostBox(): Maxobj | null {
	if (isStandalone()) return null;
	let box = globalThis.box;
	while (box.patcher.parentpatcher && box.patcher.box) box = box.patcher.box;
	return box;
}

const otherHosts = (): HostRecord[] => (shared.hosts ?? []).filter((host) => host.bridge !== BRIDGE_ID);

// Every bridge tells the others which patch hosts it, so that none takes the
// host of another (the Extras patcher, a patch with an embedded bridge) for
// the user's patch. Again and again: the patch may be saved under a new name.
export function registerHost(): void {
	const { title, path } = read(ownTop());
	shared.hosts = [...otherHosts(), { bridge: BRIDGE_ID, title, path }];
}

export function leaveHosts(): void {
	shared.hosts = otherHosts();
}

/** Whether a bridge sits in this patch: this one, or another, known by the file of its patch or, when it has none, by the title. */
export function isHost({ p, title, path }: Patch): boolean {
	return p === ownTop() || otherHosts().some((host) => host.path === path && (path !== "" || host.title === title));
}
