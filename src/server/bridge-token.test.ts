import { beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bridgeToken } from "./bridge-token.ts";

const TOKEN = "0123456789abcdef".repeat(4);
const mode = () => statSync(path).mode & 0o777;
let path = "";

beforeEach(() => {
	path = join(mkdtempSync(join(tmpdir(), "token-")), ".bridge-token");
});

test("the first call makes the file, for its owner only; the next ones read it", async () => {
	const token = await bridgeToken(path);
	expect(token).toMatch(/^[0-9a-f]{64}$/);
	expect(readFileSync(path, "utf-8")).toBe(token);
	expect(mode()).toBe(0o600);
	expect(await bridgeToken(path)).toBe(token);
});

test("servers that start together get one token", async () => {
	const script = `import { bridgeToken } from ${JSON.stringify(join(import.meta.dir, "bridge-token.ts"))};
		process.stdout.write(await bridgeToken(${JSON.stringify(path)}));`;
	const servers = Array.from({ length: 4 }, () => Bun.spawn(["bun", "-e", script]));
	const tokens = await Promise.all(servers.map((server) => new Response(server.stdout).text()));
	expect(new Set(tokens)).toEqual(new Set([readFileSync(path, "utf-8")]));
});

test("a file another server has made but not filled yet is waited for", async () => {
	writeFileSync(path, "", { mode: 0o600 });
	const token = bridgeToken(path);
	await Bun.sleep(5);
	writeFileSync(path, TOKEN.slice(0, 10));
	await Bun.sleep(15);
	writeFileSync(path, TOKEN);
	expect(await token).toBe(TOKEN);
});

test("a file others can read is closed to them", async () => {
	writeFileSync(path, TOKEN);
	for (const wide of [0o644, 0o640, 0o700]) {
		chmodSync(path, wide);
		expect(await bridgeToken(path)).toBe(TOKEN);
		expect(mode()).toBe(0o600);
	}
});

test("a file that never gets a token is an error that names it, and is left alone", async () => {
	writeFileSync(path, "not a token");
	await expect(bridgeToken(path)).rejects.toThrow(`${path} holds no token`);
	expect(readFileSync(path, "utf-8")).toBe("not a token");
});
