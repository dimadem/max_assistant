/**
 * MCP resources: the live patch, and the reference page of any Max object.
 */

import {
	type McpServer,
	type ReadResourceResult,
	ResourceNotFoundError,
	ResourceTemplate,
} from "@modelcontextprotocol/server";
import { BRIDGE_INFO, callBridge } from "./bridge-client.ts";
import { findPage, type MaxDocs, maxDocs, summaryOf } from "./max-docs.ts";
import { describePatch, FULL } from "./patch-view.ts";

const contents = (uri: URL, data: object): ReadResourceResult => ({
	contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(data) }],
});

/** `max://object/{name}`; the name of `%~` is `%25~` in the URI. */
export function objectResource(docs: MaxDocs, uri: URL, name: string): ReadResourceResult {
	const page = findPage(docs, decoded(name));
	const summary = page && summaryOf(page);
	if (summary === null) throw new ResourceNotFoundError(uri.href, `No reference page: ${uri.href}`);
	return contents(uri, summary);
}

function decoded(name: string): string {
	try {
		return decodeURIComponent(name);
	} catch {
		return name; // a % that encodes nothing: the name as it is
	}
}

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
			if (!live.ok) throw new Error(live.error);
			return contents(uri, describePatch(live.context, FULL));
		},
	);

	server.registerResource(
		"object-reference",
		new ResourceTemplate("max://object/{name}", {
			list: undefined,
			complete: {
				name: (value) =>
					maxDocs()
						.index.map((e) => e.name)
						.filter((n) => n.startsWith(value))
						.slice(0, 50),
			},
		}),
		{
			title: "Max object reference",
			description: "Compact reference page of a Max object",
			mimeType: "application/json",
		},
		async (uri, { name }) => objectResource(maxDocs(), uri, String(name)),
	);
}
