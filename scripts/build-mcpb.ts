/**
 * Assemble the Claude Desktop extension (MCP Bundle) from the built MCP server.
 *
 * Bundle layout (manifest_version 0.3, server type "node" —
 * https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md):
 *
 *   dist/mcpb/manifest.json     copy of ./manifest.json
 *   dist/mcpb/package.json      { "type": "module" } — the artifact is ESM
 *   dist/mcpb/server/index.js   the built server (dependencies inlined by `bun build`)
 *   dist/mcpb/LICENSE, THIRD_PARTY_LICENSES.txt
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

import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DIST, ROOT, readRelease, readServer, run, thirdPartyLicenses } from "./release.ts";

const MCPB_CLI = "@anthropic-ai/mcpb@2.1.2";

const { name, version, entryPoint } = readRelease();
const artifact = resolve(ROOT, process.argv[2] ?? "code/mcp-server.js");
const licenses = thirdPartyLicenses(readServer(artifact));

const stage = join(DIST, "mcpb");
rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, "server"), { recursive: true });
for (const file of ["manifest.json", "LICENSE"]) cpSync(join(ROOT, file), join(stage, file));
cpSync(artifact, join(stage, entryPoint));
writeFileSync(join(stage, "THIRD_PARTY_LICENSES.txt"), licenses);
writeFileSync(
	join(stage, "package.json"),
	`${JSON.stringify({ name, version, private: true, type: "module" }, null, "\t")}\n`,
);

const output = join(DIST, `${name}-${version}.mcpb`);
rmSync(output, { force: true });
run(["bunx", MCPB_CLI, "pack", stage, output], ROOT);
console.log(`Built ${output}`);
