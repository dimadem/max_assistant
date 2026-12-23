/**
 * Where the files of a Max project are on disk: Max's paths and those of the
 * system, the project file around a patch, and the file a script box runs.
 */

import { readFileSync, type Stats, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join } from "node:path";
import type { BridgeCommands, ScriptBox } from "../shared/bridge-contract.ts";
import { fromMaxPath, isInApp, namesIn, toMaxPath } from "./max-paths.ts";

/** Where macOS mounts volumes; the one it started from is a link to "/" there. */
export const VOLUMES = "/Volumes";

function stat(path: string): Stats | null {
	try {
		return statSync(path);
	} catch {
		return null;
	}
}

export const isFile = (path: string): boolean => stat(path)?.isFile() ?? false;

/** When the file was last written (ms), `null` when there is none. */
export const modifiedAt = (path: string): number | null => stat(path)?.mtimeMs ?? null;

// As bigint: a Windows file id does not fit a number, and two files would look the same.
function identity(path: string): string | null {
	try {
		const { dev, ino } = statSync(path, { bigint: true });
		return `${dev}:${ino}`;
	} catch {
		return null;
	}
}

/** Two paths of one file: links, letter case and Unicode forms aside. */
export function sameFile(a: string, b: string): boolean {
	const one = identity(a);
	return one !== null && one === identity(b);
}

export const isInMaxApp = (path: string): boolean => isInApp(path, process.platform);

/** Max's path → the path on disk; `volumes` is `VOLUMES` (macOS). */
export const posixPath = (path: string, volumes: string): string => fromMaxPath(path, volumes, process.platform);

/** The way back. */
export const maxPath = (path: string, volumes: string): string => toMaxPath(path, volumes, process.platform);

/** The .maxproj of the project a file belongs to: in the nearest folder up that has one. */
export function findProject(file: string): string | null {
	let folder = dirname(file);
	while (true) {
		const project = namesIn(folder).find((name) => name.endsWith(".maxproj"));
		if (project) return join(folder, project);
		const parent = dirname(folder);
		if (parent === folder) return null;
		folder = parent;
	}
}

/** A .maxproj, as far as it is read here. Cycling '74's file format, so its optional fields stay optional. */
interface RawProject {
	contents?: { [group: string]: { [name: string]: { singleton?: { projectrelativepath?: string } } } };
}

/** The files a project lists. One without a path of its own is in the folder of its group, as in the projects that ship with Max. */
export function projectContents(project: string): { name: string; path: string }[] {
	try {
		const { contents = {} }: RawProject = JSON.parse(readFileSync(project, "utf-8"));
		return Object.entries(contents).flatMap(([group, files]) =>
			Object.entries(files).map(([name, { singleton }]) => ({
				name,
				path: join(dirname(project), singleton?.projectrelativepath ?? group, name),
			})),
		);
	} catch {
		return []; // unreadable: Max's own search is left
	}
}

/** A script box, and its file on disk: `null` when it was not found. */
type LocatedScript = ScriptBox & { path: string | null };

interface ProjectFiles {
	/** The .maxproj, `null` for a patch outside a project */
	project: string | null;
	scripts: LocatedScript[];
}

// js and its kind may leave out the extension; node.script does not.
function fileNames({ object, file }: ScriptBox): string[] {
	return object === "node.script" || extname(file) ? [file] : [file, `${file}.js`];
}

/**
 * Finds the scripts of a patch the way Max documents its search: the folder of
 * the patch, of the patcher file the box is in, then the project; last, what
 * the bridge found on the search path. Only files that exist.
 */
export function locateScripts(files: BridgeCommands["get_files"]["result"], volumes: string): ProjectFiles {
	const patch = files.patch.path === null ? null : posixPath(files.patch.path, volumes);
	const project = patch === null ? null : findProject(patch);
	const listed = project === null ? [] : projectContents(project);
	const locate = (script: ScriptBox): string | null => {
		const patcher = script.patcher === null ? null : posixPath(script.patcher, volumes);
		const folders = [patch, patcher].flatMap((path) => (path === null ? [] : [dirname(path)]));
		const names = fileNames(script).map((name) => posixPath(name, volumes));
		const candidates = [
			...names.filter(isAbsolute),
			...folders.flatMap((folder) => names.filter((name) => !isAbsolute(name)).map((name) => join(folder, name))),
			...listed.filter(({ name }) => names.includes(name)).map(({ path }) => path),
			...(script.found === null ? [] : [posixPath(script.found, volumes)]),
		];
		return candidates.find(isFile) ?? null;
	};
	return { project, scripts: files.scripts.map((script) => ({ ...script, path: locate(script) })) };
}
