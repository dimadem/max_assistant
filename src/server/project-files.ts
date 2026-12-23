/**
 * Where the files of a Max project are on disk: Max's paths and POSIX paths,
 * the project file around a patch, and the file a script box runs.
 */

import { readdirSync, readFileSync, realpathSync, type Stats, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative } from "node:path";
import type { BridgeCommands, ScriptBox } from "../shared/bridge-contract.ts";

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

/** Two paths of one file: links, letter case and Unicode forms aside. */
export function sameFile(a: string, b: string): boolean {
	const [one, other] = [stat(a), stat(b)];
	return !!one && !!other && one.dev === other.dev && one.ino === other.ino;
}

export const isInMaxApp = (path: string): boolean => path.includes("/Max.app/Contents/");

function isBootVolume(volume: string, volumes: string): boolean {
	try {
		return realpathSync(join(volumes, volume)) === "/";
	} catch {
		return false;
	}
}

/** `Macintosh HD:/Users/x` → `/Users/x`, `Disk:/x` → `/Volumes/Disk/x`; a path without a volume stays as it is. */
export function posixPath(path: string, volumes: string): string {
	const [, volume, rest] = /^([^/:]+):(\/.*)$/.exec(path) ?? [];
	if (!volume || !rest) return path;
	return isBootVolume(volume, volumes) ? rest : join(volumes, volume, rest);
}

/** The way back, to the `Drive:/path/to/file` Max documents for absolute paths. */
export function maxPath(path: string, volumes: string): string {
	const [volume, ...rest] = relative(volumes, path).split("/");
	if (volume && volume !== ".." && !isBootVolume(volume, volumes)) return `${volume}:/${rest.join("/")}`;
	const boot = namesIn(volumes).find((name) => isBootVolume(name, volumes));
	return boot ? `${boot}:${path}` : path;
}

function namesIn(folder: string): string[] {
	try {
		return readdirSync(folder).sort();
	} catch {
		return [];
	}
}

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
