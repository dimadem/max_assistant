/**
 * What the model may not put into the user's patch: objects that run
 * arbitrary code inside Max. The model acts on text it did not write (a patch,
 * a console line, a web page), so such an object has to be added by the user.
 */

import type { BoxSpec } from "../shared/bridge-contract.ts";

// Each entry with the digest of its reference page (Max 9.2, C74/docs/refpages
// and C74/packages/Node for Max/docs/refpages).
const RUNS_CODE = new Set([
	"js", // Execute Javascript (Legacy Engine)
	"jsui", // Javascript user interfaces and graphics (Legacy Engine)
	"v8", // Execute Javascript (Modern Engine)
	"v8ui", // Javascript user interfaces and graphics (Modern Engine)
	"v8.codebox", // Execute Javascript (Modern Engine)
	"jstrigger", // Execute Javascript instructions sequentially
	"node.script", // Control a local Node.js process from Max
	"node.codebox", // Control a local Node.js process from Max
	"mxj", // Execute Java in Max
	"mxj~", // Java in MSP
	"jit.gl.lua", // Script OpenGL and Jitter with Lua.
]);

/** Why the model may not create this box, or `null` when it may. */
export function refusal(spec: BoxSpec): string | null {
	if (spec.box !== "object") return null;
	// Lower-cased as a precaution: externals are files, and the default macOS file system ignores case.
	const name = String(spec.atoms[0] ?? "").toLowerCase();
	return RUNS_CODE.has(name)
		? `"${name}" runs code inside Max, so the assistant does not create it. Ask the user to add this object to the patch by hand.`
		: null;
}
