/**
 * A remembered patcher window. A freed Patcher can't be probed safely (any
 * access prints "bad object"), but a Maxobj has `valid`: liveness is checked
 * via an object inside the patch, the sentinel.
 */

export interface Entry {
	p: Patcher;
	/** Window title without its "(unlocked)"… suffix */
	title: string;
	/** `null` for an empty patch */
	sentinel: Maxobj | null;
}

export function cleanTitle(title: string): string {
	return title.replace(/\s*\((unlocked|presentation|locked)\)\s*$/i, "");
}

export function remember(p: Patcher): Entry {
	let sentinel: Maxobj | null = null;
	let title = "";
	try {
		const first = p.firstobject;
		if (first?.valid) sentinel = first;
		title = cleanTitle(p.wind.title || p.name);
	} catch {}
	return { p, title, sentinel };
}

export function safeValid(obj: Maxobj): boolean {
	try {
		return obj.valid === 1;
	} catch {
		return false;
	}
}

// Empty patches have no sentinel: assumed alive until the user focuses another
// patch (the tracker replaces the entry) — they get one after the first edit.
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
