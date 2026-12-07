/**
 * `claude --output-format stream-json` parsing: newline-delimited JSON
 * events, possibly split across stdout chunks.
 *
 * The CLI's JSON is foreign input, so `parseEvent` is the boundary: it keeps
 * only what the chat uses and turns every missing field into `null`.
 */

type ContentBlock = { type: "text" } | { type: "tool_use"; name: string } | { type: "other" };

export type StreamEvent =
	| { type: "assistant"; content: ContentBlock[] }
	| { type: "result"; isError: boolean; result: string | null; sessionId: string | null }
	| { type: "other" };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const stringOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

function parseBlock(raw: unknown): ContentBlock {
	if (!isRecord(raw)) return { type: "other" };
	if (raw["type"] === "text") return { type: "text" };
	if (raw["type"] === "tool_use") return { type: "tool_use", name: stringOrNull(raw["name"]) ?? "tool" };
	return { type: "other" };
}

export function parseEvent(raw: unknown): StreamEvent {
	if (!isRecord(raw)) return { type: "other" };
	if (raw["type"] === "assistant") {
		const message = raw["message"];
		const content = isRecord(message) && Array.isArray(message["content"]) ? message["content"] : [];
		return { type: "assistant", content: content.map(parseBlock) };
	}
	if (raw["type"] === "result") {
		return {
			type: "result",
			isError: raw["is_error"] === true,
			result: stringOrNull(raw["result"]),
			sessionId: stringOrNull(raw["session_id"]),
		};
	}
	return { type: "other" };
}

/** Feed stdout chunks; calls `onEvent` per complete line, `onBadLine` for unparsable ones. */
export function lineParser(onEvent: (ev: StreamEvent) => void, onBadLine: (line: string, err: unknown) => void) {
	let buffer = "";
	return (chunk: string) => {
		buffer += chunk;
		const lines = buffer.split("\n");
		buffer = lines.pop() ?? "";
		for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
			try {
				onEvent(parseEvent(JSON.parse(line)));
			} catch (e) {
				onBadLine(line, e);
			}
		}
	};
}

/** MCP tools arrive as "mcp__max-msp__create_object" — keep the trailing name. */
export function shortToolName(name: string): string {
	return name.split("__").pop() || name;
}

/** Status line for an assistant event, or null when it has nothing to show. */
export function statusFor(ev: StreamEvent): string | null {
	if (ev.type !== "assistant") return null;
	for (const block of ev.content) if (block.type === "tool_use") return `claude · ${shortToolName(block.name)}`;
	return ev.content.some((block) => block.type === "text") ? "claude · writing…" : null;
}
