/**
 * The patch the bridge edits. Embedded: the patch it sits in. Standalone: the
 * one locked with select_patch or open_patch, else the patcher window the user
 * focused last; a new one is opened when there is neither and a mutation needs
 * it.
 *
 * The target never changes by itself. When the patch that was chosen is
 * closed, commands that need a target are refused, and go on when its file is
 * open again; only the user, by going to another window, or the caller, with
 * select_patch or open_patch, makes another patch the target.
 */

import type { BridgeCommands } from "../shared/bridge-contract.ts";
import { isOpen, isSame, type Patch, type PatchIdentity, read } from "./entry.ts";
import type { Outcome } from "./handler.ts";
import { bridgeHosts, isHost, isStandalone, ownTop, topLevel } from "./host.ts";

/** A patch that edits go to; `p` is `null` while it is not open. */
interface Chosen extends PatchIdentity {
	p: Patcher | null;
}

let pinned: Chosen | null = null; // locked: wins over focus
let focused: Chosen | null = null; // where the user was last, or the patch the bridge opened itself
let windows: Patch[] = []; // the open patches as last seen, without those that host a bridge

const NO_TARGET =
	"No patch is chosen: click its window in Max, choose an open one with select_patch, or open a file with open_patch.";

function notOpen({ title, path }: PatchIdentity): string {
	return `Edits go to the patch "${title}" (${path || "never saved"}), but it is not open: it was closed, or Max has not shown its window yet. No other patch is used instead. Open it with open_patch, choose another with select_patch, or follow the window the user goes to: select_patch with null.`;
}

// The top-level patcher windows from `wind` to the back of Max's window list,
// without those that host a bridge. The list holds visible patcher windows
// only; those of subpatchers have a box.
function patchWindows(wind: Wind): Patch[] {
	const hosts = bridgeHosts();
	const patches: Patch[] = [];
	for (let w: Wind | null = wind; w; w = w.next) {
		const p = w.assoc;
		if (!p.box && !isHost(p, hosts)) patches.push(read(p));
	}
	return patches;
}

// A closed patch is not asked again (isOpen).
function forget(closed: Chosen): void {
	windows = windows.filter((patch) => patch.p !== closed.p && !isSame(patch, closed));
	for (const chosen of [pinned, focused]) if (chosen && isSame(chosen, closed)) chosen.p = null;
}

/**
 * Standalone mode only: the patches select_patch can choose from.
 * max.frontpatcher is null while Max is in the background, and the window list
 * can only be walked from a window to the back: then from the bridge's own,
 * and the patches in front of it are those that were seen before.
 */
export function openPatches(): Patch[] {
	const front = max.frontpatcher;
	const seen = patchWindows((front ?? ownTop()).wind);
	const isSeen = (patch: Patch) => seen.some((other) => isSame(other, patch));
	for (const patch of front ? [] : windows) {
		if (isSeen(patch)) continue;
		if (!isOpen(patch.p)) forget(patch);
		else if (!isSeen(read(patch.p))) seen.push(read(patch.p));
	}
	windows = seen;
	return windows;
}

// Commands arrive while the agent's window has focus, not Max, so remember
// where the user is, and all windows, as they work.
const focusTracker = new Task(() => {
	try {
		const hosts = bridgeHosts(); // on every tick: the first one registers this bridge's host
		const front = max.frontpatcher;
		if (!front || !isStandalone()) return;
		openPatches();
		const top = topLevel(front);
		if (!isHost(top, hosts)) focused = read(top);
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
	if (chosen.p && !isOpen(chosen.p)) forget(chosen);
	if (!chosen.p && chosen.path) {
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
	pinned = patch && { ...patch };
	if (!patch && focused && !current(focused)) focused = null;
}

/** Lock the target to a file that Max is about to open. */
export function lockTo(path: string): void {
	pinned = { p: null, title: (path.split("/").pop() ?? path).replace(/\.maxpat$/, ""), path, first: null };
}

/** The target as it is: `null` when the bridge is standalone and no patch was ever chosen; an error when the chosen one is not open. */
export function findTarget(): Outcome<{ target: Patch | null }> {
	if (!isStandalone()) return { ok: true, target: read(ownTop()) };
	const chosen = pinned ?? focused;
	if (!chosen) return { ok: true, target: null };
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
export function listPatches(): BridgeCommands["list_patches"]["result"]["patches"] {
	const found = findTarget();
	const target = found.ok ? found.target : null;
	const patches = isStandalone() ? openPatches() : [read(ownTop())];
	return patches.map((patch) => ({
		title: patch.title,
		path: patch.path || null,
		target: target !== null && isSame(patch, target),
	}));
}

/**
 * Opens a new patch and makes it the target, for a mutation without one.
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
	pinned = { ...target };
	forget(target);
	target.p.message("wclose");
}
