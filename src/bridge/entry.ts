/**
 * A remembered patcher window. A freed Patcher can't be probed safely (any
 * access prints "bad object"), but a Maxobj has `valid`: liveness is checked
 * via an object inside the patch, the sentinel.
 */

import type { PatchIdentity } from "./open-patches.ts";

export interface Entry extends PatchIdentity {
	p: Patcher;
	/** `null` for an empty patch */
	sentinel: Maxobj | null;
}

function cleanTitle(title: string): string {
	return title.replace(/\s*\((unlocked|presentation|locked)\)\s*$/i, "");
}

export function remember(p: Patcher): Entry {
	let sentinel: Maxobj | null = null;
	let title = "";
	let path = "";
	try {
		const first = p.firstobject;
		if (first?.valid) sentinel = first;
		title = cleanTitle(p.wind.title || p.name);
		path = p.filepath;
	} catch {}
	return { p, title, path, sentinel };
}

export function safeValid(obj: Maxobj): boolean {
	try {
		return obj.valid === 1;
	} catch {
		return false;
	}
}

// Empty patches have no sentinel: assumed alive until the window list, read by
// target.ts, no longer has them — they get one after the first edit.
export function alive(e: Entry | null): boolean {
	return !!e && (e.sentinel ? safeValid(e.sentinel) : true);
}

export function samePatcher(a: Patcher, b: Patcher): boolean {
	if (a === b) return true;
	try {
		return a.wind.title === b.wind.title && a.filepath === b.filepath;
	} catch {
		return false;
	}
}
