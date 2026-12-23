/**
 * Tools that look things up in Max's documentation: the object reference
 * pages, help patches and the User Guide.
 */

import { readFileSync } from "node:fs";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { convertMaxpat, type RawMaxpat } from "../../shared/patch.ts";
import { readGuide, searchGuide } from "../guide.ts";
import { exampleTab, helpTabs } from "../help-patch.ts";
import { findHelpPatch, findPage, MAX_REFPAGES, type MaxDocs, maxDocs, summaryOf, USERGUIDE_DB } from "../max-docs.ts";
import { refpageItem, searchIndex } from "../object-index.ts";
import { describePatch } from "../patch-view.ts";
import { fail, json, READ } from "./tool.ts";

const GUIDE_PAGE_CHARS = 8000;

// Finding nothing is an answer, not an error: the hint says what to try.
const found = (results: object[], hint: string): CallToolResult =>
	json(results.length ? { results } : { results, hint: `Nothing matched. ${hint}` });

export function searchObjects(docs: MaxDocs, query: string, limit: number): CallToolResult {
	if (docs.index.length === 0) return fail(`Reference pages not found at ${MAX_REFPAGES}`, null);
	const results = searchIndex(docs.index, query, limit).map((e) => ({
		name: e.name,
		category: e.category,
		digest: e.digest,
		tags: e.tags.slice(0, 6),
		seealso: e.seealso.slice(0, 5),
	}));
	return found(results, "Say in English what the object does, e.g. 'delay line', or try search_guide.");
}

export function objectDocs(docs: MaxDocs, name: string, item: string | null): CallToolResult {
	const page = findPage(docs, name);
	if (page === null) return fail(`No reference page for "${name}". Check the name with search_objects.`, null);
	if (item === null) return json(summaryOf(page));
	const text = refpageItem(readFileSync(page.file, "utf-8"), item);
	return text
		? json({ name: page.name, item, text })
		: fail(`"${page.name}" has no message/attribute/argument "${item}"`, null);
}

export function objectHelp(docs: MaxDocs, name: string, tab: string | null): CallToolResult {
	const path = findHelpPatch(docs, name);
	if (path === null) return fail(`No help patch for "${name}". Check the name with search_objects.`, null);
	try {
		const raw: RawMaxpat = JSON.parse(readFileSync(path, "utf-8"));
		const tabs = helpTabs(raw);
		const names = tabs.map((t) => t.name);
		const shown = tab === null ? exampleTab(tabs) : (tabs.find((t) => t.name === tab) ?? null);
		if (tab !== null && shown === null)
			return fail(`The help patch of "${name}" has no tab "${tab}". Tabs: ${names.join(", ") || "none"}`, null);
		const patch = shown?.patch ?? convertMaxpat(raw); // a help patch without tabs shows its top level
		return json({
			path,
			tab: shown?.name ?? null,
			tabs: names,
			...describePatch(patch, { path: false, rect: false, warnings: true }),
		});
	} catch (e) {
		return fail(`Failed to read ${path}: ${e instanceof Error ? e.message : e}`, null);
	}
}

export function guidePages(dbPath: string, query: string, limit: number): CallToolResult {
	const results = searchGuide(dbPath, query, limit);
	if (results === null) return fail(`User Guide database not found at ${dbPath}`, null);
	return found(results, "Try other English words, fewer of them, or search_objects for an object.");
}

export function registerDocsTools(server: McpServer): void {
	server.registerTool(
		"search_objects",
		{
			title: "Find objects",
			description:
				"Search all Max/MSP/Jitter objects, those of the installed packages included, by what they do ('delay line', 'lowpass filter', 'midi note in'). Returns `results`: name, category, digest, tags, related objects.",
			inputSchema: z.strictObject({
				query: z.string().describe("English keywords"),
				limit: z.number().int().min(1).max(50).default(12),
			}),
			annotations: READ,
		},
		async ({ query, limit }) => searchObjects(maxDocs(), query, limit),
	);

	server.registerTool(
		"get_object_docs",
		{
			title: "Object reference",
			description:
				"Reference for an object: digest, inlets, outlets, arguments, messages and attributes (one-line digests). Takes short names too: 't' gives the page of trigger. Pass `item` (a message, attribute or argument name, e.g. 'mode') for its full description.",
			inputSchema: z.strictObject({
				name: z.string().describe("Object name, e.g. 'cycle~', '*~', 'route'"),
				item: z.string().optional().describe("Message/attribute/argument to expand"),
			}),
			annotations: READ,
		},
		async ({ name, item = null }) => objectDocs(maxDocs(), name, item),
	);

	server.registerTool(
		"get_object_help",
		{
			title: "Object help patch",
			description:
				"One tab of the object's help patch (.maxhelp) as objects + connections: a working usage example. `tabs` lists the others; without `tab` you get the first one with patchcords.",
			inputSchema: z.strictObject({
				name: z.string().describe("Object name, e.g. 'line~'"),
				tab: z.string().optional().describe("A name from `tabs`"),
			}),
			annotations: READ,
		},
		async ({ name, tab = null }) => objectHelp(maxDocs(), name, tab),
	);

	server.registerTool(
		"search_guide",
		{
			title: "Search User Guide",
			description:
				"Full-text search of the Max User Guide shipped with Max (messages, MSP, polyphony, MC, gen, javascript, pattr, presets…). Returns `results`: page paths + snippets; then read_guide.",
			inputSchema: z.strictObject({
				query: z.string().describe("English keywords, e.g. 'line~ envelope'"),
				limit: z.number().int().min(1).max(20).default(8),
			}),
			annotations: READ,
		},
		async ({ query, limit }) => guidePages(USERGUIDE_DB, query, limit),
	);

	server.registerTool(
		"read_guide",
		{
			title: "Read User Guide page",
			description: "Read a User Guide page (path from search_guide). Long pages are cut to ~8000 chars around `focus`.",
			inputSchema: z.strictObject({
				path: z.string().describe("e.g. '/messages'"),
				focus: z.string().optional().describe("Word/phrase to centre on"),
			}),
			annotations: READ,
		},
		async ({ path, focus = null }) => {
			const page = readGuide(USERGUIDE_DB, path, focus, GUIDE_PAGE_CHARS);
			return page ? json(page) : fail(`No User Guide page "${path}"`, null);
		},
	);
}
