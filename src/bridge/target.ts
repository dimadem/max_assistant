/**
 * The patch the bridge edits. Embedded: the patch it sits in. Standalone: the
 * patcher window the user focused last or the one locked with 📌 /
 * select_patch; a new one is opened only when a mutation needs it.
 */

import { alive, cleanTitle, type Entry, remember } from "./entry.ts";
import { bridgeHosts, isHost, isStandalone, ownTop, topLevel } from "./host.ts";

let createdTarget: Entry | null = null; // window we opened ourselves
let lastFocused: Entry | null = null; // last patch window the user was in (not one that hosts a bridge)
let pinned: Entry | null = null; // patch locked via 📌 or select_patch — wins over focus
let openPatches: Entry[] = []; // the other patch windows, as of the last tick with Max in front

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

// max.frontpatcher is null while commands arrive (e.g. while Claude Desktop
// or the chat's jweb has focus), and the window list can only be walked
// backwards from a window, so remember the user's patches as they work.
// Every 150 ms: read the windows (always live) and check sentinels only.
const focusTracker = new Task(() => {
	try {
		const hosts = bridgeHosts();
		const front = max.frontpatcher;
		if (front) {
			const top = topLevel(front);
			if (!isHost(top, hosts)) lastFocused = remember(top);
			openPatches = patchWindows(front.wind, hosts);
		}
		reportTarget(false);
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

let reported = "";

// force: send even when nothing changed since the last report.
export function reportTarget(force: boolean): void {
	const e = pickEntry();
	const state = JSON.stringify({
		name: e ? e.title : isStandalone() ? "" : cleanTitle(ownTop().name),
		pinned: !!pinned,
		embedded: !isStandalone(),
	});
	if (force || state !== reported) {
		reported = state;
		outlet(0, "target", state);
	}
}

export function pin(): void {
	const e = pickEntry();
	if (e && isStandalone()) pinned = e;
	reportTarget(true);
}

export function unpin(): void {
	pinned = null;
	reportTarget(true);
}

/** Lock the target to a known patch, or with `null` follow the focused window again. Reports nothing. */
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

// Standalone mode only: the patches select_patch can choose from — those seen
// in Max's window list, and the one the bridge opened since: the list is only
// read while Max is in front.
export function knownPatches(): Entry[] {
	forgetClosed();
	const created = createdTarget;
	const listed = !created || openPatches.some((e) => e.title === created.title);
	return listed ? openPatches : [...openPatches, created];
}

// Embedded: the one patch the bridge can edit.
export function listPatches(): { title: string; target: boolean }[] {
	if (!isStandalone()) return [{ title: remember(ownTop()).title, target: true }];
	const target = pickEntry();
	return knownPatches().map((e) => ({ title: e.title, target: !!target && e.title === target.title }));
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
	const { title, sentinel } = remember(target);
	for (const e of [pinned, lastFocused, createdTarget, ...openPatches]) {
		if (e?.title === title) e.sentinel = sentinel;
	}
}

/** Forgets the patch the bridge opened; lastFocused and pinned are kept: they follow the user. */
export function forgetCreated(): void {
	createdTarget = null;
}
