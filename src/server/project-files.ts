/**
 * Where the files of a Max project are on disk: Max's paths and those of the
 * system, the project file around a patch, and the file a script box runs.
 */

import { readFileSync, type Stats, statSync } from "node:fs";
import { dirname, extname, isAbsolute, join } from "node:path";
import type { BridgeCommands, ScriptBox } from "../shared/bridge-contract.ts";
import type { PatchIdentity } from "../shared/patch.ts";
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

/** A patch as the bridge names it → as the tools do: with the path on disk. */
export const patchOnDisk = <Patch extends PatchIdentity>(patch: Patch): Patch => ({
	...patch,
	path: patch.path === null ? null : posixPath(patch.path, VOLUMES),
});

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

interface ListedFile {
	name: string;
	path: string;
}

/** The files a project lists. One without a path of its own is in the folder of its group, as in the projects that ship with Max. */
export function projectContents(project: string | null): ListedFile[] {
	if (project === null) return [];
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

/**
 * The files Max may take for the script a box names, in the order it documents
 * for its search: beside the `patchers` — the patch, the patcher file the box is
 * in — and then as the project has them `listed`. Only files that exist.
 */
export function scriptFiles(object: string, file: string, patchers: string[], listed: ListedFile[]): string[] {
	// js and its kind may leave out the extension; node.script does not.
	const names = object === "node.script" || extname(file) ? [file] : [file, `${file}.js`];
	const relative = names.filter((name) => !isAbsolute(name));
	return [
		...names.filter(isAbsolute),
		...patchers.flatMap((patcher) => relative.map((name) => join(dirname(patcher), name))),
		...listed.filter(({ name }) => names.includes(name)).map(({ path }) => path),
	].filter(isFile);
}

/** A script box, and its file on disk: `null` when it was not found. */
type LocatedScript = ScriptBox & { path: string | null };

interface ProjectFiles {
	/** The .maxproj, `null` for a patch outside a project */
	project: string | null;
	scripts: LocatedScript[];
}

/** Finds the scripts of a patch: where Max looks for them, last where the bridge found the name on the search path. */
export function locateScripts(files: BridgeCommands["get_files"]["result"], volumes: string): ProjectFiles {
	const onDisk = (path: string | null) => (path === null ? [] : [posixPath(path, volumes)]);
	const patch = onDisk(files.patch.path);
	const project = patch.map(findProject)[0] ?? null;
	const listed = projectContents(project);
	const locate = ({ object, file, patcher, found }: ScriptBox): string | null => {
		const documented = scriptFiles(object, posixPath(file, volumes), [...patch, ...onDisk(patcher)], listed);
		return [...documented, ...onDisk(found).filter(isFile)][0] ?? null;
	};
	return { project, scripts: files.scripts.map((script) => ({ ...script, path: locate(script) })) };
}
