/**
 * max_assistant.bridge.js — runs in [v8]. Executes patch commands for the assistant.
 * Built by `bun run build:bridge` into javascript/max_assistant.bridge.js: one
 * script in a function scope, so nothing but the message handlers below
 * becomes a global of the [v8].
 *
 * Used through the abstraction `[max_assistant.bridge <arguments>]`
 * (patchers/max_assistant.bridge.maxpat: `[v8 max_assistant.bridge.js #1 #2]`
 * plus the objects that feed it the Max console and the audio meters).
 *
 * Arguments, in any order: `http` — serve the bridge over HTTP; `standalone` —
 * the patch is only a host for the bridge, edit the user's patch instead.
 *
 * Transports (same commands, same results):
 *  - message: [node.script] sends `command <json>`; we answer with
 *    `bridgeResult <json>` on outlet 0.
 *  - HTTP (Max 9.2+, `http` argument): this object serves
 *    POST 127.0.0.1:<port>/command itself (http.ts) — no [node.script] needed
 *    for MCP clients.
 * No polling, no auto-saving.
 *
 * Command JSON: { type, ...params } — the contract (params and results of
 * every command) is src/shared/bridge-contract.ts, and commands.ts is compiled
 * against it. Replies are { ok: true, ...result } or { ok: false, error };
 * every field of a result is always sent (absent values are null). Every
 * command answers at once. Box specs arrive tokenised: { box, atoms, text }
 * (see src/server/box-spec.ts). Every mutation result carries a fresh
 * `context` snapshot { patch, path, boxes, connections: [{ from, outlet, to,
 * inlet }] } (box ids) of the level it edited: the target patch, or the
 * subpatcher entered with `open_subpatcher` (`path`).
 * `pin` / `unpin` messages and the `select_patch` command lock the target patch.
 * Outlet `target <json>` reports the current target { name, pinned, embedded }
 * on change.
 */

import type { Atom } from "../shared/bridge-contract.ts";
import { audio_dsp, audio_peak, audio_rms, audio_sr, loadbang } from "./audio.ts";
import { execute } from "./commands.ts";
import { console_error_type, console_line } from "./console.ts";
import { leaveHosts } from "./host.ts";
import { startHttp, stopOwnHttp } from "./http.ts";
import { leaveTo } from "./location.ts";
import { parseCommand } from "./request.ts";
import { forgetTexts } from "./snapshot.ts";
import { forgetCreated, pin, reportTarget, stopTracking, trackFocus, unpin } from "./target.ts";

const VERSION = "v36";

// The [v8] object is the global object of its script (`this` in the global
// code of a plain script; a bundle has no such `this`).
globalThis.autowatch = 1;
globalThis.inlets = 1;
globalThis.outlets = 1;
post(`max_assistant.bridge ${VERSION} loaded\n`);

trackFocus();
loadbang();
if (jsarguments.indexOf("http") > 0) startHttp();

// Entry point: `command <json>` (Max may split the symbol into atoms — rejoin).
function command(...atoms: Atom[]): void {
	const cmd = parseCommand(atoms.join(" "));
	if (!cmd.ok) {
		post(`bridge: bad command: ${cmd.error}\n`);
		return;
	}
	outlet(0, "bridgeResult", JSON.stringify({ requestId: cmd.requestId, ...execute(cmd.type, cmd.params) }));
}

// node.script asks for this once it's ready (earlier reports are dropped).
function report(): void {
	reportTarget(true);
}

function reset(): void {
	forgetCreated();
	leaveTo("");
	forgetTexts();
}

// Stop the tracker when [v8] reloads or the patch closes.
function notifydeleted(): void {
	stopTracking();
	stopOwnHttp();
	leaveHosts();
}

// Max finds the handler of a message, and loadbang / notifydeleted, as a
// function of the global object.
Object.assign(globalThis, {
	audio_dsp,
	audio_peak,
	audio_rms,
	audio_sr,
	command,
	console_error_type,
	console_line,
	loadbang,
	notifydeleted,
	pin,
	report,
	reset,
	unpin,
});
