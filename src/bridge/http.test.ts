/** The HTTP transport: who is let in, and what .bridge.json says while bridges come and go. */

import { beforeEach, describe, expect, test } from "bun:test";
import { BRIDGE_VERSION } from "../shared/bridge-contract.ts";
import {
	bridgeBox,
	FakeBox,
	FakePatcher,
	files,
	PACKAGE,
	ports,
	type RunningBridge,
	startBridge,
	startMax,
	TOKEN,
} from "./fake-max.ts";

const infoPath = `${PACKAGE}/.bridge.json`;
const tokenPath = `${PACKAGE}/.bridge-token`;
const info = () => JSON.parse(files.get(infoPath) ?? "null");
const serving = (port: number) => ({ port, version: BRIDGE_VERSION });
/** A bridge in a patch of its own. */
function start(): RunningBridge {
	const host = bridgeBox();
	new FakePatcher("show", "HD:/show.maxpat", [host]);
	return startBridge(host);
}

beforeEach(() => startMax());

describe("the token", () => {
	/** Status and error of the answer to a command the bridge does not know: 200 when it was let in. */
	async function send(bridge: RunningBridge, token: string): Promise<{ status: number; error: string }> {
		const { status, body } = await bridge.send('{"type":"nope"}', token);
		return { status, error: JSON.parse(body).error };
	}

	test("without a token file, or with an empty one, nobody is let in", async () => {
		const bridge = start();
		const refused = { status: 403, error: expect.stringContaining("no .bridge-token") };
		files.delete(tokenPath);
		expect(await send(bridge, "")).toEqual(refused);
		expect(await send(bridge, TOKEN)).toEqual(refused);
		files.set(tokenPath, "");
		expect(await send(bridge, "")).toEqual(refused);
	});

	test("the token file is read for every request", async () => {
		const bridge = start();
		const other = "2".repeat(64);
		expect(await send(bridge, TOKEN)).toEqual({ status: 200, error: "unknown command: nope" });
		expect(await send(bridge, other)).toEqual({ status: 403, error: "bad token" });
		files.set(tokenPath, other);
		expect((await send(bridge, TOKEN)).status).toBe(403);
		expect((await send(bridge, other)).status).toBe(200);
	});
});

describe(".bridge.json", () => {
	test("has the port and the version, and no token; the next port when one is taken", () => {
		const first = start();
		expect(info()).toEqual(serving(7474));
		first.stop();
		ports.add(7474);
		start();
		expect(info()).toEqual(serving(7475));
	});

	test("a bridge that stops takes its port out", () => {
		const bridge = start();
		bridge.stop();
		expect(info()).toBeNull();
		expect([...ports]).toEqual([]);
	});

	test("the bridge that starts last serves; the one before it, stopping later, leaves the file alone", () => {
		const [first, second] = [start(), start()];
		expect([...ports]).toEqual([7474]);
		first.stop();
		expect(info()).toEqual(serving(7474)); // the same port, but of the second
		second.stop();
		expect(info()).toBeNull();
	});

	test("written by a bridge of another Max meanwhile: left alone", () => {
		const bridge = start();
		files.set(infoPath, JSON.stringify(serving(7475)));
		bridge.stop();
		expect(info()).toEqual(serving(7475));
	});
});

describe("serving", () => {
	test("needs no argument, and starts once", () => {
		const bridge = start();
		files.delete(infoPath);
		bridge.loadbang();
		expect(info()).toBeNull();
	});

	test("the abstraction's own file, opened as a patch, does not serve", () => {
		const host = bridgeBox(); // in no patch
		const bridge = startBridge(host);
		bridge.loadbang();
		expect([info(), ports.size]).toEqual([null, 0]);
	});

	test("a patch that is not around the script yet when it loads is there at loadbang", () => {
		const host = bridgeBox();
		const bridge = startBridge(host);
		new FakePatcher("show", "HD:/show.maxpat", [host, new FakeBox("button", 0, null)]);
		bridge.loadbang();
		expect(info()).toEqual(serving(7474));
	});
});
