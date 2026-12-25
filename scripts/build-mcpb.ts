/**
 * Assemble the Claude Desktop extension (MCP Bundle) from the built MCP server.
 *
 * Bundle layout (manifest_version 0.3, server type "node" —
 * https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md):
 *
 *   dist/mcpb/manifest.json     copy of ./manifest.json
 *   dist/mcpb/package.json      { "type": "module" } — the server is ESM
 *   dist/mcpb/server/index.js   starts code/mcp-server.js
 *   dist/mcpb/…                 the Max package, for install_bridge; its code/mcp-server.js is
 *                               the built server (dependencies inlined by `bun build`)
 *
 * and packs it with the official packer, which also validates the manifest.
 * Output: dist/max_assistant-<version>.mcpb.
 *
 * Run: `bun run build:mcpb`.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { packExtension } from "@anthropic-ai/mcpb";
import { copyFiles, packageFiles } from "../src/server/package-files.ts";
import { DIST, fail, ROOT, readRelease, SERVER } from "./release.ts";

const { name, version, entryPoint } = readRelease();

const stage = join(DIST, "mcpb");
rmSync(stage, { recursive: true, force: true });
copyFiles([...packageFiles(ROOT), "manifest.json"], ROOT, stage);
const entry = join(stage, entryPoint);
const server = relative(dirname(entry), join(stage, relative(ROOT, SERVER))).replaceAll("\\", "/");
mkdirSync(dirname(entry), { recursive: true });
writeFileSync(entry, `import "${server}";\n`);
writeFileSync(
	join(stage, "package.json"),
	`${JSON.stringify({ name, version, private: true, type: "module" }, null, "\t")}\n`,
);

const output = join(DIST, `${name}-${version}.mcpb`);
rmSync(output, { force: true });
if (!(await packExtension({ extensionPath: stage, outputPath: output }))) fail(`${output} was not packed`);
