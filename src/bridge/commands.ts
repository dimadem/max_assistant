/**
 * The command table: every command of the contract, typed by it. A command
 * the contract gains, or params and results it changes, fail to compile here
 * until the bridge follows.
 */

import type { BridgeCommand, BridgeCommands, BridgeReply } from "../shared/bridge-contract.ts";
import { audioCommands } from "./audio.ts";
import { consoleCommands } from "./console.ts";
import { editingCommands } from "./editing.ts";
import { fileCommands } from "./files.ts";
import type { Handlers } from "./handler.ts";
import { navigationCommands } from "./navigation.ts";
import type { Params } from "./request.ts";
import { scriptCommands } from "./scripts.ts";

const commands: Handlers<BridgeCommand> = {
	...navigationCommands,
	...fileCommands,
	...scriptCommands,
	...consoleCommands,
	...audioCommands,
	...editingCommands,
};

function isCommand(type: string): type is BridgeCommand {
	return Object.hasOwn(commands, type);
}

function run<K extends BridgeCommand>(type: K, params: BridgeCommands[K]["params"]): BridgeReply<K> {
	return commands[type](params);
}

/** Runs one command. */
export function execute(type: string, params: Params): BridgeReply<BridgeCommand> {
	if (!isCommand(type)) return { ok: false, error: `unknown command: ${type}` };
	try {
		return run(type, params);
	} catch (e) {
		post(`bridge: ${type} failed: ${e}\n${e instanceof Error ? (e.stack ?? "") : ""}\n`);
		return { ok: false, error: `bridge exception: ${e}` };
	}
}
