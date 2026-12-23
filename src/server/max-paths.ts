/**
 * Where Max 9 is on each platform, and its paths against those of the system.
 * macOS was seen; Windows comes from the User Guide ("Search Path", "Packages",
 * "Standalones and Collectives") and the reference page of `absolutepath`, and
 * was never run.
 */

import { readdirSync, realpathSync } from "node:fs";
import { posix, win32 } from "node:path";

type Platform = NodeJS.Platform;

interface MaxFolders {
	/** What Max calls C74: its documentation, help patches and packages */
	resources: string;
	/** The user's "Max 9" folder */
	user: string;
	/** The "Max 9" folder all users share */
	shared: string;
}

export function maxFolders(platform: Platform, home: string): MaxFolders {
	if (platform === "win32") {
		// The guide gives %HOMEDRIVE%\ProgramData, and Program Files without a drive: taken to be the same one.
		const drive = win32.parse(home).root;
		return {
			resources: win32.join(drive, "Program Files", "Cycling '74", "Max 9", "resources"),
			user: win32.join(home, "Documents", "Max 9"),
			shared: win32.join(drive, "ProgramData", "Max 9"),
		};
	}
	return {
		resources: "/Applications/Max.app/Contents/Resources/C74",
		user: posix.join(home, "Documents", "Max 9"),
		shared: "/Users/Shared/Max 9",
	};
}

/** Whether a path on disk is inside the application, wherever that is installed. */
export function isInApp(path: string, platform: Platform): boolean {
	return platform === "win32"
		? win32.normalize(path).toLowerCase().includes("\\cycling '74\\max 9\\")
		: path.includes("/Max.app/Contents/");
}

export function namesIn(folder: string): string[] {
	try {
		return readdirSync(folder).sort();
	} catch {
		return [];
	}
}

function isBootVolume(volume: string, volumes: string): boolean {
	try {
		return realpathSync(posix.join(volumes, volume)) === "/";
	} catch {
		return false;
	}
}

/**
 * Max's `Drive:/path/to/file` → the path on disk.
 * macOS: `Macintosh HD:/Users/x` → `/Users/x`, `Disk:/x` → `/Volumes/Disk/x`.
 * Windows: `C:/Users/x` → `C:\Users\x`. A path without a volume stays relative.
 */
export function fromMaxPath(path: string, volumes: string, platform: Platform): string {
	if (platform === "win32") return win32.normalize(path);
	const [, volume, rest] = /^([^/:]+):(\/.*)$/.exec(path) ?? [];
	if (!volume || !rest) return path;
	return isBootVolume(volume, volumes) ? rest : posix.join(volumes, volume, rest);
}

/** The way back, to the form Max documents for absolute paths. */
export function toMaxPath(path: string, volumes: string, platform: Platform): string {
	if (platform === "win32") return path.replaceAll("\\", "/");
	const [volume, ...rest] = posix.relative(volumes, path).split("/");
	if (volume && volume !== ".." && !isBootVolume(volume, volumes)) return `${volume}:/${rest.join("/")}`;
	const boot = namesIn(volumes).find((name) => isBootVolume(name, volumes));
	return boot ? `${boot}:${path}` : path;
}
