/**
 * Tools that look things up in Max's documentation: the object reference
 * pages, help patches and the User Guide.
 */

import { readFileSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { convertMaxpat, type RawMaxpat } from "../../shared/patch.ts";
import { readGuide, searchGuide } from "../guide.ts";
import { findHelpPatch, findRefpage, getIndex, MAX_REFPAGES, USERGUIDE_DB } from "../max-docs.ts";
import { refpageItem, searchIndex, summarizeRefpage } from "../object-index.ts";
import { describePatch } from "../patch-view.ts";
import { fail, json, READ } from "./tool.ts";

const GUIDE_PAGE_CHARS = 8000;

export function registerDocsTools(server: McpServer): void {
	server.registerTool(
		"search_objects",
		{
			title: "Find objects",
			description:
				"Search all Max/MSP/Jitter objects by what they do ('delay line', 'lowpass filter', 'midi note in'). Returns name, category, digest, tags, related objects.",
			inputSchema: z.object({
				query: z.string().describe("English keywords"),
				limit: z.number().int().min(1).max(50).default(12),
			}),
			annotations: READ,
		},
		async ({ query, limit }) => {
			const index = getIndex();
			if (index.length === 0) return fail(`Reference pages not found at ${MAX_REFPAGES}`, null);
			const hits = searchIndex(index, query, limit).map((e) => ({
				name: e.name,
				category: e.category,
				digest: e.digest,
				tags: e.tags.slice(0, 6),
				seealso: e.seealso.slice(0, 5),
			}));
			return hits.length ? json(hits) : fail(`No objects matched "${query}". Try other words or search_guide.`, null);
		},
	);

	server.registerTool(
		"get_object_docs",
		{
			title: "Object reference",
			description:
				"Reference for an object: digest, inlets, outlets, arguments, messages and attributes (one-line digests). Pass `item` (a message, attribute or argument name, e.g. 'mode') for its full description.",
			inputSchema: z.object({
				name: z.string().describe("Object name, e.g. 'cycle~', 'route', 'filtergraph~'"),
				item: z.string().optional().describe("Message/attribute/argument to expand"),
			}),
			annotations: READ,
		},
		async ({ name, item = null }) => {
			const xml = findRefpage(name);
			if (!xml) return fail(`No reference page for "${name}". Check the name with search_objects.`, null);
			if (item) {
				const text = refpageItem(xml, item);
				return text ? json({ name, item, text }) : fail(`"${name}" has no message/attribute/argument "${item}"`, null);
			}
			return json(summarizeRefpage(xml));
		},
	);

	server.registerTool(
		"get_object_help",
		{
			title: "Object help patch",
			description: "The object's help patch (.maxhelp) as objects + connections — a working usage example.",
			inputSchema: z.object({ name: z.string().describe("Object name, e.g. 'line~'") }),
			annotations: READ,
		},
		async ({ name }) => {
			const path = findHelpPatch(name);
			if (!path) return fail(`No help patch found for "${name}"`, null);
			try {
				const raw: RawMaxpat = JSON.parse(readFileSync(path, "utf-8"));
				return json({ path, ...describePatch(convertMaxpat(raw), { path: false, rect: false, warnings: true }) });
			} catch (e) {
				return fail(`Failed to read ${path}: ${e instanceof Error ? e.message : e}`, null);
			}
		},
	);

	server.registerTool(
		"search_guide",
		{
			title: "Search User Guide",
			description:
				"Full-text search of the Max User Guide shipped with Max (messages, MSP, polyphony, MC, gen, javascript, pattr, presets…). Returns page paths + snippets; then read_guide.",
			inputSchema: z.object({
				query: z.string().describe("English keywords, e.g. 'line~ envelope'"),
				limit: z.number().int().min(1).max(20).default(8),
			}),
			annotations: READ,
		},
		async ({ query, limit }) => {
			const hits = searchGuide(USERGUIDE_DB, query, limit);
			if (hits === null) return fail(`User Guide database not found at ${USERGUIDE_DB}`, null);
			return hits.length ? json(hits) : fail(`Nothing in the User Guide matched "${query}"`, null);
		},
	);

	server.registerTool(
		"read_guide",
		{
			title: "Read User Guide page",
			description: "Read a User Guide page (path from search_guide). Long pages are cut to ~8000 chars around `focus`.",
			inputSchema: z.object({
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
