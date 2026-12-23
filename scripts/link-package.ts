/**
 * Install this repository as a Max Package by symlinking it into the user's
 * Packages folder: Max then finds the patchers and the [v8] bridge on its
 * search path, and lists the Bridge patcher in the Extras menu.
 *
 * Run: `bun run link:max`, then restart Max (packages are loaded at launch).
 */

import { existsSync, lstatSync, mkdirSync, readlinkSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { maxFolders } from "../src/server/max-paths.ts";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
const PACKAGES_DIR = join(maxFolders(process.platform, homedir()).user, "Packages");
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
	// Windows wants administrator rights for a symlink, not for a junction; macOS ignores the type.
	symlinkSync(PACKAGE_ROOT, LINK, "junction");
	console.log(`Linked ${LINK} → ${PACKAGE_ROOT}\nRestart Max to load the package.`);
}
