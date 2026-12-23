/**
 * What every tool group uses: the annotation hints a tool declares and the
 * results it answers with. Errors are results with `isError: true`.
 */

import type { CallToolResult } from "@modelcontextprotocol/server";

export const READ = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;
export const WRITE = {
	readOnlyHint: false,
	destructiveHint: false,
	idempotentHint: false,
	openWorldHint: false,
} as const;
export const DESTROY = {
	readOnlyHint: false,
	destructiveHint: true,
	idempotentHint: true,
	openWorldHint: false,
} as const;

/** Unlike a deletion, a restart does its harm again each time: it cuts off sound and processes. */
export const RESTART = { ...DESTROY, idempotentHint: false } as const;

export const json = (data: unknown): CallToolResult => ({
	content: [{ type: "text", text: JSON.stringify(data) }],
});

// `data` (or null) rides along with the error so the model sees what did succeed.
export const fail = (message: string, data: Record<string, unknown> | null): CallToolResult => ({
	content: [{ type: "text", text: data ? JSON.stringify({ error: message, ...data }) : message }],
	isError: true,
});
