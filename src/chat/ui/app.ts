/**
 * jweb UI — entry point.
 * Bundled by `bun build` to `ui/app.js` (IIFE, browser target) and loaded
 * by `ui/index.html` inside the Max [jweb] object.
 */

import { decodeText, UI_IN, UI_OUT, type UIOutSelector } from "../ui-protocol.ts";

/** The part of `window.max` this page uses; args on both sides are variadic atoms. */
interface MaxHost {
	bindInlet(selector: string, cb: (...args: unknown[]) => void): void;
	outlet(selector: string, ...args: unknown[]): void;
}
declare global {
	interface Window {
		// Injected by Max into every jweb page; missing in a normal browser (dev
		// mode) — the one optional in the project, since the global isn't ours.
		max?: MaxHost;
	}
}
/** `null` when the page runs outside Max. */
const max: MaxHost | null = window.max ?? null;

type MessageKind = "user" | "ast" | "sys" | "err";

const ROLES: Record<MessageKind, string> = {
	user: "user>",
	ast: "ast>",
	sys: "sys>",
	err: "err>",
};

// An element of ui/index.html, checked to be what the code expects.
function element<T extends HTMLElement>(id: string, type: new () => T): T {
	const el = document.getElementById(id);
	if (!(el instanceof type)) throw new Error(`ui/index.html has no ${type.name} #${id}`);
	return el;
}

const log = element("log", HTMLElement);
const inp = element("inp", HTMLInputElement);
const form = element("form", HTMLFormElement);
const newBtn = element("new-chat", HTMLButtonElement);
const statusEl = element("status", HTMLElement);
const targetEl = element("target", HTMLElement);
const pinBtn = element("pin", HTMLButtonElement);
let pinned = false;

function scrollToBottom(): void {
	log.scrollTop = log.scrollHeight;
}

function appendMessage(kind: MessageKind, text: string): void {
	const row = document.createElement("div");
	row.className = `msg ${kind}`;
	const role = document.createElement("span");
	role.className = "role";
	role.textContent = ROLES[kind];
	const body = document.createElement("span");
	body.className = "body";
	body.textContent = text;
	row.append(role, body);
	log.append(row);
	scrollToBottom();
}

function setStatus(text: string): void {
	statusEl.textContent = text || "ready";
}

function setBusy(on: boolean): void {
	document.body.classList.toggle("busy", on);
	inp.disabled = on;
	if (!on) inp.focus();
}

interface TargetInfo {
	name: string;
	pinned: boolean;
	embedded: boolean;
}

function setTarget(json: string): void {
	let t: TargetInfo;
	try {
		t = JSON.parse(json);
	} catch {
		return;
	}
	pinned = t.pinned;
	const where = t.name || (t.embedded ? "this patch" : "new window on first edit");
	targetEl.textContent = `→ ${where}${t.pinned ? " (pinned)" : ""}`;
	targetEl.classList.toggle("pinned", t.pinned);
	pinBtn.classList.toggle("on", t.pinned);
	pinBtn.textContent = t.pinned ? "📌 unpin" : "📌 pin";
	pinBtn.hidden = t.embedded; // embedded assistant always edits its host patch
}

function clearChat(): void {
	log.innerHTML = "";
}

function sendToMax(selector: UIOutSelector, ...args: unknown[]): void {
	if (max) {
		max.outlet(selector, ...args);
		return;
	}
	// Dev mode: running in a normal browser without a Max host.
	console.log("[outlet]", selector, args);
	if (selector === UI_OUT.prompt) {
		setTimeout(() => appendMessage("ast", `echo: ${String(args[0] ?? "")}`), 250);
	}
	if (selector === UI_OUT.clear) clearChat();
}

/* ---------------- UI events ---------------- */

form.addEventListener("submit", (e: Event) => {
	e.preventDefault();
	const text = inp.value.trim();
	if (!text) return;
	appendMessage("user", text);
	sendToMax(UI_OUT.prompt, text);
	inp.value = "";
});

pinBtn.addEventListener("click", () => {
	sendToMax(UI_OUT.prompt, pinned ? "/unpin" : "/pin");
});

newBtn.addEventListener("click", () => {
	sendToMax(UI_OUT.clear);
	clearChat();
	setStatus("ready");
});

/* ---------------- inlet bindings ---------------- */

if (max) {
	max.bindInlet(UI_IN.appendAssistant, (...a) => appendMessage("ast", decodeText(a)));
	max.bindInlet(UI_IN.appendError, (...a) => appendMessage("err", decodeText(a)));
	max.bindInlet(UI_IN.status, (...a) => setStatus(decodeText(a)));
	max.bindInlet(UI_IN.busy, (v) => setBusy(Number(v) === 1));
	max.bindInlet(UI_IN.clearChat, () => clearChat());
	max.bindInlet(UI_IN.target, (...a) => setTarget(decodeText(a)));
	setStatus("connected");
} else {
	setStatus("dev mode (no Max host)");
	appendMessage("sys", "running outside Max — echo mode enabled");
}

inp.focus();
