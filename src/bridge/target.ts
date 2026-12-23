/**
 * The patch the bridge edits. Embedded: the patch it sits in. Standalone: the
 * patcher window the user focused last or the one locked with select_patch; a
 * new one is opened only when a mutation needs it.
 */

import type { BridgeCommands } from "../shared/bridge-contract.ts";
import { alive, type Entry, remember } from "./entry.ts";
import { bridgeHosts, isHost, isStandalone, ownTop, topLevel } from "./host.ts";
import { samePatch, withSeen } from "./open-patches.ts";

let createdTarget: Entry | null = null; // window we opened ourselves
let lastFocused: Entry | null = null; // last patch window the user was in (not one that hosts a bridge)
let pinned: Entry | null = null; // patch locked with select_patch — wins over focus
let openPatches: Entry[] = []; // the other patch windows: all of them when Max was last in front, and those seen since
let behind: Entry[] = []; // of openPatches, those last read from the bridge's own window

// The top-level patcher windows from `wind` to the back of Max's window list,
// without those that host a bridge. The list holds visible patcher windows
// only; those of subpatchers have a box.
function patchWindows(wind: Wind, hosts: Entry[]): Entry[] {
	const entries: Entry[] = [];
	for (let w: Wind | null = wind; w; w = w.next) {
		const p = w.assoc;
		if (!p.box && !isHost(p, hosts)) entries.push(remember(p));
	}
	return entries;
}

// With Max in front, the whole window list. In the background there is only one
// window to start from, the bridge's own (always there), and the list goes to
// the back only: a patch opened meanwhile is found this way (Max 9.2), and
// the known ones that are not behind the bridge stay as they were. But an
// empty one that was behind it and is not any more has closed: it has no
// sentinel to tell, and only the user, in Max, moves a window.
function readWindows(): void {
	const hosts = bridgeHosts();
	const front = max.frontpatcher;
	const known = front ? [] : openPatches.filter((e) => e.sentinel !== null || !behind.includes(e));
	const seen = patchWindows(front ? front.wind : ownTop().wind, hosts);
	behind = front ? [] : seen;
	openPatches = withSeen(known, seen);
}

// With the whole window list read: an empty patch is open while it is in there.
function listed(e: Entry | null): Entry | null {
	return e && (e.sentinel || openPatches.some((open) => samePatch(open, e))) ? e : null;
}

// max.frontpatcher is null while commands arrive (the agent's window has
// focus, not Max), and the window list can only be walked backwards from a
// window, so remember the user's patches as they work.
// Every 150 ms: read the windows (always live) and check sentinels only.
const focusTracker = new Task(() => {
	try {
		const hosts = bridgeHosts(); // on every tick: the first one registers this bridge's host
		const front = max.frontpatcher;
		if (front) {
			const top = topLevel(front);
			if (!isHost(top, hosts)) lastFocused = remember(top);
			readWindows();
			pinned = listed(pinned);
			lastFocused = listed(lastFocused);
		}
		if (isStandalone()) forgetClosed();
	} catch {
		// a window closing mid-tick — the next tick sees a consistent state
	}
});

export function trackFocus(): void {
	focusTracker.interval = 150;
	focusTracker.repeat();
}

export function stopTracking(): void {
	focusTracker.cancel();
}

/** Lock the target to a known patch, or with `null` follow the focused window again. */
export function lock(entry: Entry | null): void {
	pinned = entry;
}

// A closed patch is forgotten at once: reading `valid` of a freed object again
// and again can print "bad object" every time (Max 9.2).
function forgetClosed(): void {
	if (!alive(pinned)) pinned = null;
	if (!alive(lastFocused)) lastFocused = null;
	if (!alive(createdTarget)) createdTarget = null;
	openPatches = openPatches.filter(alive);
}

// Standalone mode only: which remembered patch to use (no patcher access).
function pickEntry(): Entry | null {
	if (!isStandalone()) return null;
	forgetClosed();
	return pinned || lastFocused || createdTarget;
}

// Standalone mode only: the patches select_patch can choose from — those in
// Max's window list, and the one the bridge opened, which may not be there yet.
export function knownPatches(): Entry[] {
	forgetClosed();
	try {
		readWindows();
	} catch {
		// a window closing meanwhile: what was known stands
	}
	const created = createdTarget;
	return !created || openPatches.some((e) => samePatch(e, created)) ? openPatches : [...openPatches, created];
}

// Embedded: the one patch the bridge can edit.
export function listPatches(): BridgeCommands["list_patches"]["result"]["patches"] {
	const target = isStandalone() ? pickEntry() : remember(ownTop());
	const patches = isStandalone() ? knownPatches() : [remember(ownTop())];
	return patches.map((e) => ({ title: e.title, path: e.path || null, target: !!target && samePatch(e, target) }));
}

/** The target as it is: `null` when the bridge is standalone and knows no patch. */
export function pickTarget(): Patcher | null {
	if (!isStandalone()) return ownTop();
	const e = pickEntry();
	return e ? e.p : null;
}

// A new Patcher has no window on screen, and `wind.visible = 1` gives it none
// while Max is in the background. The `front` message does, and Max stays in
// the background — but it takes effect later and opens the window at Max's
// own size, so the size is set once the window is there (Max 9.2).
function openTarget(): Patcher {
	const p = new Patcher();
	p.wind.title = "assistant work";
	p.message("front");
	const place = new Task(() => {
		if (!p.wind.visible) return;
		p.wind.location = [80, 80, 780, 620]; // left, top, right, bottom
		place.cancel();
	});
	place.interval = 50;
	place.repeat(20);
	createdTarget = { ...remember(p), title: "assistant work" };
	post("bridge: opened a new patcher for the assistant\n");
	return p;
}

/** The target for a mutation: opened when there is none. */
export function targetToEdit(): Patcher {
	return pickTarget() ?? openTarget();
}

// After an edit the target is known to be alive: re-pick the sentinel of its
// entries, since the edit may have deleted it (else the patch would look
// closed) or the patch may have been empty until now.
export function refreshEntries(target: Patcher): void {
	const edited = remember(target);
	for (const e of [pinned, lastFocused, createdTarget, ...openPatches]) {
		if (e && samePatch(e, edited)) e.sentinel = edited.sentinel;
	}
}

/**
 * Standalone mode only: closes the target patch, which is no target from here
 * on. Max may take its time, so the patch stays among the open ones until its
 * sentinel is gone. An empty patch has none and its Patcher must not be read
 * once it is freed: it is dropped at once, and comes back with the next
 * reading of the windows if it did not close.
 */
export function closeTarget(target: Patcher): void {
	const closing = remember(target);
	const others = (e: Entry | null) => (e && !samePatch(e, closing) ? e : null);
	pinned = others(pinned);
	lastFocused = others(lastFocused);
	createdTarget = others(createdTarget);
	openPatches = openPatches.filter(others);
	if (closing.sentinel) openPatches.push(closing);
	target.message("wclose");
}
