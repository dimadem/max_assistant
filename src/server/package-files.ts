/**
 * The files of the Max package, for whoever copies it: the archives (scripts/)
 * and install_bridge.
 */

import { copyFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isFile } from "./project-files.ts";

/** What is shipped, of the repository: files, and folders with all that is in them. */
const CONTENT = [
	"package-info.json",
	"extras",
	"patchers",
	"javascript",
	"code",
	".claude-plugin",
	"skills",
	"README.md",
	"LICENSE",
	"THIRD_PARTY_LICENSES.txt",
] as const;

/** The files of the package in `root`, by their paths in it. Throws when an item is not there. */
export function packageFiles(root: string): string[] {
	return CONTENT.flatMap((item) =>
		statSync(join(root, item)).isDirectory()
			? readdirSync(join(root, item), { recursive: true, encoding: "utf-8" }).map((name) => join(item, name))
			: [item],
	).filter((file) => basename(file) !== ".DS_Store" && isFile(join(root, file)));
}

/** Copies these files, with the folders they are in. */
export function copyFiles(files: string[], from: string, to: string): void {
	for (const file of files) {
		mkdirSync(dirname(join(to, file)), { recursive: true });
		copyFileSync(join(from, file), join(to, file));
	}
}
