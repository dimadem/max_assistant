/**
 * The answer of create_patch_fragment: what the bridge built, everything that
 * failed (including boxes refused before they reached Max), and port hints for
 * the refused patchcords.
 */

import type { BridgeCommands, FailedObject, FragmentFailures } from "../shared/bridge-contract.ts";
import type { RefSummary } from "./object-index.ts";
import { type PortHints, portHints } from "./port-hints.ts";

interface FragmentReport {
	objects: { name: string; id: string }[];
	connected: number;
	failed: FragmentFailures;
	ports: PortHints | null;
}

export function fragmentReport(
	result: BridgeCommands["create_fragment"]["result"],
	refused: FailedObject[],
	reference: (name: string) => RefSummary | null,
): FragmentReport {
	// Failed cords name their ends as the fragment did: a local name or an existing id.
	const created = new Map(result.objects.map((o) => [o.name, o.id]));
	const idOf = (ref: string) => created.get(ref) ?? ref;
	const cords = result.failed.connections.map((c) => ({ ...c, from: idOf(c.from), to: idOf(c.to) }));
	return {
		objects: result.objects,
		connected: result.connected,
		failed: { objects: [...refused, ...result.failed.objects], connections: result.failed.connections },
		ports: portHints(cords, result.context, reference),
	};
}
