/**
 * How the bridge implements the contract: one handler per command, params in,
 * reply out. A table typed `Handlers<K>` has exactly the commands K, each with
 * the params and the result `BridgeCommands` gives it.
 */

import type { BridgeCommand, BridgeCommands, BridgeFailure, BridgeReply } from "../shared/bridge-contract.ts";

export type Handlers<K extends BridgeCommand> = {
	[Command in K]: (params: BridgeCommands[Command]["params"]) => BridgeReply<Command>;
};

/** What a step on the way to a reply gives: `Result`, or the failure to answer with. */
export type Outcome<Result> = ({ ok: true } & Result) | BridgeFailure;
