/**
 * Write THIRD_PARTY_LICENSES.txt: the license texts of the libraries inlined
 * in the built server. Part of `bun run build:mcp`.
 *
 * Bun names their files in comments; a library may have others inlined in turn
 * (the MCP SDK has ajv), which its own bundler names in `#region` comments. The
 * texts of those are not in the library, so package.json has them as devDependencies.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fail, ROOT, SERVER } from "./release.ts";

const captured = (text: string, pattern: RegExp): string[] =>
	[...text.matchAll(pattern)].flatMap(([, group]) => (group ? [group] : []));

const files = captured(readFileSync(SERVER, "utf-8"), /^\s*\/\/ (node_modules\/\S+)$/gm);
const vendored = files.flatMap((file) => captured(readFileSync(join(ROOT, file), "utf-8"), /^\/\/#region (\S+)$/gm));
const names = new Set(captured([...files, ...vendored].join("\n"), /^.*node_modules\/((?:@[^/]+\/)?[^/]+)\//gm));
if (names.size === 0) fail(`${SERVER} names no library in node_modules: is node_modules a link to another folder?`);
const texts = [...names].sort().map((name) => {
	const folder = join(ROOT, "node_modules", name);
	const file = existsSync(folder) ? readdirSync(folder).find((entry) => /^licen[cs]e/i.test(entry)) : null;
	if (!file) fail(`no license text of ${name}, which is inlined in the server: add it to devDependencies`);
	return `${name}\n\n${readFileSync(join(folder, file), "utf-8").trim()}\n`;
});
writeFileSync(
	join(ROOT, "THIRD_PARTY_LICENSES.txt"),
	["Libraries contained in the MCP server, and their licenses.\n", ...texts].join(`\n${"=".repeat(80)}\n\n`),
);
