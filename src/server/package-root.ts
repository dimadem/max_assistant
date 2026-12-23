/**
 * The root of the Max Package: the nearest ancestor of `from` that contains
 * `package-info.json` (the Max Package manifest). The built files start in
 * `<root>/code`, the sources in `<root>/src/<program>`.
 *
 * When no ancestor has the manifest (the server installed as a Claude Desktop
 * extension lives outside the package), the parent of `from`.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

export function packageRoot(from: string): string {
	let dir = dirname(from);
	while (true) {
		if (existsSync(join(dir, "package-info.json"))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return dirname(from);
		dir = parent;
	}
}
