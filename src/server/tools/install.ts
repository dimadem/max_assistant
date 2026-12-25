/**
 * install_bridge: puts the Max package that came with this server into the
 * user's Packages folder, so that both halves are of one version.
 *
 * A running Max acts on what changes there: [v8] reloads the bridge script at
 * once. So the copy is made outside Packages, on the same volume, and only
 * renamed into place, the bridge script last.
 */

import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	renameSync,
	rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { copyFiles, packageFiles } from "../package-files.ts";
import { isFile } from "../project-files.ts";
import { DESTROY, fail, json } from "./tool.ts";

/** Where install_bridge copies from and to. */
export interface InstallPlaces {
	/** The package this server is part of */
	bundled: string;
	/** The user's "Max 9" folder */
	maxUser: string;
}

const NAME = "max_assistant";
const MANIFEST = "package-info.json";
/** Replaced after all others, in this order: once Max has the new bridge, everything else is there. */
const LAST = [MANIFEST, join("javascript", "max_assistant.bridge.js")];

/** What the user has to do in Max after each result. */
const NEXT = {
	installed:
		"Ask the user to restart Max (it finds new packages at launch), then to open Extras > Max Assistant Bridge.",
	updated: "Ask the user to close Extras > Max Assistant Bridge in Max and open it again.",
	current:
		"Nothing had to be copied. If the bridge does not answer, ask the user to close Extras > Max Assistant Bridge in Max and open it again; if the Extras menu has no such entry, to restart Max first.",
};

/** The version of the Max Assistant package in `folder`; `null` when there is none. */
function packageVersion(folder: string): string | null {
	const path = join(folder, MANIFEST);
	if (!isFile(path)) return null;
	const text = readFileSync(path, "utf-8");
	let info: unknown;
	try {
		info = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof info !== "object" || info === null || !("name" in info) || info.name !== NAME) return null;
	if (!("version" in info) || typeof info.version !== "string") return null;
	return /^\d+\.\d+\.\d+$/.test(info.version) ? info.version : null;
}

function isNewer(version: string, than: string): boolean {
	const other = than.split(".").map(Number);
	const differences = version.split(".").map((part, i) => Number(part) - (other[i] ?? 0));
	return (differences.find((difference) => difference !== 0) ?? 0) > 0;
}

/** The files of the package in `root`; `null` when it is not all there. */
function bundledFiles(root: string): string[] | null {
	try {
		return packageFiles(root);
	} catch {
		return null;
	}
}

const isSame = (a: string, b: string): boolean => isFile(b) && readFileSync(a).equals(readFileSync(b));

/** Renames the files of `fresh` over those of `installed`; when one fails, puts back the others from `old`. */
function replaceFiles(files: string[], fresh: string, old: string, installed: string): void {
	const replaced: string[] = [];
	try {
		for (const file of files) {
			mkdirSync(dirname(join(installed, file)), { recursive: true });
			renameSync(join(fresh, file), join(installed, file));
			replaced.push(file);
		}
	} catch (e) {
		const stuck = replaced.reverse().filter((file) => {
			try {
				if (isFile(join(old, file))) renameSync(join(old, file), join(installed, file));
				else rmSync(join(installed, file));
				return false;
			} catch {
				return true;
			}
		});
		if (stuck.length === 0) throw new Error(`The package that was there is as before. ${e}`);
		throw new Error(`The package there is now a mix of two versions: call install_bridge again. ${e}`);
	}
}

/** Prepares `files` beside Packages, then moves them to `target`: as a whole folder, or over the package that is there. */
function putInPlace(files: string[], bundled: string, target: string): void {
	const packages = dirname(target);
	mkdirSync(packages, { recursive: true });
	// Packages may be a link to another volume, and a rename does not cross volumes.
	const stage = mkdtempSync(join(dirname(realpathSync(packages)), `.${NAME}-`));
	try {
		const fresh = join(stage, "new");
		copyFiles(files, bundled, fresh);
		if (existsSync(target)) {
			const old = join(stage, "old");
			const before = files.filter((file) => isFile(join(target, file)));
			copyFiles(before, target, old);
			replaceFiles(files, fresh, old, target);
		} else renameSync(fresh, target);
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}

function install({ bundled, maxUser }: InstallPlaces): CallToolResult {
	const refuse = (why: string) => fail(`Nothing was installed: ${why}`, null);
	const path = join(maxUser, "Packages", NAME);
	const version = packageVersion(bundled);
	const files = bundledFiles(bundled);
	if (version === null || files === null)
		return refuse(
			`the Max package that belongs to this server is not complete in ${bundled}. Install the server anew, or the package by hand.`,
		);
	if (!existsSync(maxUser))
		return refuse(
			`there is no folder ${maxUser}. Max 9 makes it at its first start: ask the user to start Max once, then call install_bridge again.`,
		);
	const there = lstatSync(path, { throwIfNoEntry: false }) ?? null;
	if (there?.isSymbolicLink())
		return refuse(`${path} is a link to ${readlinkSync(path)}, a developer's copy. It has to be updated there.`);
	const from = there === null ? null : packageVersion(path);
	if (there !== null && from === null)
		return refuse(
			`${path} exists, but its ${MANIFEST} is missing or not that of Max Assistant. Ask the user what it is, and to move it out of Packages.`,
		);
	if (from !== null && isNewer(from, version))
		return refuse(
			`the package in ${path} (version ${from}) is newer than this MCP server (version ${version}). Update the MCP server and restart it (restart the session of the MCP client).`,
		);
	// None when the server runs from there. Files that stay are not touched: Max would load them again.
	const changed = files
		.filter((file) => !isSame(join(bundled, file), join(path, file)))
		.sort((a, b) => LAST.indexOf(a) - LAST.indexOf(b));
	if (changed.length === 0) return json({ result: "current", from, version, path, next: NEXT.current });
	if (existsSync(join(path, ".git")))
		return refuse(`${path} is a git repository, a developer's copy. It has to be updated with git.`);
	putInPlace(changed, bundled, path);
	const result = from === null ? "installed" : "updated";
	return json({ result, from, version, path, next: NEXT[result] });
}

export function installBridge(places: InstallPlaces): CallToolResult {
	try {
		return install(places);
	} catch (e) {
		return fail(`The Max package was not installed. ${e instanceof Error ? e.message : e}`, null);
	}
}

export function registerInstallTool(server: McpServer, places: InstallPlaces): void {
	server.registerTool(
		"install_bridge",
		{
			title: "Install bridge",
			description:
				"Install or update the bridge in Max: copies the Max Assistant package that came with this server into the user's Packages folder (Documents/Max 9/Packages/max_assistant). Works without a running bridge. Call it when the bridge is not installed (the Extras menu of Max has no Max Assistant Bridge) or a tool says that it is older than this server. It writes into the user's Max folder: say so and get their agreement first. A running Max reloads an updated bridge at once: have the user save their patches before. Replaces only the files of the package. Returns `result` (installed, updated, current), `from` (the version that was there, or null), `version`, `path` and `next`: what the user has to do in Max. Never start or quit Max yourself.",
			inputSchema: z.strictObject({}),
			annotations: DESTROY,
		},
		async () => installBridge(places),
	);
}
