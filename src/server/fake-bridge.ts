/**
 * Test-only: a bridge without Max. Its answers are typed by the contract, so
 * that a change of the contract fails to compile in the tests, too.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { refusal } from "../bridge/request.ts";
import {
	BRIDGE_VERSION,
	type BridgeCommand,
	type BridgeCommands,
	type BridgeInfo,
	type BridgeReply,
} from "../shared/bridge-contract.ts";
import type { Bridge } from "./bridge-client.ts";

/** What to answer to the commands a test expects; a promise that never settles is a Max that hangs. */
type Answers = {
	[K in BridgeCommand]?: (params: BridgeCommands[K]["params"]) => BridgeReply<K> | Promise<BridgeReply<K>>;
};

/** A bridge in the process of the test. `seen`: the commands it got; `types`: their names. */
export function fakeBridge(answers: Answers) {
	const seen: { type: BridgeCommand; params: BridgeCommands[BridgeCommand]["params"] }[] = [];
	const bridge: Bridge = {
		async call(type, params) {
			seen.push({ type, params });
			const answer = answers[type];
			return answer ? answer(params) : { ok: false, error: `unexpected command: ${type}` };
		},
	};
	return { ...bridge, seen, types: () => seen.map(({ type }) => type) };
}

/**
 * `bridge` behind the endpoint the real one serves (src/bridge/http.ts) — POST
 * 127.0.0.1:<port>/command, header x-bridge-token, body { type, ...params } —
 * on any free port. Like the real one it writes the file `infoPath`
 * (.bridge.json) and takes the token from .bridge-token next to it.
 */
export function serveBridge(infoPath: string, bridge: Bridge): { info: BridgeInfo; stop: () => void } {
	const tokenPath = join(dirname(infoPath), ".bridge-token");
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			const token = existsSync(tokenPath) ? readFileSync(tokenPath, "utf-8") : null;
			const refused = refusal(req.method, new URL(req.url).pathname, req.headers.get("x-bridge-token"), token);
			if (refused) return Response.json({ ok: false, error: refused.error }, { status: refused.status });
			const { type, ...params } = JSON.parse(await req.text());
			return Response.json(await bridge.call(type, params));
		},
	});
	const { port } = server; // undefined only for a unix socket
	if (port === undefined) throw new Error("the fake bridge got no port");
	const info = { port, version: BRIDGE_VERSION };
	writeFileSync(infoPath, JSON.stringify(info));
	return { info, stop: () => server.stop(true) };
}
