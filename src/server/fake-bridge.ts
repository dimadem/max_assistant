/**
 * Test-only: a fake [max_assistant.bridge http]. It serves the endpoint the
 * real bridge serves (src/bridge/http.ts) — POST 127.0.0.1:<port>/command,
 * header x-bridge-token, body { type, ...params } — on any free port, and
 * answers every command with `answer(body)`; a promise that never settles is a
 * Max that hangs. `info` is what the real bridge writes to .bridge.json.
 */

import type { BridgeInfo } from "../shared/bridge-contract.ts";

export function serveFakeBridge(answer: (body: string) => object | Promise<object>): {
	info: BridgeInfo;
	stop: () => void;
} {
	const token = crypto.randomUUID();
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			if (req.method !== "POST" || new URL(req.url).pathname !== "/command")
				return Response.json({ ok: false, error: "not found" }, { status: 404 });
			if (req.headers.get("x-bridge-token") !== token)
				return Response.json({ ok: false, error: "bad token" }, { status: 403 });
			return Response.json(await answer(await req.text()));
		},
	});
	const { port } = server; // undefined only for a unix socket
	if (port === undefined) throw new Error("the fake bridge got no port");
	return { info: { port, token }, stop: () => server.stop(true) };
}
