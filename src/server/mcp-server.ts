/**
 * MCP server for building Max/MSP patches (SDK v2, serves 2025-11-25 and
 * 2026-07-28 clients via serveStdio).
 *
 * Tools talk to the running Max assistant through the local HTTP bridge
 * (.bridge.json). Docs tools read Max.app's reference pages and User Guide.
 * Resources: max://patch/current, max://object/{name}. Prompts: build_patch,
 * explain_patch, debug_patch.
 */

import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import packageInfo from "../../package-info.json" with { type: "json" };
import { INSTRUCTIONS } from "./instructions.ts";
import { registerPrompts } from "./prompts.ts";
import { registerResources } from "./resources.ts";
import { registerAudioTools } from "./tools/audio.ts";
import { registerConsoleTools } from "./tools/console.ts";
import { registerDocsTools } from "./tools/docs.ts";
import { registerEditingTools } from "./tools/editing.ts";
import { registerFileTools } from "./tools/files.ts";
import { registerNavigationTools } from "./tools/navigation.ts";
import { registerReadingTools } from "./tools/reading.ts";

function createServer(): McpServer {
	const server = new McpServer(
		{ name: "max-msp", title: "Max Assistant", version: packageInfo.version },
		{ instructions: INSTRUCTIONS },
	);
	// Registration order is the order clients list the tools in.
	registerReadingTools(server);
	registerConsoleTools(server);
	registerAudioTools(server);
	registerNavigationTools(server);
	registerFileTools(server);
	registerDocsTools(server);
	registerEditingTools(server);
	registerResources(server);
	registerPrompts(server);
	return server;
}

serveStdio(createServer);
