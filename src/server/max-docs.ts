/**
 * Max's documentation on disk — reference pages (*.maxref.xml), help patches
 * (*.maxhelp), the User Guide database — and lookups into it by the name of an
 * object, whichever of its names that is.
 */

import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { maxFolders, namesIn } from "./max-paths.ts";
import { buildIndex, type IndexEntry, pageTitle, REFPAGE, type RefSummary, summarizeRefpage } from "./object-index.ts";

const HELP_PATCH = ".maxhelp";

const { resources, user, shared } = maxFolders(process.platform, homedir());
export const MAX_REFPAGES = join(resources, "docs", "refpages");
export const USERGUIDE_DB = join(resources, "docs", "userguide", "userguide_search.sqlite");
const PACKAGE_FOLDERS = [
	join(resources, "packages"),
	join(user, "Library"),
	join(user, "Packages"),
	join(shared, "Packages"),
];

export interface MaxDocs {
	index: IndexEntry[];
	/** Reference pages by the name of the object, and by that of the file */
	pages: Map<string, IndexEntry>;
	/** Paths of the help patches by the name of the file */
	helpPatches: Map<string, string>;
	/** What else to look an object up by, best first */
	aliases: Map<string, string[]>;
}

/** The files with this ending in a folder, at any depth. */
function filesIn(folder: string, ending: string): string[] {
	try {
		const files = readdirSync(folder, { recursive: true, encoding: "utf-8" });
		return files
			.filter((file) => file.endsWith(ending))
			.sort()
			.map((file) => join(folder, file));
	} catch {
		return []; // no such folder
	}
}

// The first of two entries with one key stays: Max's own files come before those of packages.
const firstByKey = <T>(entries: (readonly [string, T])[]): Map<string, T> => new Map(entries.toReversed());

// `max objectfile <name> <external> <class>…;` — a box with this name loads the external, as this class where one is given.
function aliasesIn(initFile: string): (readonly [string, string[]])[] {
	return [...readFileSync(initFile, "utf-8").matchAll(/^\s*max objectfile\s+([^;]+);/gm)].map(([, words = ""]) => {
		const [name = "", external = "", ...classes] = words.trim().split(/\s+/);
		return [name, [...classes, external]] as const;
	});
}

/** Reads what is in the folder of Max's own files (C74), and in the packages: the folders inside `packageFolders`. */
export function readMaxDocs(resources: string, packageFolders: string[]): MaxDocs {
	const roots = [resources, ...packageFolders.flatMap((folder) => namesIn(folder).map((name) => join(folder, name)))];
	const files = (folder: string, ending: string) => roots.flatMap((root) => filesIn(join(root, folder), ending));
	const index = buildIndex(files("docs", REFPAGE));
	return {
		index,
		pages: firstByKey([
			...index.map((entry) => [entry.name, entry] as const),
			...index.map((entry) => [pageTitle(entry.file), entry] as const),
		]),
		helpPatches: firstByKey(files("help", HELP_PATCH).map((file) => [basename(file, HELP_PATCH), file] as const)),
		aliases: firstByKey(files("init", ".txt").flatMap(aliasesIn)),
	};
}

let installed: MaxDocs | null = null;
/** The documentation of the installed Max, read at the first use. */
export const maxDocs = (): MaxDocs => (installed ??= readMaxDocs(resources, PACKAGE_FOLDERS));

const namesOf = (docs: MaxDocs, name: string): string[] => [name, ...(docs.aliases.get(name) ?? [])];

export function findPage(docs: MaxDocs, name: string): IndexEntry | null {
	return namesOf(docs, name).flatMap((known) => docs.pages.get(known) ?? [])[0] ?? null;
}

/** The path of the help patch; that of `*~` is called times~, as its reference page is. */
export function findHelpPatch(docs: MaxDocs, name: string): string | null {
	const titles = namesOf(docs, name).flatMap((known) => {
		const page = docs.pages.get(known);
		return page ? [known, pageTitle(page.file)] : [known];
	});
	return titles.flatMap((title) => docs.helpPatches.get(title) ?? [])[0] ?? null;
}

export function summaryOf(page: IndexEntry): RefSummary | null {
	const summary = summarizeRefpage(readFileSync(page.file, "utf-8"));
	return summary && { ...summary, name: page.name };
}

export function reference(name: string): RefSummary | null {
	const page = findPage(maxDocs(), name);
	return page && summaryOf(page);
}
