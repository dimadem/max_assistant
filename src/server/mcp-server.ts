/**
 * MCP server for building Max/MSP patches: the program a client starts (SDK v2,
 * serves 2025-11-25 and 2026-07-28 clients over stdio).
 *
 * Tools talk to the running Max assistant through the local HTTP bridge
 * (.bridge.json). Docs tools read Max.app's reference pages and User Guide.
 */

import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createBridge } from "./bridge-client.ts";
import { createServer } from "./create-server.ts";
import { maxFolders } from "./max-paths.ts";
import { packageRoot } from "./package-root.ts";

/** The bridge answers in the turn it reads a command: a late answer means that Max is stuck. */
const ANSWER_MS = 10_000;

// Built: <root>/code/mcp-server.js. Run from source: <root>/src/server/mcp-server.ts.
const root = packageRoot(dirname(fileURLToPath(import.meta.url)));
const bridge = createBridge(process.env["MAX_BRIDGE_INFO"] ?? join(root, ".bridge.json"), ANSWER_MS);

const places = { bundled: root, maxUser: maxFolders(process.platform, homedir()).user };

serveStdio(() => createServer(bridge, places));
