/**
 * Protocol between the Max-side assistant (Node for Max) and the jweb UI.
 * Imported by both `src/chat/chat.ts` and `src/chat/ui/app.ts` so the selectors
 * stay in one place.
 */

/** Selectors jweb sends INTO the patcher (`window.max.outlet`). */
export const UI_OUT = {
	prompt: "prompt",
	clear: "clear",
} as const;
export type UIOutSelector = (typeof UI_OUT)[keyof typeof UI_OUT];

/** Selectors the patcher sends TO the jweb page (`window.max.bindInlet`). */
export const UI_IN = {
	appendAssistant: "appendAssistant",
	appendError: "appendError",
	status: "status",
	busy: "busy",
	clearChat: "clearChat",
	/** `{"text": "{\"name\":…,\"pinned\":…,\"embedded\":…}"}` — patch the agent edits */
	target: "target",
} as const;
export type UIInSelector = (typeof UI_IN)[keyof typeof UI_IN];

/** Text payloads are JSON-wrapped because Max may split long strings into several atoms. */
export const encodeText = (text: string): string => JSON.stringify({ text });

/**
 * Reassemble atoms back into a string. Max may deliver the JSON payload as a
 * single symbol OR as several space-split atoms: join, parse if we can, fall
 * back to the joined raw text.
 */
export function decodeText(args: readonly unknown[]): string {
	const joined = args.map(String).join(" ");
	try {
		const parsed: unknown = JSON.parse(joined);
		if (typeof parsed === "object" && parsed !== null && "text" in parsed && typeof parsed.text === "string") {
			return parsed.text;
		}
	} catch {
		/* not JSON — use raw */
	}
	return joined;
}
