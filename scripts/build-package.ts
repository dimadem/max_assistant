/**
 * Pack the Max package for users who don't build it: the folder
 * max_assistant/, to be unpacked into Max's Packages folder.
 * Output: dist/max_assistant-<version>.zip.
 *
 * Run: `bun run build:package`. Needs `zip`, which macOS has.
 */

import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DIST, ROOT, readRelease, readServer, run, thirdPartyLicenses } from "./release.ts";

const CONTENT = [
	"package-info.json",
	"extras",
	"patchers",
	"javascript",
	"code",
	"skills",
	"README.md",
	"LICENSE",
] as const;

const { name, version } = readRelease();
const licenses = thirdPartyLicenses(readServer(join(ROOT, "code", "mcp-server.js")));

const stage = join(DIST, "package");
const folder = join(stage, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
for (const item of CONTENT)
	cpSync(join(ROOT, item), join(folder, item), { recursive: true, filter: (path) => !path.endsWith(".DS_Store") });
writeFileSync(join(folder, "THIRD_PARTY_LICENSES.txt"), licenses);

const output = join(DIST, `${name}-${version}.zip`);
rmSync(output, { force: true });
run(["zip", "-qrX", output, name], stage);
console.log(`Built ${output}`);
