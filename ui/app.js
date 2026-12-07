(() => {
  // src/chat/ui-protocol.ts
  var UI_OUT = {
    prompt: "prompt",
    clear: "clear"
  };
  var UI_IN = {
    appendAssistant: "appendAssistant",
    appendError: "appendError",
    status: "status",
    busy: "busy",
    clearChat: "clearChat",
    target: "target"
  };
  function decodeText(args) {
    const joined = args.map(String).join(" ");
    try {
      const parsed = JSON.parse(joined);
      if (typeof parsed === "object" && parsed !== null && "text" in parsed && typeof parsed.text === "string") {
        return parsed.text;
      }
    } catch {}
    return joined;
  }

  // src/chat/ui/app.ts
  var max = window.max ?? null;
  var ROLES = {
    user: "user>",
    ast: "ast>",
    sys: "sys>",
    err: "err>"
  };
  function element(id, type) {
    const el = document.getElementById(id);
    if (!(el instanceof type))
      throw new Error(`ui/index.html has no ${type.name} #${id}`);
    return el;
  }
  var log = element("log", HTMLElement);
  var inp = element("inp", HTMLInputElement);
  var form = element("form", HTMLFormElement);
  var newBtn = element("new-chat", HTMLButtonElement);
  var statusEl = element("status", HTMLElement);
  var targetEl = element("target", HTMLElement);
  var pinBtn = element("pin", HTMLButtonElement);
  var pinned = false;
  function scrollToBottom() {
    log.scrollTop = log.scrollHeight;
  }
  function appendMessage(kind, text) {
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
  function setStatus(text) {
    statusEl.textContent = text || "ready";
  }
  function setBusy(on) {
    document.body.classList.toggle("busy", on);
    inp.disabled = on;
    if (!on)
      inp.focus();
  }
  function setTarget(json) {
    let t;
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
    pinBtn.textContent = t.pinned ? "\uD83D\uDCCC unpin" : "\uD83D\uDCCC pin";
    pinBtn.hidden = t.embedded;
  }
  function clearChat() {
    log.innerHTML = "";
  }
  function sendToMax(selector, ...args) {
    if (max) {
      max.outlet(selector, ...args);
      return;
    }
    console.log("[outlet]", selector, args);
    if (selector === UI_OUT.prompt) {
      setTimeout(() => appendMessage("ast", `echo: ${String(args[0] ?? "")}`), 250);
    }
    if (selector === UI_OUT.clear)
      clearChat();
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = inp.value.trim();
    if (!text)
      return;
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
})();
