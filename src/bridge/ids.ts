/**
 * Stable ids. A box with a varname has that as its id. The others get
 * `obj-<n>`, which lives as long as the box and is never given twice — not on
 * another level, in another patch or after Max read the patch from its file
 * again either: an id the caller got before finds nothing then, instead of
 * another box. A varname can look like that too ("obj-13"): it is never given
 * to another box of its level.
 */

let given = new Map<Maxobj, string>(); // the boxes without a varname, of the level read last
let count = 0;

/** The boxes of a level with their ids. */
export function identify(boxes: Maxobj[]): Map<Maxobj, string> {
	const names = new Set(boxes.map((box) => box.varname));
	const unnamed = boxes.filter((box) => !box.varname);
	const free = (): string => {
		do count++;
		while (names.has(`obj-${count}`));
		return `obj-${count}`;
	};
	given = new Map(
		unnamed.map((box) => {
			const id = given.get(box);
			return [box, id && !names.has(id) ? id : free()];
		}),
	);
	return new Map(boxes.map((box) => [box, given.get(box) ?? box.varname]));
}
