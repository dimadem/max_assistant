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

import { alive, type Entry, remember, samePatcher } from "./entry.ts";
import { shared } from "./shared.ts";

// Arguments are matched by name: the abstraction passes them on as `#1 #2`, and
// what an unfilled `#n` turns into is not documented.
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
// standalone: the Extras patcher hosted in a bpatcher is embedded there, and so
// is a bare [v8].
export function isStandalone(): boolean {
	const host = globalThis.patcher.parentpatcher;
	return STANDALONE && !!host && !host.parentpatcher;
}

// Embedded only: the box of the edited patch that holds the bridge — the
// abstraction, the bpatcher around it, or a bare [v8].
export function hostBox(): Maxobj | null {
	if (isStandalone()) return null;
	let box = globalThis.box;
	while (box.patcher.parentpatcher && box.patcher.box) box = box.patcher.box;
	return box;
}

// Every bridge registers the patch that hosts it in the shared Global, so that
// no bridge takes the host of another (the Extras patcher, a patch with an
// embedded bridge) for the user's patch. The sentinel of such an entry is the
// [v8] box: valid for as long as that bridge runs.
let ownHost: Entry | null = null;

export function bridgeHosts(): Entry[] {
	let hosts = shared.hosts ?? [];
	if (!ownHost) {
		ownHost = { ...remember(ownTop()), sentinel: globalThis.box };
		hosts = [...hosts, ownHost];
	}
	hosts = hosts.filter(alive); // a bridge that went without notifydeleted
	shared.hosts = hosts;
	return hosts;
}

export function isHost(p: Patcher, hosts: Entry[]): boolean {
	return hosts.some((host) => samePatcher(p, host.p));
}

export function leaveHosts(): void {
	shared.hosts = (shared.hosts ?? []).filter((host) => host !== ownHost);
}
