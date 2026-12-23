/**
 * Test-only: a fake [max_assistant.bridge http]. It serves the endpoint the
 * real bridge serves (src/bridge/http.ts) — POST 127.0.0.1:<port>/command,
 * header x-bridge-token, body { type, ...params } — on any free port, and
 * answers every command with `answer(body)`; a promise that never settles is a
 * Max that hangs. Like the real one it writes the file `infoPath`
 * (.bridge.json) and takes the token from .bridge-token next to it.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { refusal } from "../bridge/request.ts";
import { BRIDGE_VERSION, type BridgeInfo } from "../shared/bridge-contract.ts";

export function serveFakeBridge(
	infoPath: string,
	answer: (body: string) => object | Promise<object>,
): { info: BridgeInfo; stop: () => void } {
	const tokenPath = join(dirname(infoPath), ".bridge-token");
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			const token = existsSync(tokenPath) ? readFileSync(tokenPath, "utf-8") : null;
			const refused = refusal(req.method, new URL(req.url).pathname, req.headers.get("x-bridge-token"), token);
			if (refused) return Response.json({ ok: false, error: refused.error }, { status: refused.status });
			return Response.json(await answer(await req.text()));
		},
	});
	const { port } = server; // undefined only for a unix socket
	if (port === undefined) throw new Error("the fake bridge got no port");
	const info = { port, version: BRIDGE_VERSION };
	writeFileSync(infoPath, JSON.stringify(info));
	return { info, stop: () => server.stop(true) };
}
