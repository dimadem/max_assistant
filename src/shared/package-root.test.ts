import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packageRoot } from "./package-root.ts";

// A temp directory with the given subdirectory; the manifest is written when `manifest` is true.
function tree(sub: string, manifest: boolean): { root: string; from: string } {
	const root = mkdtempSync(join(realpathSync(tmpdir()), "root-"));
	const from = join(root, sub);
	mkdirSync(from, { recursive: true });
	if (manifest) writeFileSync(join(root, "package-info.json"), "{}");
	return { root, from };
}

test("finds the manifest in the parent (built: <root>/code)", () => {
	const { root, from } = tree("code", true);
	expect(packageRoot(from)).toBe(root);
});

test("finds the manifest two levels up (source: <root>/src/server)", () => {
	const { root, from } = tree(join("src", "server"), true);
	expect(packageRoot(from)).toBe(root);
});

test("falls back to the parent when no ancestor has the manifest", () => {
	const { root, from } = tree(join("ext", "code"), false);
	expect(packageRoot(from)).toBe(join(root, "ext"));
});
