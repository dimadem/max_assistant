/**
 * Pack the Max package for users who don't build it: the folder
 * max_assistant/, to be unpacked into Max's Packages folder. It is a Claude
 * Code plugin too, with a server of the same version as the bridge.
 * Output: dist/max_assistant-<version>.zip.
 *
 * Run: `bun run build:package`. Needs `zip`, which macOS has.
 */

import { rmSync } from "node:fs";
import { join } from "node:path";
import { copyFiles, packageFiles } from "../src/server/package-files.ts";
import { DIST, fail, ROOT, readRelease } from "./release.ts";

const { name, version } = readRelease();

const stage = join(DIST, "package");
const folder = join(stage, name);
rmSync(stage, { recursive: true, force: true });
copyFiles(packageFiles(ROOT), ROOT, folder);

const output = join(DIST, `${name}-${version}.zip`);
rmSync(output, { force: true });
const zip = Bun.spawnSync(["zip", "-qrX", output, name], { cwd: stage, stdout: "inherit", stderr: "inherit" });
if (zip.exitCode !== 0) fail(`zip exited with ${zip.exitCode}`);
console.log(`Built ${output}`);
