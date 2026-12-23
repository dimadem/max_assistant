/**
 * What the two archives of a release have in common — the Max package
 * (build-package.ts) and the Claude Desktop extension (build-mcpb.ts): one version.
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BRIDGE_VERSION } from "../src/shared/bridge-contract.ts";

export const ROOT = resolve(import.meta.dir, "..");
export const DIST = join(ROOT, "dist");
export const SERVER = join(ROOT, "code", "mcp-server.js");

interface Release {
	name: string;
	version: string;
	/** Where manifest.json expects the server in the extension */
	entryPoint: string;
}

export function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(file: string): Record<string, unknown> {
	const data: unknown = JSON.parse(readFileSync(join(ROOT, file), "utf-8"));
	if (!isRecord(data)) fail(`${file} is not a JSON object`);
	return data;
}

function stringField(record: Record<string, unknown>, key: string, where: string): string {
	const value = record[key];
	if (typeof value !== "string" || value === "") fail(`${where}: "${key}" must be a non-empty string`);
	return value;
}

/** What git answers; `null` when it fails. */
function git(...args: string[]): string | null {
	const { exitCode, stdout } = Bun.spawnSync(["git", ...args], { cwd: ROOT, stderr: "ignore" });
	return exitCode === 0 ? stdout.toString().trim() : null;
}

/**
 * The server refuses a bridge of another version, and Claude Code updates a
 * plugin only when its version changes: a new BRIDGE_VERSION under the version
 * of the last release would leave people with two halves that do not match.
 */
function checkBridgeVersion(version: string): void {
	const tag = git("describe", "--tags", "--abbrev=0", "--match", "v*");
	if (tag !== `v${version}`) return;
	const contract = git("show", `${tag}:src/shared/bridge-contract.ts`) ?? "";
	const released = /BRIDGE_VERSION = (\d+)/.exec(contract)?.[1] ?? "unknown";
	if (released !== String(BRIDGE_VERSION))
		fail(
			`BRIDGE_VERSION is ${BRIDGE_VERSION}, in the release ${tag} it was ${released}: raise the version ${version}.`,
		);
}

/** Refuses when the Max package, the extension and the Claude Code plugin are not of one version, or not of a new one after a change of BRIDGE_VERSION. */
export function readRelease(): Release {
	const info = readJson("package-info.json");
	const manifest = readJson("manifest.json");
	const version = stringField(info, "version", "package-info.json");
	for (const [file, record] of [
		["manifest.json", manifest],
		[".claude-plugin/plugin.json", readJson(".claude-plugin/plugin.json")],
	] as const) {
		const other = stringField(record, "version", file);
		if (other !== version) fail(`${file} version ${other} differs from package-info.json version ${version}`);
	}
	checkBridgeVersion(version);
	const server = manifest["server"];
	if (!isRecord(server)) fail(`manifest.json: "server" is missing`);
	return {
		name: stringField(info, "name", "package-info.json"),
		version,
		entryPoint: stringField(server, "entry_point", "manifest.json server"),
	};
}
