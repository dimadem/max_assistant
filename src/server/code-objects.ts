/**
 * Objects that run code, and which of them the model may create. It acts on
 * text it did not write (a patch, a console line, a web page), so the user adds
 * such an object by hand. The user may allow node.script and v8 for the scripts
 * of the project the patch belongs to; of these, what is not known to be
 * harmless is refused.
 */

import { readdirSync, realpathSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, relative, sep } from "node:path";
import type { BoxSpec, BridgeReply } from "../shared/bridge-contract.ts";
import type { Bridge } from "./bridge-client.ts";
import { findProject, posixPath, projectContents, scriptFiles, VOLUMES } from "./project-files.ts";

/** The user's switch, in the environment of the MCP server. */
const scriptsAllowed = (): boolean => ["1", "true"].includes(process.env["MAX_ALLOW_SCRIPTS"] ?? "");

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
	// No objects of their own: the box of any of these, given in the `@text`
	"newobj",
	"newex",
]);

/** Of any box: a JavaScript file that draws it. */
const PAINTER = "@jspainterfile";

/** An object the user may allow, and what its box may say. */
interface ScriptObject {
	name: string;
	/** Of the file; "" where the extension may be left out */
	extensions: string[];
	attributes: string[];
}

// Attributes by the reference pages. Left out on purpose: node_bin_path, npm_bin_path and pm_path (another program
// runs), options (only in the guide of Node for Max; node's own: --require runs another file), log_path (writes a
// file), and embed of v8 (from then on the box runs the copy in the patch, not the file).
const SCRIPT_OBJECTS: ScriptObject[] = [
	{
		name: "node.script",
		extensions: [".js", ".mjs", ".cjs"],
		attributes: ["args", "autostart", "defer", "restart", "watch"],
	},
	{ name: "v8", extensions: [".js", ""], attributes: ["parameter_enable", "parameter_mappable"] },
];

// How Max may read the text of a box: it takes quotes and backslashes out of a word, "js" and \js are js. Whether a quote
// inside a word ends it is not known, so both readings count. The letter case is folded as a precaution, "ſ" to s too:
// externals are files, and the default macOS file system ignores case.
function readings(text: string): string[] {
	const plain = text.replace(/\\/g, "").toUpperCase().toLowerCase();
	return [plain.replace(/"/g, ""), plain.replace(/"/g, " ")];
}

// The name of the code object a box asks for, `null` for any other box.
function codeObject({ box, text }: BoxSpec): string | null {
	if (box !== "object") return null;
	const names = readings(text).map((reading) => /[^\s,;]+/.exec(reading)?.[0] ?? "");
	return names.find((name) => RUNS_CODE.has(name)) ?? null;
}

const hasPainter = ({ box, text }: BoxSpec): boolean =>
	box === "object" && readings(text).some((reading) => reading.includes(PAINTER));

const scriptObject = (name: string | null): ScriptObject | null =>
	SCRIPT_OBJECTS.find((object) => object.name === name) ?? null;

// What the text of the box may say, whatever is on disk. Without the characters Max reads in its own way, its words are Max's too.
function textRefusal({ name, extensions, attributes }: ScriptObject, text: string): string | null {
	const [, file = "", ...rest] = text.split(/\s+/);
	if (/["\\,;]/.test(text))
		return `Quotes, backslashes, commas and semicolons are refused in a ${name} box: Max reads them in its own way. Use a file name and arguments without them, and without spaces.`;
	if (file.startsWith("@") || !Number.isNaN(Number(file)))
		return `The first argument of ${name} has to be its script file, before any attribute: "${name} my-script.js".`;
	if (/[/:]/.test(file))
		return `"${file}" is a path. Write the file name alone: Max finds it beside the patch or by the .maxproj.`;
	if (!extensions.includes(extname(file)))
		return `"${file}" is not a script ${name} may run here: ${extensions.filter(Boolean).join(", ")} only.`;
	const unsafe = rest.find((word) => word.startsWith("@") && !attributes.includes(word.slice(1)));
	return unsafe
		? `${unsafe} is not allowed in a ${name} box, only ${attributes.map((attribute) => `@${attribute}`).join(", ")}. Leave it out, or ask the user to set it by hand.`
		: null;
}

function isInside(folder: string, file: string): boolean {
	const path = relative(realpathSync.native(folder), realpathSync.native(file));
	return path.split(sep)[0] !== ".." && !isAbsolute(path);
}

// Every file Max could take for the name has to pass, whichever it prefers.
function fileRefusal({ name }: ScriptObject, file: string, patch: string): string | null {
	const project = findProject(patch);
	const found = scriptFiles(name, file, [patch], projectContents(project));
	if (found.length === 0)
		return project === null
			? `There is no ${file} beside the patch, in ${dirname(patch)}. Write the file there first.`
			: `Max would not find ${file}: it is not beside the patch, in ${dirname(patch)}, and ${project} lists no such file. Write it beside the patch, or list it in the .maxproj under contents → code, with its folder in singleton.projectrelativepath ("./code").`;
	const folder = dirname(project ?? patch);
	for (const path of found) {
		if (!readdirSync(dirname(path)).includes(basename(path)))
			return `${path} is spelled differently on disk. Use the exact file name, letter case included.`;
		if (!isInside(folder, path))
			return `${path} is really ${realpathSync.native(path)}, outside the project folder ${folder}. Only scripts of the project are allowed: put the file itself there.`;
	}
	return null;
}

/** Why the model may not create this box, or `null` when it may. `files`: those of the patch it goes into, once the user allowed its scripts. */
export function refusal(spec: BoxSpec, files: BridgeReply<"get_files"> | null, volumes: string): string | null {
	if (hasPainter(spec))
		return `${PAINTER} runs a JavaScript file inside Max, so the assistant does not create a box with it. Leave it out, or ask the user to set it by hand.`;
	const name = codeObject(spec);
	if (name === null) return null;
	const script = scriptObject(name);
	if (script === null || files === null) {
		const refused = `"${name}" runs code inside Max, so the assistant does not create it. Ask the user to add this object to the patch by hand.`;
		return script === null
			? refused
			: `${refused} Or the user can allow scripts of the patch's project: MAX_ALLOW_SCRIPTS=1 in the environment of this MCP server.`;
	}
	if (!files.ok) return files.error;
	const refused = textRefusal(script, spec.text);
	if (refused !== null) return refused;
	if (files.patch.path === null)
		return "The patch was never saved, so it has no folder to take the script from. Ask the user to save it once (File > Save).";
	const [, file = ""] = spec.text.split(/\s+/);
	return fileRefusal(script, file, posixPath(files.patch.path, volumes));
}

/** The same for several boxes, by the user's switch. The bridge is asked for the files of the patch only when a box depends on them. */
export async function refusals(bridge: Bridge, specs: BoxSpec[]): Promise<(string | null)[]> {
	const askFiles = scriptsAllowed() && specs.some((spec) => scriptObject(codeObject(spec)) !== null);
	const files = askFiles ? await bridge.call("get_files", {}) : null;
	return specs.map((spec) => refusal(spec, files, VOLUMES));
}
