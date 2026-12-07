/**
 * The objects the abstraction puts around the [v8] (patchers/max_assistant.bridge.maxpat).
 */

import { sameObj } from "./box.ts";

function cordSources(box: Maxobj): Maxobj[] {
	return box.patchcords.inputs.map((c) => c.srcobject);
}

// The objects of one class that feed this [v8], through any number of boxes:
// none when it is used without the abstraction.
export function taps(maxclass: string): Maxobj[] {
	const upstream: Maxobj[] = [];
	const visit = (box: Maxobj) => {
		for (const src of cordSources(box)) {
			if (upstream.some((seen) => sameObj(seen, src))) continue;
			upstream.push(src);
			visit(src);
		}
	};
	visit(globalThis.box);
	return upstream.filter((obj) => obj.maxclass === maxclass);
}
