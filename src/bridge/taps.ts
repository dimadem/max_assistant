/**
 * The objects the abstraction puts around the [v8] (patchers/max_assistant.bridge.maxpat).
 */

// The objects of one class that feed this [v8], through any number of boxes:
// none when it is used without the abstraction.
export function taps(maxclass: string): Maxobj[] {
	const upstream = new Set<Maxobj>();
	const visit = (box: Maxobj) => {
		for (const { srcobject } of box.patchcords.inputs) {
			if (upstream.has(srcobject)) continue;
			upstream.add(srcobject);
			visit(srcobject);
		}
	};
	visit(globalThis.box);
	return [...upstream].filter((obj) => obj.maxclass === maxclass);
}
