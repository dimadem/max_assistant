import { expect, test } from "bun:test";
import { lineParser, parseEvent, type StreamEvent, shortToolName, statusFor } from "./claude-stream.ts";

test("reassembles events split across chunks and skips blank lines", () => {
	const events: StreamEvent[] = [];
	const bad: string[] = [];
	const feed = lineParser(
		(e) => events.push(e),
		(l) => bad.push(l),
	);
	feed('{"type":"system","sub');
	feed('type":"init"}\n\n{"type":"res');
	expect(events).toEqual([{ type: "other" }]);
	feed('ult","subtype":"success","is_error":false,"result":"done","session_id":"s"}\nnot json\n');
	expect(events[1]).toEqual({ type: "result", isError: false, result: "done", sessionId: "s" });
	expect(bad).toEqual(["not json"]);
});

test("missing fields become null, unknown shapes become 'other'", () => {
	expect(parseEvent({ type: "result", is_error: true })).toEqual({
		type: "result",
		isError: true,
		result: null,
		sessionId: null,
	});
	expect(parseEvent({ type: "assistant" })).toEqual({ type: "assistant", content: [] });
	expect(parseEvent("nope")).toEqual({ type: "other" });
});

test("tool names and status lines", () => {
	expect(shortToolName("mcp__max-msp__create_object")).toBe("create_object");
	expect(shortToolName("Read")).toBe("Read");
	const assistant = (content: unknown[]) => parseEvent({ type: "assistant", message: { content } });
	const text = { type: "text", text: "hi" };
	expect(statusFor(assistant([text, { type: "tool_use", id: "1", name: "mcp__x__connect", input: {} }]))).toBe(
		"claude · connect",
	);
	expect(statusFor(assistant([text]))).toBe("claude · writing…");
	expect(statusFor(parseEvent({ type: "system", subtype: "init" }))).toBeNull();
});
