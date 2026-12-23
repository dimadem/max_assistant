/**
 * Assemble the Claude Desktop extension (MCP Bundle) from the built MCP server.
 *
 * Bundle layout (manifest_version 0.3, server type "node" —
 * https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md):
 *
 *   dist/mcpb/manifest.json     copy of ./manifest.json
 *   dist/mcpb/package.json      { "type": "module" } — the server is ESM
 *   dist/mcpb/server/index.js   the built server (dependencies inlined by `bun build`)
 *   dist/mcpb/LICENSE, THIRD_PARTY_LICENSES.txt
 *
 * and packs it with the official packer, which also validates the manifest.
 * Output: dist/max_assistant-<version>.mcpb.
 *
 * Run: `bun run build:mcpb`.
 */

import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { packExtension } from "@anthropic-ai/mcpb";
import { DIST, fail, ROOT, readRelease, SERVER } from "./release.ts";

const { name, version, entryPoint } = readRelease();

const stage = join(DIST, "mcpb");
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const file of ["manifest.json", "LICENSE", "THIRD_PARTY_LICENSES.txt"])
	cpSync(join(ROOT, file), join(stage, file));
cpSync(SERVER, join(stage, entryPoint));
writeFileSync(
	join(stage, "package.json"),
	`${JSON.stringify({ name, version, private: true, type: "module" }, null, "\t")}\n`,
);

const output = join(DIST, `${name}-${version}.mcpb`);
rmSync(output, { force: true });
if (!(await packExtension({ extensionPath: stage, outputPath: output }))) fail(`${output} was not packed`);
