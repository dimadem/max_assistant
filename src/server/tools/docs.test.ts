/**
 * The documentation tools on a small folder laid out like Max's own (C74),
 * and, where Max is installed, on the real one.
 */

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { findPage, MAX_REFPAGES, maxDocs, readMaxDocs, summaryOf } from "../max-docs.ts";
import { guidePages, objectDocs, objectHelp, searchObjects } from "./docs.ts";

const root = mkdtempSync(join(tmpdir(), "c74-"));
function write(path: string, text: string): string {
	const file = join(root, path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
	return file;
}

const page = (name: string, digest: string, module = "max") =>
	`<c74object name="${name}" module="${module}"><digest>${digest}</digest>
	<methodlist><method name="bang"><digest>Send it</digest><description>Sends it again.</description></method></methodlist></c74object>`;
write("docs/refpages/msp-ref/times~.maxref.xml", page("*~", "Multiply two signals"));
write("docs/refpages/max-ref/trigger.maxref.xml", page("trigger", "Send input to many places"));
write("docs/refpages/max-ref/zl.len.maxref.xml", page("zl.len", "Length of a list"));
write("packages/Node for Max/docs/refpages/node.script.maxref.xml", page("node.script", "Control a Node.js process"));
write("packages/jit.mo/docs/jit.mo.func.maxref.xml", page("jit.mo.func", "Animated matrices"));
write("packages/Gen/docs/refpages/common/gen_common_t.maxref.xml", page("t", "An operator of gen", "gen-common"));
write(
	"init/max-objectmappings.txt",
	"max objectfile t trigger;\nmax objectfile list.len zl zl.len;\nmax objectfile mc.*~ mc.wrapper~ *~;\nmax oblist Control t;\n",
);

const box = (id: string, text: string, [x, y]: [number, number], more: object = {}) => ({
	box: { id, maxclass: "newobj", text, patching_rect: [x, y, 50, 22], numinlets: 1, numoutlets: 1, ...more },
});
const cord = { patchline: { source: ["a", 0], destination: ["b", 0] } };
const tab = (text: string, at: [number, number], boxes: object[], lines: object[]) =>
	box(text, text, at, { patcher: { classnamespace: "box", showontab: 1, boxes, lines } });
const two = [box("a", "cycle~ 440", [0, 0]), box("b", "*~ 0.1", [0, 50])];
const help = (boxes: object[], lines: object[]) => JSON.stringify({ patcher: { boxes, lines } });
// In the file the box in front comes first; Max shows the tabs from left to right.
const timesHelp = write(
	"help/msp/times~.maxhelp",
	help(
		[
			tab('p "ring modulation"', [30, 125], two, [cord]),
			tab("p basic", [10, 85], two, [cord]),
			tab("p notes", [5, 80], [box("n", "", [0, 0], { maxclass: "comment" })], []),
			tab("p ?", [205, 205], [], []),
		],
		[],
	),
);
write("packages/Node for Max/help/node.script.maxhelp", help([...two, box("p sub", "p sub", [9, 9])], [cord]));
write("help/max/zl.len.maxhelp", "max v2;");

const docs = readMaxDocs(root, [join(root, "packages")]);
const textOf = ({ content }: CallToolResult) => (content[0]?.type === "text" ? content[0].text : "");
const read = (result: CallToolResult) => JSON.parse(textOf(result));

describe("get_object_docs", () => {
	const nameOf = (name: string) => read(objectDocs(docs, name, null)).name;

	test("finds a page by the object's name, not only by that of the file", () => {
		expect(read(objectDocs(docs, "*~", null))).toMatchObject({ name: "*~", digest: "Multiply two signals" });
		expect(nameOf("times~")).toBe("*~");
	});

	test("knows the pages of the packages", () => {
		expect([nameOf("node.script"), nameOf("jit.mo.func")]).toEqual(["node.script", "jit.mo.func"]);
	});

	test("follows Max's own mappings: a short name, a class of a shared external, an mc. wrapper", () => {
		expect([nameOf("t"), nameOf("list.len"), nameOf("mc.*~")]).toEqual(["trigger", "zl.len", "*~"]);
	});

	test("one item in full, under the name of the page", () => {
		expect(read(objectDocs(docs, "t", "bang"))).toEqual({
			name: "trigger",
			item: "bang",
			text: "method bang\nSend it Sends it again.",
		});
		expect(objectDocs(docs, "t", "nope").isError).toBe(true);
	});

	test("an unknown name is an error", () => {
		const result = objectDocs(docs, "nosuch", null);
		expect(result.isError).toBe(true);
		expect(textOf(result)).toContain('No reference page for "nosuch"');
	});
});

describe("get_object_help", () => {
	test("shows the first tab with patchcords in Max's order, and names all that hold something", () => {
		const shown = read(objectHelp(docs, "*~", null));
		expect(shown).toMatchObject({ path: timesHelp, tab: "basic", tabs: ["notes", "basic", "ring modulation"] });
		expect(shown.objects.map((o: { text: string }) => o.text)).toEqual(["cycle~ 440", "*~ 0.1"]);
		expect(shown.connections).toEqual([{ from: "a", outlet: 0, to: "b", inlet: 0 }]);
	});

	test("shows the tab asked for; an unknown one is an error that names the tabs", () => {
		expect(read(objectHelp(docs, "*~", "ring modulation")).tab).toBe("ring modulation");
		expect(read(objectHelp(docs, "*~", "notes"))).toMatchObject({ tab: "notes", connections: [] });
		const unknown = objectHelp(docs, "*~", "?");
		expect(unknown.isError).toBe(true);
		expect(textOf(unknown)).toBe('The help patch of "*~" has no tab "?". Tabs: notes, basic, ring modulation');
	});

	test("a help patch without tabs shows its top level", () => {
		const shown = read(objectHelp(docs, "node.script", null));
		expect(shown).toMatchObject({ tab: null, tabs: [] });
		expect(shown.objects).toHaveLength(3);
		expect(shown.connections).toHaveLength(1);
	});

	test("no help patch, or one that is not JSON, is an error", () => {
		expect(textOf(objectHelp(docs, "t", null))).toContain('No help patch for "t"');
		expect(textOf(objectHelp(docs, "list.len", null))).toStartWith("Failed to read ");
	});
});

describe("searches answer with an object, also when they find nothing", () => {
	test("search_objects", () => {
		expect(read(searchObjects(docs, "multiply", 5))).toEqual({
			results: [{ name: "*~", category: "", digest: "Multiply two signals", tags: [], seealso: [] }],
		});
		const nothing = searchObjects(docs, "xylophone", 5);
		expect(nothing.isError).toBeUndefined();
		expect(read(nothing)).toEqual({ results: [], hint: expect.stringContaining("search_guide") });
	});

	test("search_objects without reference pages is an error", () => {
		expect(searchObjects(readMaxDocs(join(root, "nowhere"), []), "multiply", 5).isError).toBe(true);
	});

	test("search_guide", () => {
		const path = join(root, "guide.sqlite");
		const db = new Database(path);
		db.run("CREATE TABLE pages (id INTEGER PRIMARY KEY, path TEXT, title TEXT, description TEXT, body TEXT)");
		db.run("CREATE VIRTUAL TABLE pages_fts USING fts4(content='pages', title, description, body, tokenize=porter)");
		db.run("INSERT INTO pages VALUES (1, '/mc', 'MC', '', 'many channels in one cord')");
		db.run("INSERT INTO pages_fts (docid, title, description, body) SELECT id, title, description, body FROM pages");
		db.close();
		expect(read(guidePages(path, "channels", 5)).results).toMatchObject([{ path: "/mc", title: "MC" }]);
		const nothing = guidePages(path, "xylophone", 5);
		expect(nothing.isError).toBeUndefined();
		expect(read(nothing)).toEqual({ results: [], hint: expect.stringContaining("search_objects") });
		expect(guidePages(join(root, "nowhere.sqlite"), "channels", 5).isError).toBe(true);
	});
});

describe.skipIf(!existsSync(MAX_REFPAGES))("in the installed Max", () => {
	test("every object that search finds has a page under that name", () => {
		const installed = maxDocs();
		expect(installed.index.filter((entry) => findPage(installed, entry.name) !== entry)).toEqual([]);
	});

	test("the short names of common objects, and those from packages", () => {
		const names = ["t", "b", "i", "f", "s", "r", "sel", "p", "*~", "node.script", "jit.movie~"];
		const pages = names.flatMap((name) => findPage(maxDocs(), name) ?? []);
		expect(pages.map((entry) => summaryOf(entry)?.name ?? null)).toEqual([
			...["trigger", "bangbang", "int", "float", "send", "receive", "select", "patcher"],
			...["*~", "node.script", "jit.movie~"],
		]);
	});

	test("the help patch of cycle~ opens at its first example", () => {
		const shown = read(objectHelp(maxDocs(), "cycle~", null));
		expect(shown).toMatchObject({ tab: "basic", tabs: ["basic", "phase", "buffer"] });
		expect(shown.connections.length).toBeGreaterThan(0);
	});
});
