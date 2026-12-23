/**
 * Which node.script and v8 boxes the model may create once the user allows
 * scripts: those that run a file of the project the patch belongs to. What is
 * not known to be harmless is refused.
 */

import { readdirSync, realpathSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import type { BoxSpec, BridgeCommands } from "../shared/bridge-contract.ts";
import { findProject, isFile, posixPath, projectContents } from "./project-files.ts";

/** The user's switch, in the environment of the MCP server. */
export const SCRIPTS_ALLOWED = ["1", "true"].includes(process.env["MAX_ALLOW_SCRIPTS"] ?? "");

/** What a box of a script object may say. */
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

export const scriptObject = (name: string | null): ScriptObject | null =>
	SCRIPT_OBJECTS.find((object) => object.name === name) ?? null;

function isInside(folder: string, file: string): boolean {
	const path = relative(realpathSync.native(folder), realpathSync.native(file));
	return path.split(sep)[0] !== ".." && !isAbsolute(path);
}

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

// Every file Max could take for the name has to pass, whichever it prefers.
function fileRefusal(file: string, patch: string): string | null {
	const project = findProject(patch);
	const names = extname(file) ? [file] : [file, `${file}.js`];
	const listed = project === null ? [] : projectContents(project).filter(({ name }) => names.includes(name));
	const found = [...names.map((name) => join(dirname(patch), name)), ...listed.map(({ path }) => path)].filter(isFile);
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

/** Why the model may not create this box of a script object, or `null` when it may. `files` are those of the patch it goes into. */
export function scriptRefusal(
	object: ScriptObject,
	{ text }: BoxSpec,
	files: BridgeCommands["get_files"]["result"],
	volumes: string,
): string | null {
	const refused = textRefusal(object, text);
	if (refused !== null) return refused;
	if (files.patch.path === null)
		return "The patch was never saved, so it has no folder to take the script from. Ask the user to save it once (File > Save).";
	const [, file = ""] = text.split(/\s+/);
	return fileRefusal(file, posixPath(files.patch.path, volumes));
}
