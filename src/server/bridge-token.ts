/**
 * The secret that shows the bridge a command comes from this user's MCP
 * server: the file `.bridge-token` next to .bridge.json. The server makes it,
 * because Max's [v8] has no secure random numbers; the bridge only reads it.
 */

import { randomBytes } from "node:crypto";
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

const TOKEN = /^[0-9a-f]{64}$/;
const READS = 20;
const READ_PAUSE_MS = 10;

/** The token in the file `path`, which is made when there is none. */
export async function bridgeToken(path: string): Promise<string> {
	const made = randomBytes(32).toString("hex");
	try {
		writeFileSync(path, made, { flag: "wx", mode: 0o600 });
		return made;
	} catch (e) {
		if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
	}
	if (statSync(path).mode & 0o177) chmodSync(path, 0o600);
	// Another server may have made the file and not filled it yet.
	for (let read = 0; read < READS; read++) {
		const found = readFileSync(path, "utf-8");
		if (TOKEN.test(found)) return found;
		await setTimeout(READ_PAUSE_MS);
	}
	throw new Error(`${path} holds no token. Delete it: the next command makes a new one.`);
}
