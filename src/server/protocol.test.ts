/**
 * What the MCP server says of itself, its tools and its resources, to clients
 * of both protocol revisions.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageInfo from "../../package-info.json" with { type: "json" };
import { EMPTY_PATCH } from "../shared/patch.ts";
import { serveFakeBridge } from "./fake-bridge.ts";
import { readMaxDocs } from "./max-docs.ts";
import { objectResource } from "./resources.ts";
import { REVISIONS, startServer } from "./server-process.ts";
import { DESTROY, READ, RESTART, WRITE } from "./tools/tool.ts";

// Every tool, in the order clients list them: its hints, and its arguments, those that may be left out with a "?".
const EDITING: [string, object, string][] = [
	["create_patch_fragment", WRITE, "objects connections?"],
	["create_object", WRITE, "text box? x y varname?"],
	["connect_objects", WRITE, "from outlet to inlet"],
	["disconnect_objects", DESTROY, "from outlet to inlet"],
	["delete_object", DESTROY, "id"],
];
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
	...EDITING,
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

const infoPath = join(mkdtempSync(join(tmpdir(), "protocol-")), ".bridge.json");
const bridge = serveFakeBridge(infoPath, () => ({ ok: true, context: { ...EMPTY_PATCH, patch: "demo" }, note: null }));
const servers = await Promise.all(
	REVISIONS.map(async (revision) => ({ revision, server: await startServer(infoPath, revision) })),
);
afterAll(() => {
	for (const { server } of servers) server.stop();
	bridge.stop();
});

describe.each(servers)("protocol $revision", ({ server }) => {
	const readResource = (uri: string) => server.request("resources/read", { uri });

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
		expect(open.filter(({ name }) => !EDITING.some(([editing]) => editing === name))).toEqual([]);
	});

	test("an argument a tool does not have is an error", async () => {
		const { isError, text } = await server.call("get_console", { errors: true });
		expect(isError).toBe(true);
		expect(text).toContain('Unrecognized key: "errors"');
	});

	test("max://patch/current is the live patch; without a bridge it is an error", async () => {
		writeFileSync(infoPath, JSON.stringify(bridge.info));
		const { result } = await readResource("max://patch/current");
		expect(JSON.parse(result.contents[0].text)).toMatchObject({ patch: "demo", objects: [] });
		rmSync(infoPath);
		const { error } = await readResource("max://patch/current");
		expect(error).toMatchObject({ code: -32603, message: expect.stringContaining("The Max bridge is not running") });
	});

	test("max://object/{name} of an unknown object is the protocol's not-found error", async () => {
		const uri = "max://object/no%20such~";
		expect((await readResource(uri)).error).toMatchObject({ code: -32602, data: { uri } });
	});
});

test("the server has the version of the package", async () => {
	const server = await startServer(infoPath, "2026-07-28");
	const { result } = await server.request("server/discover", {});
	server.stop();
	expect(result._meta["io.modelcontextprotocol/serverInfo"]).toEqual({
		name: "max-msp",
		title: "Max Assistant",
		version: packageInfo.version,
	});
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
