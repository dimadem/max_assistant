/**
 * Stable ids. Objects without a varname get `obj-<n>` ids that live as long
 * as the object and are never reused, so deleting one object can't re-point
 * another id.
 */

import { sameObj } from "./box.ts";
import { safeValid } from "./entry.ts";

let registry: { obj: Maxobj; id: string }[] = []; // objects of the current level
let nextObjId = 1;

export function clearIds(): void {
	registry = [];
	nextObjId = 1;
}

export function idFor(obj: Maxobj): string {
	if (obj.varname) return obj.varname;
	for (const r of registry) {
		if (sameObj(r.obj, obj)) {
			r.obj = obj;
			return r.id;
		}
	}
	const id = `obj-${nextObjId++}`;
	registry.push({ obj, id });
	return id;
}

/** Keeps the ids of `objs`, the objects of the current level, and drops the rest. */
export function pruneIds(objs: Maxobj[]): void {
	// drop freed objects BEFORE touching them (avoids "bad object" spam)
	registry = registry.filter((r) => safeValid(r.obj) && objs.some((o) => sameObj(o, r.obj)));
}

/** The object that was given the id `obj-<n>`. */
export function registered(id: string): Maxobj | null {
	return registry.find((r) => r.id === id)?.obj ?? null;
}
