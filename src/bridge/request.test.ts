import { expect, test } from "bun:test";
import { parseCommand, refusal } from "./request.ts";

test("only POST /command is served", () => {
	expect(refusal("GET", "/command", "t", "t")).toEqual({ status: 404, error: "not found" });
	expect(refusal("POST", "/", "t", "t")).toEqual({ status: 404, error: "not found" });
	expect(refusal("POST", "/command?x=1", "t", "t")).toEqual({ status: 404, error: "not found" });
});

test("the token must be the one in .bridge-token", () => {
	expect(refusal("POST", "/command", "other", "t")).toEqual({ status: 403, error: "bad token" });
	expect(refusal("POST", "/command", undefined, "t")).toEqual({ status: 403, error: "bad token" });
	expect(refusal("POST", "/command", ["t"], "t")).toEqual({ status: 403, error: "bad token" });
	expect(refusal("POST", "/command", "t", "t")).toBeNull();
});

test("without a token of its own the bridge lets nobody in", () => {
	for (const none of [null, ""]) {
		expect(refusal("POST", "/command", none, none)?.status).toBe(403);
		expect(refusal("POST", "/command", undefined, none)?.status).toBe(403);
	}
});

test("a wrong path is reported before a wrong token", () => {
	expect(refusal("POST", "/other", "other", "t")?.status).toBe(404);
});

test("a command is its type and the rest as params", () => {
	expect(parseCommand('{"type":"delete_object","id":"osc"}')).toEqual({
		ok: true,
		type: "delete_object",
		params: { id: "osc" },
	});
	expect(parseCommand('{"type":"get_context"}')).toEqual({
		ok: true,
		type: "get_context",
		params: {},
	});
});

test("a command the bridge does not know still parses: execute answers it", () => {
	expect(parseCommand('{"type":"nope"}')).toMatchObject({ ok: true, type: "nope" });
});

test("text that is not JSON is refused", () => {
	expect(parseCommand("{not json")).toEqual({ ok: false, error: "invalid JSON" });
	expect(parseCommand("")).toEqual({ ok: false, error: "invalid JSON" });
});

test("JSON without a type string is refused", () => {
	for (const text of ['{"x":1}', '{"type":7}', "null", "[]", '"get_context"', "5"]) {
		expect(parseCommand(text)).toEqual({ ok: false, error: "missing type" });
	}
});
