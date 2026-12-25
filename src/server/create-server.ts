/**
 * The MCP server: the tools, resources and prompts, over one bridge.
 */

import { McpServer } from "@modelcontextprotocol/server";
import packageInfo from "../../package-info.json" with { type: "json" };
import type { Bridge } from "./bridge-client.ts";
import { INSTRUCTIONS } from "./instructions.ts";
import { registerPrompts } from "./prompts.ts";
import { registerResources } from "./resources.ts";
import { registerAudioTools } from "./tools/audio.ts";
import { registerConsoleTools } from "./tools/console.ts";
import { registerDocsTools } from "./tools/docs.ts";
import { registerEditingTools } from "./tools/editing.ts";
import { registerFileTools } from "./tools/files.ts";
import { type InstallPlaces, registerInstallTool } from "./tools/install.ts";
import { registerNavigationTools } from "./tools/navigation.ts";
import { registerReadingTools } from "./tools/reading.ts";

export function createServer(bridge: Bridge, places: InstallPlaces): McpServer {
	const server = new McpServer(
		{ name: "max-msp", title: "Max Assistant", version: packageInfo.version },
		{ instructions: INSTRUCTIONS },
	);
	// Registration order is the order clients list the tools in.
	registerReadingTools(server, bridge);
	registerConsoleTools(server, bridge);
	registerAudioTools(server, bridge);
	registerNavigationTools(server, bridge);
	registerFileTools(server, bridge);
	registerDocsTools(server);
	registerEditingTools(server, bridge);
	registerInstallTool(server, places);
	registerResources(server, bridge);
	registerPrompts(server);
	return server;
}
