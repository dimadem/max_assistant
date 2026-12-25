/**
 * What the MCP server says of itself, its tools and its resources, to clients
 * of both protocol revisions.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageInfo from "../../package-info.json" with { type: "json" };
import { fakeBridge, serveBridge } from "./fake-bridge.ts";
import { readMaxDocs } from "./max-docs.ts";
import { objectResource } from "./resources.ts";
import { openServer, REVISIONS, startServer } from "./test-client.ts";
import { DESTROY, READ, RESTART, WRITE } from "./tools/tool.ts";

const TOOLS: [string, object, string][] = [
	["get_patch_context", READ, ""],
	["get_object_connections", READ, "id"],
	["get_console", READ, "after? errors_only? limit?"],
	["measure_audio", READ, "seconds?"],
	["set_audio", WRITE, "on"],
	["list_patches", READ, ""],
	["select_patch", WRITE, "title"],
	["open_subpatcher", WRITE, "id"],
	["close_subpatcher", WRITE, ""],
	["get_project_files", READ, ""],
	["open_patch", WRITE, "path"],
	["save_patch", DESTROY, ""],
	["reload_patch", RESTART, ""],
	["restart_script", RESTART, "path"],
	["search_objects", READ, "query limit?"],
	["get_object_docs", READ, "name item?"],
	["get_object_help", READ, "name tab?"],
	["search_guide", READ, "query limit?"],
	["read_guide", READ, "path focus?"],
	["create_objects", WRITE, "objects? connections?"],
	["connect_objects", WRITE, "from outlet to inlet"],
	["disconnect_objects", DESTROY, "from outlet to inlet"],
	["delete_object", DESTROY, "id"],
	["install_bridge", DESTROY, ""],
];

interface Tool {
	name: string;
	title: string;
	description: string;
	annotations: object;
	inputSchema: { type: string; properties: object; required?: string[]; additionalProperties: boolean };
}

function argumentsOf({ inputSchema: { properties, required = [] } }: Tool): string {
	return Object.keys(properties)
		.map((name) => (required.includes(name) ? name : `${name}?`))
		.join(" ");
}

const demo = { title: "demo", path: null };
const bridge = fakeBridge({
	get_context: () => ({ ok: true, context: { patch: demo, level: [], boxes: [], connections: [] }, note: null }),
});
const NOT_RUNNING = "The Max bridge is not running";

const servers = await Promise.all(
	REVISIONS.map(async (revision) => ({ revision, server: await openServer(bridge, revision) })),
);

describe.each(servers)("protocol $revision", ({ revision, server }) => {
	test("tools/list: names, hints and arguments", async () => {
		const { result } = await server.request("tools/list", {});
		const tools: Tool[] = result.tools;
		expect(tools.map((tool) => [tool.name, tool.annotations, argumentsOf(tool)])).toEqual(TOOLS);
		for (const { title, description, inputSchema } of tools) {
			expect(title).not.toBe("");
			expect(description).not.toBe("");
			expect(inputSchema.type).toBe("object");
		}
		const open = tools.filter(({ inputSchema }) => inputSchema.additionalProperties !== false);
		expect(open).toEqual([]);
	});

	test("an argument a tool does not have is an error", async () => {
		const { isError, text } = await server.call("get_console", { errors: true });
		expect(isError).toBe(true);
		expect(text).toContain('Unrecognized key: "errors"');
	});

	test("max://patch/current is the live patch; without a bridge it is an error", async () => {
		const read = { uri: "max://patch/current" };
		const { result } = await server.request("resources/read", read);
		expect(JSON.parse(result.contents[0].text)).toEqual({ patch: demo, level: [], objects: [], connections: [] });
		const alone = await openServer(fakeBridge({ get_context: () => ({ ok: false, error: NOT_RUNNING }) }), revision);
		const { error } = await alone.request("resources/read", read);
		expect(error).toMatchObject({ code: -32603, message: expect.stringContaining(NOT_RUNNING) });
	});

	test("max://object/{name} of an unknown object is the protocol's not-found error", async () => {
		const uri = "max://object/no%20such~";
		expect((await server.request("resources/read", { uri })).error).toMatchObject({ code: -32602, data: { uri } });
	});
});

test("the program a client starts has the version of the package, and calls the bridge of MAX_BRIDGE_INFO", async () => {
	const infoPath = join(mkdtempSync(join(tmpdir(), "protocol-")), ".bridge.json");
	const served = serveBridge(infoPath, bridge);
	const server = await startServer(infoPath, "2026-07-28");
	const { result } = await server.request("server/discover", {});
	const { text } = await server.call("get_patch_context", {});
	server.stop();
	served.stop();
	expect(result._meta["io.modelcontextprotocol/serverInfo"]).toEqual({
		name: "max-msp",
		title: "Max Assistant",
		version: packageInfo.version,
	});
	expect(JSON.parse(text)).toMatchObject({ patch: demo, level: [] });
});

test("the name in max://object/{name} is decoded", () => {
	const root = mkdtempSync(join(tmpdir(), "c74-"));
	mkdirSync(join(root, "docs"));
	writeFileSync(
		join(root, "docs", "modulo~.maxref.xml"),
		'<c74object name="%~"><digest>Remainder</digest></c74object>',
	);
	const docs = readMaxDocs(root, []);
	const uri = new URL("max://object/%25~");
	const [content] = objectResource(docs, uri, "%25~").contents;
	expect(content).toMatchObject({ uri: uri.href, text: expect.stringContaining('"digest":"Remainder"') });
	expect(objectResource(docs, uri, "%~").contents).toHaveLength(1);
});
