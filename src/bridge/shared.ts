/**
 * What all bridges running in this Max share, and what outlives a reload of
 * this script (autowatch). Of patches data only, never a Patcher or a Maxobj:
 * see open-patch.ts.
 */

import type { PatchIdentity } from "../shared/patch.ts";

/** The patch a bridge sits in. */
export interface HostRecord extends PatchIdentity {
	/** `BRIDGE_ID` of that bridge */
	bridge: string;
}

/** This run of this script: after a reload it is another one. */
export const BRIDGE_ID = `${Date.now()}-${Math.random()}`;

export const shared = new Global<{
	/** One entry per running bridge */
	hosts: HostRecord[];
	/** The HTTP server of the bridge that started last; `null` when it closed */
	server: MaxHttpServer | null;
	/** `BRIDGE_ID` of the bridge that started it */
	serving: string | null;
}>("max_assistant_bridge");
