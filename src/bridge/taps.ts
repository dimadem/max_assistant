/**
 * The objects the abstraction puts around the [v8] (patchers/max_assistant.bridge.maxpat).
 */

import type { Outcome } from "./handler.ts";

/** The objects of one class that feed this [v8], through any number of boxes: none when it is used without the abstraction. */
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

/** The same, for a command that can do nothing without them: what the bridge `cannot` do then. */
export function needTaps(maxclass: string, cannot: string): Outcome<{ objs: Maxobj[] }> {
	const objs = taps(maxclass);
	if (objs.length > 0) return { ok: true, objs };
	return {
		ok: false,
		error: `This bridge can't ${cannot}: it is a bare [v8 max_assistant.bridge.js]. Use the [max_assistant.bridge] abstraction instead (Extras > Max Assistant Bridge, or [max_assistant.bridge] in the patch).`,
	};
}
