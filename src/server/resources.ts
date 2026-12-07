/**
 * MCP resources: the live patch, and the reference page of any Max object.
 */

import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { BRIDGE_INFO, callBridge } from "./bridge-client.ts";
import { getIndex, reference } from "./max-docs.ts";
import { describePatch, FULL } from "./patch-view.ts";

export function registerResources(server: McpServer): void {
	server.registerResource(
		"current-patch",
		"max://patch/current",
		{
			title: "Current Max patch",
			description: "Live snapshot of the patch the assistant edits",
			mimeType: "application/json",
		},
		async (uri) => {
			const live = await callBridge(BRIDGE_INFO, "get_context", {});
			const text = JSON.stringify(live.ok ? describePatch(live.context, FULL) : { error: live.error });
			return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
		},
	);

	server.registerResource(
		"object-reference",
		new ResourceTemplate("max://object/{name}", {
			list: undefined,
			complete: {
				name: (value) =>
					getIndex()
						.map((e) => e.name)
						.filter((n) => n.startsWith(value))
						.slice(0, 50),
			},
		}),
		{
			title: "Max object reference",
			description: "Compact reference page of a Max object",
			mimeType: "application/json",
		},
		async (uri, { name }) => {
			const summary = reference(String(name));
			return {
				contents: [
					{
						uri: uri.href,
						mimeType: "application/json",
						text: JSON.stringify(summary ?? { error: `no reference page for ${name}` }),
					},
				],
			};
		},
	);
}
