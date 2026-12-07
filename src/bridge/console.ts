/**
 * Max console. A [console] has one outlet per part of a console line
 * (console.maxref.xml: Object Name, Message, Message Type). In Max 9.2 they
 * fire right to left — type, text, name — and the text outlet stays silent for
 * an empty line. The abstraction holds type and text in a [join] and sends one
 * message per line when the name arrives: `console_line <type> <name> <text>`.
 * <text> is one symbol ([tosymbol]), or the type again when the line had no
 * text. The reference does not say which type numbers mean "error": a second
 * [console @showonlyerrors 1] sends them as `console_error_type <type>`.
 *
 * A line whose Object Name is `v8` never arrives: [route v8 …] keeps that name
 * from the [join], so the line is never sent. A message this [v8] cannot take
 * (the script does not load, a handler is missing or throws) makes Max print a
 * `v8` error line; delivered, that line would print the next one, without end.
 * So the guard is in the patch, not here, and nothing a [v8] prints — this
 * script's own post() included — is in the log.
 * Console text reaches no object as a message it could act on: the [route]s
 * take out the words [tosymbol] and [join] understand (`bang`, `separator`;
 * `bang`, `set`, `triggers` as names), which costs those lines or their text.
 */

import type { Atom } from "../shared/bridge-contract.ts";
import { createConsoleLog } from "./console-log.ts";
import type { Handlers } from "./handler.ts";
import { taps } from "./taps.ts";

const log = createConsoleLog(500);

export function console_line(type: Atom, source: Atom, text: Atom): void {
	log.line(type, source, text);
}

export function console_error_type(type: Atom): void {
	log.errorType(type);
}

export const consoleCommands: Handlers<"get_console"> = {
	get_console(cmd) {
		return { ok: true, ...log.read(cmd.after), capturing: taps("console").length > 0 };
	},
};
