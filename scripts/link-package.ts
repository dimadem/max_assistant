/**
 * Install this repository as a Max Package by symlinking it into the user's
 * Packages folder: Max then finds the patchers, the [v8] bridge and the chat
 * script on its search path, and lists the patchers in the Extras menu.
 *
 * Run: `bun run link:max`, then restart Max (packages are loaded at launch).
 */

import { existsSync, lstatSync, mkdirSync, readlinkSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
const PACKAGES_DIR = join(homedir(), "Documents", "Max 9", "Packages");
const LINK = join(PACKAGES_DIR, "max_assistant");

const isSymlink = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

if (isSymlink(LINK)) {
	const target = resolve(PACKAGES_DIR, readlinkSync(LINK));
	if (target !== PACKAGE_ROOT) throw new Error(`${LINK} already links to ${target} — remove it first.`);
	console.log(`Already linked: ${LINK} → ${PACKAGE_ROOT}`);
} else if (existsSync(LINK)) {
	throw new Error(`${LINK} exists and is not a symlink — remove it first.`);
} else {
	mkdirSync(PACKAGES_DIR, { recursive: true });
	symlinkSync(PACKAGE_ROOT, LINK, "dir");
	console.log(`Linked ${LINK} → ${PACKAGE_ROOT}\nRestart Max to load the package.`);
}
