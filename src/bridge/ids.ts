/**
 * Stable ids. Objects without a varname get `obj-<n>` ids that live as long
 * as the object and are never reused — not on another level, in another patch
 * or after Max read the patch from its file again either: an id the caller got
 * before finds nothing then, instead of another object.
 */

let given = new Map<Maxobj, string>(); // the ids of the level read last
let count = 0;

/** The objects of a level with their ids. */
export function identify(objs: Maxobj[]): { obj: Maxobj; id: string }[] {
	const listed = objs.map((obj) => ({ obj, id: obj.varname || (given.get(obj) ?? `obj-${++count}`) }));
	given = new Map(listed.filter(({ obj }) => !obj.varname).map(({ obj, id }) => [obj, id]));
	return listed;
}
