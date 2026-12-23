/**
 * What the two archives of a release have in common — the Max package
 * (build-package.ts) and the Claude Desktop extension (build-mcpb.ts): one
 * version, a server that runs under Node, the licenses of what is inlined in it.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "..");
export const DIST = join(ROOT, "dist");

interface Release {
	name: string;
	version: string;
	/** Where manifest.json expects the server in the extension */
	entryPoint: string;
}

function fail(message: string): never {
	console.error(`build: ${message}`);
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

/** Refuses when the Max package, the extension and the Claude Code plugin are not of one version. */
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
	const server = manifest["server"];
	if (!isRecord(server)) fail(`manifest.json: "server" is missing`);
	return {
		name: stringField(info, "name", "package-info.json"),
		version,
		entryPoint: stringField(server, "entry_point", "manifest.json server"),
	};
}

/** The text of the built server; refuses one that imports a `bun:` module. */
export function readServer(path: string): string {
	const source = readFileSync(path, "utf-8");
	const bunImport = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)["']bun(?::[\w-]+)?["']/.exec(source);
	if (bunImport)
		fail(`${path} imports a Bun-only module (${bunImport[0]}): it cannot run under Node. Build with --target node.`);
	return source;
}

const captured = (text: string, pattern: RegExp): string[] =>
	[...text.matchAll(pattern)].flatMap(([, group]) => (group ? [group] : []));

/**
 * The license texts of the libraries inlined in the server. Bun names their
 * files in comments; a library may have others inlined in turn (the MCP SDK
 * has ajv), which its own bundler names in `#region` comments. The texts of
 * those are not in the library, so package.json has them as devDependencies.
 */
export function thirdPartyLicenses(server: string): string {
	const files = captured(server, /^\s*\/\/ (node_modules\/\S+)$/gm);
	const vendored = files.flatMap((file) => captured(readFileSync(join(ROOT, file), "utf-8"), /^\/\/#region (\S+)$/gm));
	const names = new Set(captured([...files, ...vendored].join("\n"), /^.*node_modules\/((?:@[^/]+\/)?[^/]+)\//gm));
	if (names.size === 0) fail("the server names no library: were its comments removed?");
	const texts = [...names].sort().map((name) => {
		const folder = join(ROOT, "node_modules", name);
		const file = existsSync(folder) ? readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry)) : null;
		if (!file) fail(`no license text of ${name}, which is inlined in the server: add it to devDependencies`);
		return `${name}\n\n${readFileSync(join(folder, file), "utf-8").trim()}\n`;
	});
	return ["Libraries contained in the MCP server, and their licenses.\n", ...texts].join(`\n${"=".repeat(80)}\n\n`);
}

export function run(command: string[], cwd: string): void {
	const { exitCode } = Bun.spawnSync(command, { cwd, stdout: "inherit", stderr: "inherit" });
	if (exitCode !== 0) fail(`\`${command.join(" ")}\` exited with ${exitCode}`);
}
