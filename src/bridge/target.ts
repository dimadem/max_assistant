/**
 * The patch the bridge edits. Embedded: the patch it sits in. Standalone: the
 * one locked with select_patch or open_patch, else the patcher window the user
 * focused last. When there is neither, one of the open patches has to be
 * chosen; only when none is open, an edit opens a new one.
 *
 * The target never changes by itself. When the patch that was chosen is
 * closed, commands that need a target are refused, and go on when its file is
 * open again; only the user, by going to another window, or the caller, with
 * select_patch or open_patch, makes another patch the target.
 */

import type { OpenPatch } from "../shared/bridge-contract.ts";
import type { PatchIdentity } from "../shared/patch.ts";
import type { Outcome } from "./handler.ts";
import { isHost, isStandalone, ownTop, registerHost, topLevel } from "./host.ts";
import { type Chosen, identityOf, isOpen, label, type Patch, read } from "./open-patch.ts";

let locked: Chosen | null = null; // wins over focus
let focused: Chosen | null = null; // where the user was last, or the patch the bridge opened itself
let windows: Patch[] = []; // the open patches as last seen, without those that host a bridge
const opening = new Set<string>(); // files Max was asked to open and has not shown yet

const NO_TARGET =
	"No patch is chosen: click its window in Max, choose an open one with select_patch, or open a file with open_patch.";

function noneChosen(open: Patch[]): string {
	const titles = open.map(({ title }) => `"${title}"`).join(", ");
	return `No patch is chosen, and nothing was done. Open patches: ${titles}. Choose one with select_patch, or ask the user to click its window in Max.`;
}

function notOpen(patch: PatchIdentity): string {
	const { path } = patch;
	const why =
		path !== null && opening.has(path)
			? "Max was asked to open it, and most likely shows its window when the user is back at Max: ask the user to go there, do not repeat open_patch"
			: "it was closed, or Max could not open it. Open it with open_patch";
	return `Edits go to the patch ${label(patch)}, but it is not open: ${why}. No other patch is used instead: choose one with select_patch, or follow the window the user goes to, select_patch with null.`;
}

// A closed patch is not asked again (isOpen).
function forget(closed: Patcher): void {
	windows = windows.filter(({ p }) => p !== closed);
	for (const chosen of [locked, focused]) if (chosen?.p === closed) chosen.p = null;
}

// Those of the patches seen last that are still open.
function stillOpen(): Patcher[] {
	for (const { p } of windows) if (!isOpen(p)) forget(p);
	return windows.map(({ p }) => p);
}

/**
 * Standalone mode only: the patches select_patch can choose from.
 * Max's list of visible patcher windows can only be walked from a window to the
 * back, and max.frontpatcher is null while Max is in the background: then from
 * the bridge's own and from every patch seen before. A window in front of all
 * of these is not seen.
 */
export function openPatches(): Patch[] {
	const front = max.frontpatcher;
	const passed = new Set<Patcher>();
	for (const from of front ? [front] : [ownTop(), ...stillOpen()]) {
		for (let w: Wind | null = from.wind; w && !passed.has(w.assoc); w = w.next) passed.add(w.assoc);
	}
	const topLevels = [...passed].filter((p) => !p.box); // a subpatcher in a window of its own has a box
	windows = topLevels.map(read).filter((patch) => !isHost(patch));
	// With Max in front every window is seen: a file without one was closed again, or could not be opened.
	for (const path of opening) if (front || windows.some((patch) => patch.path === path)) opening.delete(path);
	return windows;
}

// Commands arrive while the agent's window has focus, not Max, so remember
// where the user is, and all windows, as they work.
const focusTracker = new Task(() => {
	try {
		registerHost();
		const front = max.frontpatcher;
		if (!front || !isStandalone()) return;
		openPatches();
		const top = read(topLevel(front));
		if (!isHost(top)) focused = top;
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

// The chosen patch as it is now; `null` when it is not open. Once closed, it is found again by its file, if that is open in one window.
function current(chosen: Chosen): Patch | null {
	if (chosen.p && !isOpen(chosen.p)) forget(chosen.p);
	if (!chosen.p && chosen.path !== null) {
		const [again, ...others] = openPatches().filter((patch) => patch.path === chosen.path);
		if (again && !others.length) chosen.p = again.p;
	}
	if (!chosen.p) return null;
	const now = read(chosen.p);
	Object.assign(chosen, now);
	return now;
}

/** Lock the target to an open patch, or with `null` follow the focused window again — the next one, if the last is closed. */
export function lock(patch: Patch | null): void {
	locked = patch && { ...patch };
	if (!patch && focused && !current(focused)) focused = null;
}

/**
 * Lock the target to a file that Max is to open. Whether to ask Max for it: not
 * when it was asked and has not shown the window yet, or there would be two.
 */
export function lockTo(file: PatchIdentity & { path: string }): boolean {
	const { path } = file;
	locked = { ...file, p: null };
	const asked = opening.has(path);
	opening.add(path);
	return !asked;
}

/** The target as it is: `null` when no patch is open and none was chosen; an error when the chosen one is not open, or when none was chosen of those that are. */
export function findTarget(): Outcome<{ target: Patch | null }> {
	if (!isStandalone()) return { ok: true, target: read(ownTop()) };
	const chosen = locked ?? focused;
	if (!chosen) {
		const open = openPatches();
		return open.length ? { ok: false, error: noneChosen(open) } : { ok: true, target: null };
	}
	const target = current(chosen);
	return target ? { ok: true, target } : { ok: false, error: notOpen(chosen) };
}

/** The target, for a command that does not open one. */
export function needTarget(): Outcome<{ target: Patch }> {
	const found = findTarget();
	if (!found.ok) return found;
	return found.target ? { ok: true, target: found.target } : { ok: false, error: NO_TARGET };
}

// Embedded: the one patch the bridge can edit.
export function listPatches(): OpenPatch[] {
	const found = findTarget();
	const target = found.ok ? found.target : null;
	const patches = isStandalone() ? openPatches() : [read(ownTop())];
	return patches.map((patch) => ({ ...identityOf(patch), target: patch.p === target?.p }));
}

/**
 * Opens a new patch and makes it the target, for an edit without one.
 *
 * A new Patcher has no window on screen, and `wind.visible = 1` gives it none
 * while Max is in the background. The `front` message does, and Max stays in
 * the background — but it takes effect later and opens the window at Max's
 * own size, so the size is set once the window is there (Max 9.2).
 */
export function openTarget(): Patch {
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
	const target = { ...read(p), title: "assistant work" };
	focused = { ...target };
	windows.push(target);
	post("bridge: opened a new patcher for the assistant\n");
	return target;
}

/**
 * Standalone mode only: closes the target patch. Its window leaves the list in
 * the same turn (Max 9.2), and its Patcher must not be read any more. The
 * target stays locked to its file, so commands are refused until it is open
 * again or another is chosen — also when Max, in front, now shows another
 * window.
 */
export function closeTarget(target: Patch): void {
	locked = { ...target };
	forget(target.p);
	target.p.message("wclose");
}
