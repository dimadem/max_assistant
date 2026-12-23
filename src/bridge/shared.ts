/**
 * What all bridges running in this Max share, and what outlives a reload of
 * this script (autowatch).
 */

export const shared = new Global<{
	/** The patches that host a bridge, one entry per running bridge */
	hosts: Patcher[];
	/** The HTTP server of the bridge that started last; `null` when it closed */
	server: MaxHttpServer | null;
}>("max_assistant_bridge");
