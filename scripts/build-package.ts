/**
 * Pack the Max package for users who don't build it: the folder
 * max_assistant/, to be unpacked into Max's Packages folder. It is a Claude
 * Code plugin too, with a server of the same version as the bridge.
 * Output: dist/max_assistant-<version>.zip.
 *
 * Run: `bun run build:package`. Needs `zip`, which macOS has.
 */

import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DIST, fail, ROOT, readRelease } from "./release.ts";

const CONTENT = [
	"package-info.json",
	"extras",
	"patchers",
	"javascript",
	"code",
	".claude-plugin",
	"skills",
	"README.md",
	"LICENSE",
	"THIRD_PARTY_LICENSES.txt",
] as const;

const { name, version } = readRelease();

const stage = join(DIST, "package");
const folder = join(stage, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
for (const item of CONTENT)
	cpSync(join(ROOT, item), join(folder, item), { recursive: true, filter: (path) => !path.endsWith(".DS_Store") });

const output = join(DIST, `${name}-${version}.zip`);
rmSync(output, { force: true });
const zip = Bun.spawnSync(["zip", "-qrX", output, name], { cwd: stage, stdout: "inherit", stderr: "inherit" });
if (zip.exitCode !== 0) fail(`zip exited with ${zip.exitCode}`);
console.log(`Built ${output}`);
