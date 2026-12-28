// Draws the setup screens the desktop app shows before the dashboard: install, OpenFit found,
// update, messages and progress. The app (main.js) sends a screen; buttons send back a choice.
// Everything is built with textContent, so folder names can't inject markup.
const bridge = window.openfit;
const card = document.getElementById("card");

const el = (tag, props = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) n.append(c);
  return n;
};

const ICONS = {
  warning: "M12 3 2 21h20L12 3Zm0 6v5m0 3v.01",
  error: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-3 6 6 6m0-6-6 6",
  ok: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-4 9 3 3 5-6",
};
function toneIcon(tone) {
  if (!ICONS[tone]) return null;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `tone ${tone}`);
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", ICONS[tone]);
  p.setAttribute("fill", "none");
  p.setAttribute("stroke", "currentColor");
  p.setAttribute("stroke-width", "2");
  p.setAttribute("stroke-linecap", "round");
  p.setAttribute("stroke-linejoin", "round");
  svg.append(p);
  return svg;
}

/** The Pro training switch; `state.pro` follows it. */
function proSwitch(state) {
  const input = el("input", { type: "checkbox", id: "pro" });
  input.checked = state.pro;
  input.addEventListener("change", () => (state.pro = input.checked));
  return el(
    "label",
    { class: "option", for: "pro" },
    el("span", { class: "switch" }, input, el("i")),
    el(
      "div",
      {},
      el("strong", {}, "Add Pro training"),
      el("span", {}, "An 870-exercise library with photos, personal-record alerts, a plate and warm-up calculator, supersets and your own programs. Switch it on or off later in Settings."),
    ),
  );
}

/** Buttons: { id, label, kind: "primary" | "quiet" | undefined }. Enter picks the primary one, Esc the `cancel` one. */
function actions(list, choose) {
  return el(
    "div",
    { class: "actions" },
    list.map((a, i) => [
      a.kind === "quiet" && i > 0 ? el("span", { class: "spacer" }) : null,
      el("button", { type: "button", class: a.kind ?? "", "data-action": a.id, onclick: () => choose(a.id) }, a.label),
    ]),
  );
}

const screens = {
  mode(s, state, choose) {
    return [
      el("div", { class: "eyebrow" }, "YOUR FITNESS, YOUR COMPUTER"),
      el("h2", {}, "Where should OpenFit run?"),
      el("p", {}, "Use this Mac as your main computer, or work with the live data on your PC. You can switch from the OpenFit menu anytime."),
      el("div", { class: "mode-grid" },
        el("button", { class: "mode-card", onclick: () => choose("local"), "data-action": "local" },
          el("span", { class: "mode-icon", "aria-hidden": "true" }, "▣"),
          el("strong", {}, "Run on this computer"),
          el("span", {}, "Keep your database here. Log, manage and review your progress, and optionally serve your phone."),
          el("small", {}, s.mode === "local" ? "Last used · Local host" : "Independent local host")),
        el("button", { class: "mode-card", onclick: () => choose("remote"), "data-action": "remote" },
          el("span", { class: "mode-icon", "aria-hidden": "true" }, "⇄"),
          el("strong", {}, "Connect to my PC"),
          el("span", {}, "Open your PC’s charts, records and coach over Wi-Fi or your private VPN."),
          el("small", {}, s.mode === "remote" ? `Last used · ${s.address}` : "Your PC stays the host"))),
      el("p", { class: "note mode-note" }, "Each host keeps its own database. Use Settings → backup and restore to move your history between computers."),
      actions([{ id: "quit", label: "Quit", kind: "quiet" }], choose),
    ];
  },

  remote(s, state, choose) {
    const input = el("input", { id: "address", type: "url", placeholder: "https://192.168.1.20:3443", autocomplete: "off", spellcheck: "false" });
    input.value = state.address;
    input.addEventListener("input", () => { state.address = input.value; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") choose("connect"); });
    return [
      el("div", { class: "eyebrow" }, "CONNECT TO PC"),
      el("h2", {}, "Your PC’s data, on your Mac"),
      el("p", {}, "Start OpenFit on your PC, then copy its address from the Connection section of the dashboard. Keep both computers on the same Wi-Fi or private VPN."),
      el("div", { class: "field" }, el("label", { for: "address" }, "OpenFit server address"), input),
      s.error ? el("p", { class: "error-text", role: "alert" }, s.error) : null,
      el("p", { class: "note" }, "You’ll sign in with your PC’s OpenFit passcode. Your database and AI coach continue running on the PC."),
      actions([{ id: "connect", label: "Connect to PC", kind: "primary" }, { id: "back", label: "Back", kind: "quiet" }], choose),
      el("button", { class: "quiet forget", onclick: () => choose("forget") }, "Forget saved certificate for this address"),
    ];
  },

  host(s, state, choose) {
    const passcode = el("input", { id: "passcode", type: "password", autocomplete: "new-password", minlength: "8", placeholder: "At least 8 characters" });
    passcode.addEventListener("input", () => { state.passcode = passcode.value; });
    const share = el("input", { id: "share", type: "checkbox" });
    share.checked = state.share;
    share.addEventListener("change", () => { state.share = share.checked; });
    return [
      el("div", { class: "eyebrow" }, "LOCAL HOST"),
      el("h2", {}, "Make this Mac your OpenFit host"),
      el("p", {}, "Your records stay in the folder below. The app starts and stops the server for you. Closing the window keeps it in the menu bar."),
      el("div", { class: "field" }, el("span", { class: "label" }, "OpenFit folder"), el("div", { class: "path" }, s.folder)),
      s.fresh ? el("div", { class: "field" }, el("label", { for: "passcode" }, "Create your OpenFit passcode"), passcode) : el("p", { class: "note" }, "Your existing settings and passcode will be used."),
      el("label", { class: "option", for: "share" }, el("span", { class: "switch" }, share, el("i")),
        el("div", {}, el("strong", {}, "Allow my phone and other computers to connect"), el("span", {}, "Requires a passcode. OpenFit creates HTTPS certificates for this Mac. On your phone, open the address's /ca.crt page once and trust it; camera scanning and installing the app need HTTPS."))),
      el("p", { class: "note" }, "OpenFit checks for the AI coach (Ollama and its model) after starting and offers to install what's missing. Keep this Mac awake while other devices use it."),
      actions([{ id: "start", label: "Start Mac host", kind: "primary" }, { id: "existing", label: "Choose existing folder…" }, { id: "back", label: "Back", kind: "quiet" }], choose),
    ];
  },
  // What the AI coach needs on this Mac, and how to get what's missing.
  coach(s, state, choose) {
    const row = (ok, name, detail) => el("li", {}, el("span", { class: `mark ${ok ? "ok" : "missing"}`, "aria-hidden": "true" }, ok ? "✓" : "!"),
      el("strong", {}, name), el("span", {}, detail));
    return [
      el("div", { class: "eyebrow" }, "AI COACH"),
      el("h2", {}, "Set up the AI coach on this Mac"),
      el("p", {}, "OpenFit is running. Its AI coach needs Ollama, a free app that runs the model privately on this Mac. Everything else works without it."),
      el("ul", { class: "checklist" },
        row(true, "OpenFit server and database", "Included in this app"),
        row(false, "Ollama", "Not installed"),
        row(false, `Model ${s.model}`, "Downloads in the background after Ollama (several GB)")),
      s.brew ? null : el("p", { class: "note" }, "Download Ollama from its website, open it once, then choose Check again."),
      actions([
        s.brew ? { id: "install", label: "Install Ollama", kind: "primary" } : { id: "download", label: "Get Ollama…", kind: "primary" },
        { id: "recheck", label: "Check again" },
        { id: "skip", label: "Skip the AI coach", kind: "quiet" },
      ], choose),
    ];
  },

  install(s, state, choose) {
    const path = el("div", { class: "path", id: "folder" }, state.folder);
    return [
      el("h2", {}, "Install OpenFit"),
      el("p", {}, "Sets up OpenFit on this PC: the app, its database and the AI coach. Setup opens in its own window, asks its few questions first, then runs by itself."),
      el(
        "div",
        { class: "field" },
        el("span", { class: "label" }, "Install in"),
        el(
          "div",
          { class: "path-row" },
          path,
          el("button", {
            type: "button",
            "data-action": "change-folder",
            onclick: async () => {
              const picked = await bridge.pickFolder();
              if (picked) {
                state.folder = picked;
                path.textContent = picked;
              }
            },
          }, "Change…"),
        ),
      ),
      proSwitch(state),
      actions(
        [
          { id: "install", label: "Install OpenFit", kind: "primary" },
          { id: "existing", label: "I already have OpenFit" },
          { id: "quit", label: "Quit", kind: "quiet" },
        ],
        choose,
      ),
    ];
  },

  existing(s, state, choose) {
    return [
      el("h2", {}, toneIcon("ok"), "OpenFit is already on this PC"),
      el("p", {}, `Found OpenFit ${s.found} in:`),
      el("div", { class: "field" }, el("div", { class: "path" }, s.folder)),
      s.update
        ? el("p", { class: "note" }, `This app includes OpenFit ${s.update}. Updating keeps your data, settings and passcode.`)
        : el("p", { class: "note" }, "It's up to date. The app will open it."),
      actions(
        [
          { id: "use", label: s.update ? "Use it and update" : "Use it", kind: "primary" },
          { id: "other", label: "Choose another folder…" },
          { id: "install", label: "Install a new copy" },
          { id: "quit", label: "Quit", kind: "quiet" },
        ],
        choose,
      ),
    ];
  },

  update(s, state, choose) {
    return [
      el("h2", {}, `Update OpenFit to ${s.to}`),
      el("p", {}, `Your OpenFit folder has ${s.from}. Updating keeps your data, settings and passcode; Setup then updates the packages, which takes a minute or two.`),
      el("div", { class: "field" }, el("div", { class: "path" }, s.folder)),
      s.pro === null ? null : proSwitch(state),
      actions(
        [
          { id: "update", label: "Update", kind: "primary" },
          { id: "skip", label: "Not now", kind: "quiet" },
        ],
        choose,
      ),
    ];
  },

  message(s, state, choose) {
    return [
      el("h2", {}, toneIcon(s.tone), s.title),
      s.text ? el("p", {}, s.text) : null,
      s.detail ? el("pre", {}, s.detail) : null,
      actions(s.actions, choose),
    ];
  },

  status(s) {
    return [
      el(
        "div",
        { class: "status" },
        el("div", { class: "spinner", "aria-hidden": "true" }),
        el("div", {}, el("strong", {}, s.title), s.text ? el("p", {}, s.text) : null),
      ),
    ];
  },
};

let current = false; // a screen waiting for a choice (not a progress screen)

function show(s) {
  if (s.appVersion) document.getElementById("version").textContent = `v${s.appVersion}`;
  const state = { folder: s.folder, pro: s.pro ?? true, address: s.address || "", passcode: "", share: s.share ?? false };
  let submitted = false;
  const choose = (action) => {
    if (submitted) return;
    submitted = true;
    current = false;
    bridge.choose({ action, ...state });
  };
  card.replaceChildren(...screens[s.screen](s, state, choose).flat(Infinity).filter(Boolean));
  current = s.screen !== "status";
  card.querySelector("button.primary")?.focus();
}

document.addEventListener("keydown", (e) => {
  if (!current) return;
  if (e.key === "Escape") {
    const cancel = card.querySelector('[data-action="back"], [data-action="quit"], [data-action="skip"], [data-action="cancel"]');
    if (cancel) cancel.click();
  }
});

document.getElementById("source").addEventListener("click", () => bridge.openSource("source"));
document.getElementById("license").addEventListener("click", () => bridge.openSource("license"));
bridge.onScreen(show);
bridge.ready();
