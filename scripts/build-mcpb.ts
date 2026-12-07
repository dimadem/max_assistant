/**
 * Assemble the Claude Desktop extension (MCP Bundle) from the built MCP server.
 *
 * Bundle layout (manifest_version 0.3, server type "node" —
 * https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md):
 *
 *   dist/mcpb/manifest.json     copy of ./manifest.json
 *   dist/mcpb/package.json      { "type": "module" } — the artifact is ESM
 *   dist/mcpb/server/index.js   the built server (dependencies inlined by `bun build`)
 *
 * and packs it with the official CLI (`mcpb pack <directory> [output]`,
 * https://github.com/modelcontextprotocol/mcpb/blob/main/CLI.md), which also
 * validates the manifest. Output: dist/max_assistant-<version>.mcpb.
 *
 * Run: `bun run scripts/build-mcpb.ts [artifact]` after `bun run build:mcp`.
 * `artifact` defaults to code/mcp-server.js. It must run under Node: Claude
 * Desktop starts a "node" server with Node, so an artifact that still imports
 * a `bun:` module is refused.
 */

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";

const ROOT = resolve(import.meta.dir, "..");
const DIST = join(ROOT, "dist");
const STAGE = join(DIST, "mcpb");

interface BundleManifest {
	name: string;
	version: string;
	entryPoint: string;
}

function fail(message: string): never {
	console.error(`build-mcpb: ${message}`);
	process.exit(1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): Record<string, unknown> {
	const data: unknown = JSON.parse(readFileSync(path, "utf-8"));
	if (!isRecord(data)) fail(`${path} is not a JSON object`);
	return data;
}

function stringField(record: Record<string, unknown>, key: string, where: string): string {
	const value = record[key];
	if (typeof value !== "string" || value === "") fail(`${where}: "${key}" must be a non-empty string`);
	return value;
}

function readManifest(path: string): BundleManifest {
	const manifest = readJson(path);
	const server = manifest["server"];
	if (!isRecord(server)) fail(`${path}: "server" is missing`);
	return {
		name: stringField(manifest, "name", path),
		version: stringField(manifest, "version", path),
		entryPoint: stringField(server, "entry_point", `${path} server`),
	};
}

function run(command: string[]): void {
	const result = Bun.spawnSync(command, { cwd: ROOT, stdout: "inherit", stderr: "inherit" });
	if (result.exitCode !== 0) fail(`\`${command.join(" ")}\` exited with ${result.exitCode}`);
}

const artifact = resolve(ROOT, process.argv[2] ?? "code/mcp-server.js");
const manifestPath = join(ROOT, "manifest.json");
const manifest = readManifest(manifestPath);

// One version for the Max package, the extension and the Claude Code plugin.
const packageVersion = stringField(readJson(join(ROOT, "package-info.json")), "version", "package-info.json");
const pluginVersion = stringField(readJson(join(ROOT, ".claude-plugin", "plugin.json")), "version", "plugin.json");
for (const [file, version] of [
	["manifest.json", manifest.version],
	[".claude-plugin/plugin.json", pluginVersion],
] as const) {
	if (version !== packageVersion) {
		fail(`${file} version ${version} differs from package-info.json version ${packageVersion}`);
	}
}

const source = readFileSync(artifact, "utf-8");
const bunImport = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)["']bun(?::[\w-]+)?["']/.exec(source);
if (bunImport) {
	fail(`${artifact} imports a Bun-only module (${bunImport[0]}): it cannot run under Node. Build with --target node.`);
}

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(join(STAGE, "server"), { recursive: true });
cpSync(manifestPath, join(STAGE, "manifest.json"));
cpSync(artifact, join(STAGE, manifest.entryPoint));
writeFileSync(
	join(STAGE, "package.json"),
	`${JSON.stringify({ name: manifest.name, version: manifest.version, private: true, type: "module" }, null, "\t")}\n`,
);

const output = join(DIST, `${manifest.name}-${manifest.version}.mcpb`);
rmSync(output, { force: true });
run(["bunx", MCPB_CLI, "pack", STAGE, output]);
console.log(`Built ${output}`);
