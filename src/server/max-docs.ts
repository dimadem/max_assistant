/**
 * Where Max keeps its documentation, and lookups into it: reference pages
 * (*.maxref.xml), help patches (*.maxhelp), the User Guide database.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { maxFolders } from "./max-paths.ts";
import { buildIndex, type ObjectEntry, type RefSummary, summarizeRefpage } from "./object-index.ts";

const { resources, user, shared } = maxFolders(process.platform, homedir());
export const MAX_REFPAGES = join(resources, "docs", "refpages");
export const USERGUIDE_DB = join(resources, "docs", "userguide", "userguide_search.sqlite");
const MAX_APP_HELP = join(resources, "help");
const MAX_USER_ROOTS = [join(user, "Library"), join(user, "Packages"), join(shared, "Packages")];
const REF_DIRS = ["max-ref", "msp-ref", "jit-ref", "m4l-ref"];

export function findHelpPatch(maxclass: string): string | null {
	const filename = `${maxclass}.maxhelp`;

	if (existsSync(MAX_APP_HELP)) {
		try {
			const flat = join(MAX_APP_HELP, filename);
			if (existsSync(flat)) return flat;
			for (const entry of readdirSync(MAX_APP_HELP, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const p = join(MAX_APP_HELP, entry.name, filename);
				if (existsSync(p)) return p;
			}
		} catch {}
	}

	for (const root of MAX_USER_ROOTS) {
		if (!existsSync(root)) continue;
		try {
			for (const entry of readdirSync(root, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const p = join(root, entry.name, "help", filename);
				if (existsSync(p)) return p;
			}
		} catch {}
	}

	return null;
}

export function findRefpage(name: string): string | null {
	for (const dir of REF_DIRS) {
		const p = join(MAX_REFPAGES, dir, `${name}.maxref.xml`);
		if (existsSync(p)) return readFileSync(p, "utf-8");
	}
	return null;
}

export function reference(name: string): RefSummary | null {
	const xml = findRefpage(name);
	return xml ? summarizeRefpage(xml) : null;
}

let objectIndex: ObjectEntry[] | null = null;
export const getIndex = () => (objectIndex ??= buildIndex(MAX_REFPAGES));
