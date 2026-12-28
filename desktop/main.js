// OpenFit desktop: host locally or connect to another computer's OpenFit server.
// Setup stays in a sandboxed local page; server pages never receive the IPC bridge.
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell, Tray } = require("electron");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { serverOrigin, isOwnUrl, fingerprint, probeServer } = require("./connection");
const { createEnvironment, prepareDatabase, startMacHost, hostEnvironment, stopSetup, loginAgentEnabled, setLoginAgent } = require("./mac-host");
const { checkCoach, ensureCertificates, fitCoachModel, installOllama, modelInstalled, pullModel, startOllama } = require("./mac-deps");
const path = require("node:path");
const { isOpenFitDir, setupProblem, startPhoneServer, startServer, stopTree } = require("./server");
const {
  bundledDir,
  defaultInstallDir,
  envValue,
  findExistingOpenFit,
  installFiles,
  isEmptyDir,
  runSetup,
  serverRunning,
  updateAvailable,
  versionOf,
} = require("./install");

const SOURCE_URL = "https://github.com/Vitzso/open-fit";
// From package.json, not app.getVersion(): that says the Electron version when run from source.
const APP_VERSION = require("./package.json").version;
const CONFIG = () => path.join(app.getPath("userData"), "config.json");

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG(), "utf8"));
  } catch {
    return {};
  }
}

function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG()), { recursive: true });
  fs.writeFileSync(CONFIG(), JSON.stringify(cfg, null, 2));
}

// ── The setup screen (setup.html): show(), ask() for a choice, status() for progress ──

let uiReady = Promise.resolve();
let pendingChoice = null;
let lastScreen = null;

const isSetupSender = (event) => event.senderFrame?.url === pathToFileURL(path.join(__dirname, "setup.html")).href;
ipcMain.on("setup:choice", (event, choice) => {
  if (!isSetupSender(event) || !choice || typeof choice.action !== "string") return;
  const resolve = pendingChoice;
  pendingChoice = null;
  resolve?.(choice);
});
ipcMain.handle("setup:pick-folder", async (event) => {
  if (!isSetupSender(event)) return null;
  const pick = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: "Install OpenFit in…",
    properties: ["openDirectory", "createDirectory"],
  });
  return pick.canceled ? null : (pick.filePaths[0] ?? null);
});
// Only these two addresses: the page can't ask for any other.
ipcMain.on("setup:open-source", (event, page) => { if (isSetupSender(event)) void shell.openExternal(page === "license" ? `${SOURCE_URL}/blob/main/LICENSE` : SOURCE_URL); });

ipcMain.on("setup:ready", (event) => {
  if (isSetupSender(event) && lastScreen) event.sender.send("setup:screen", lastScreen);
});

function loadSetupUi(win) {
  uiReady = new Promise((resolve) => {
    const ready = (event) => { if (isSetupSender(event)) { ipcMain.removeListener("setup:ready", ready); resolve(); } };
    ipcMain.on("setup:ready", ready);
  });
  return win.loadFile(path.join(__dirname, "setup.html"));
}

function show(win, screen) {
  lastScreen = { appVersion: APP_VERSION, ...screen };
  void uiReady.then(() => win.webContents.send("setup:screen", { appVersion: APP_VERSION, ...screen }));
}

/** Shows a screen and resolves with the choice: { action, folder, pro }. */
function ask(win, screen) {
  return new Promise((resolve) => {
    pendingChoice = resolve;
    if (!win.isVisible()) showWindow(win); // started hidden, but something needs an answer
    show(win, screen);
  });
}

const status = (win, title, text) => show(win, { screen: "status", title, text });

/** A message with buttons ({ id, label, kind }); resolves with the id of the one clicked. */
async function message(win, tone, title, text, actions, detail) {
  return (await ask(win, { screen: "message", tone, title, text, detail, actions })).action;
}

// ── Finding, installing and updating OpenFit ──

/** Asks for an existing OpenFit folder until one is picked (remembered) or the picker is cancelled. */
async function pickExistingDir(win) {
  for (;;) {
    const pick = await dialog.showOpenDialog(win, {
      title: "Where is your OpenFit folder?",
      message: process.platform === "win32" ? "Choose the OpenFit folder (the one with Setup.cmd and package.json in it)." : "Choose the OpenFit folder (the one with package.json in it).",
      properties: ["openDirectory"],
    });
    if (pick.canceled || !pick.filePaths[0]) return null;
    if (isOpenFitDir(pick.filePaths[0])) {
      writeConfig({ ...readConfig(), openfitDir: pick.filePaths[0] });
      return pick.filePaths[0];
    }
    const again = await message(win, "warning", "That isn't an OpenFit folder", process.platform === "win32" ? "Pick the folder with OpenFit's Setup.cmd and package.json in it." : "Pick the folder with OpenFit's package.json in it.", [
      { id: "again", label: "Choose again", kind: "primary" },
      { id: "cancel", label: "Cancel", kind: "quiet" },
    ]);
    if (again !== "again") return null;
  }
}

/**
 * Offers to install the bundled OpenFit. Returns { dir, proTraining } (proTraining is the switch,
 * undefined for an existing folder picked instead), or null to quit.
 */
async function offerInstall(win, bundle) {
  let folder = defaultInstallDir();
  let pro = true;
  for (;;) {
    const choice = await ask(win, { screen: "install", folder, pro });
    folder = choice.folder;
    pro = choice.pro;
    if (choice.action === "quit") return null;
    if (choice.action === "existing") {
      const existing = await pickExistingDir(win);
      if (existing) return { dir: existing };
      continue;
    }
    // A folder that already holds other things gets an OpenFit folder inside it.
    let dir = folder;
    if (!isEmptyDir(dir) && !isOpenFitDir(dir)) dir = path.join(dir, "OpenFit");
    if (!isEmptyDir(dir) && !isOpenFitDir(dir)) {
      await message(win, "warning", "That folder isn't empty", `${dir} already has other files in it. Choose an empty folder, or a new one.`, [
        { id: "ok", label: "Choose another folder", kind: "primary" },
      ]);
      continue;
    }
    status(win, "Installing OpenFit…", dir);
    try {
      installFiles(bundle, dir);
    } catch (err) {
      await message(win, "error", "Couldn't install OpenFit there", err.message, [{ id: "ok", label: "Choose another folder", kind: "primary" }]);
      continue;
    }
    writeConfig({ ...readConfig(), openfitDir: dir });
    return { dir, proTraining: pro };
  }
}

/**
 * OpenFit found on this PC (from its shortcuts or the default folder) the first time the app opens:
 * use it (an update is offered next if this app has a newer one), install a new copy, or pick
 * another folder. Returns { dir } to use, "install", or null to quit.
 */
async function offerExisting(win, dir, bundle) {
  const update = updateAvailable(bundle, dir);
  const { action } = await ask(win, { screen: "existing", folder: dir, found: versionOf(dir), update: update?.to ?? null });
  if (action === "quit") return null;
  if (action === "install") return "install";
  if (action === "other") {
    const other = await pickExistingDir(win);
    return other ? { dir: other } : "install";
  }
  writeConfig({ ...readConfig(), openfitDir: dir });
  return { dir };
}

/**
 * The OpenFit folder: OPENFIT_DIR, the one chosen last time, or the folder this app sits in when
 * run from source (desktop/ inside OpenFit). Otherwise offers one already on this PC, or to install
 * the bundled OpenFit (Windows), or asks where it is. Returns { dir, installed, proTraining } or null.
 */
async function resolveOpenFitDir(win) {
  const candidates = [process.env.OPENFIT_DIR, readConfig().openfitDir, path.resolve(__dirname, "..")];
  const found = candidates.find((d) => d && isOpenFitDir(d));
  if (found) return { dir: found, installed: false };

  const bundle = bundledDir(app);
  if (bundle && process.platform === "win32") {
    const [existing] = findExistingOpenFit(isOpenFitDir);
    if (existing) {
      const choice = await offerExisting(win, existing, bundle);
      if (!choice) return null;
      if (choice !== "install") return { dir: choice.dir, installed: false };
    }
    const picked = await offerInstall(win, bundle);
    return picked && { ...picked, installed: !fs.existsSync(path.join(picked.dir, "node_modules")) };
  }
  const dir = await pickExistingDir(win);
  return dir && { dir, installed: false };
}

/**
 * Copies in a newer bundled OpenFit if the user agrees, with the Pro training switch unless it's
 * already on. Returns { updated, proTraining }.
 */
async function maybeUpdate(win, dir) {
  const bundle = bundledDir(app);
  const update = updateAvailable(bundle, dir);
  if (!update) return { updated: false };
  const proAnswer = envValue(dir, "PRO_TRAINING_OFFERED");
  const choice = await ask(win, {
    screen: "update",
    folder: dir,
    from: update.from,
    to: update.to,
    pro: proAnswer === "yes" ? null : proAnswer !== "no",
  });
  if (choice.action !== "update") return { updated: false };
  // The running server locks files the update replaces (Prisma's engine), so Setup would fail.
  while (await serverRunning()) {
    const again = await message(
      win,
      "warning",
      "Close OpenFit's server window first",
      'OpenFit is running in its "OpenFit server" window, which locks files the update replaces. Close that window, then click Update. You can start it again afterwards.',
      [
        { id: "retry", label: "Update", kind: "primary" },
        { id: "skip", label: "Not now", kind: "quiet" },
      ],
    );
    if (again !== "retry") return { updated: false };
  }
  status(win, "Updating OpenFit…", dir);
  try {
    installFiles(bundle, dir);
    return { updated: true, proTraining: proAnswer === "yes" ? undefined : choice.pro };
  } catch (err) {
    await message(win, "error", "Couldn't update OpenFit", err.message, [{ id: "ok", label: "Continue", kind: "primary" }]);
    return { updated: false };
  }
}

/**
 * Makes sure `dir` can run: runs Setup first when asked (fresh install or update, passing the Pro
 * training answer), and offers it whenever packages or the build are missing. Returns false when
 * the user gives up.
 */
async function ensureReady(win, dir, setupFirst, proTraining) {
  for (let first = true; ; first = false) {
    const problem = setupProblem(dir);
    if (!problem && !(first && setupFirst)) return true;
    if (process.platform !== "win32") {
      await fail(win, "OpenFit isn't ready to open yet", `${problem}. In a terminal, run "npm install && npm run build" in ${dir}, then open OpenFit again.`);
      return false;
    }
    if (!(first && setupFirst)) {
      const choice = await message(
        win,
        "warning",
        "OpenFit isn't ready to open yet",
        `${problem[0].toUpperCase()}${problem.slice(1)}. Setup installs what's missing: it opens in its own window and may ask a few questions.`,
        [
          { id: "setup", label: "Run Setup", kind: "primary" },
          { id: "quit", label: "Quit", kind: "quiet" },
        ],
      );
      if (choice !== "setup") return false;
    }
    status(win, "Setting up OpenFit…", "Follow the steps in the Setup window. This screen carries on by itself when Setup is done.");
    await runSetup(dir, { proTraining: first && setupFirst ? proTraining : undefined });
  }
}

/** Shows an error on the setup screen (switching back to it from the dashboard if needed) and quits. */
async function fail(win, title, text, detail) {
  if (!win.webContents.getURL().startsWith("file:")) await loadSetupUi(win);
  await message(win, "error", title, text, [{ id: "quit", label: "Quit", kind: "primary" }], detail);
  app.quit();
}

// ── The window, the server and the tray ──

let server = null;
let quitting = false;
let tray = null;
let connectionMode = "local";
let activeWindow = null;
// Started with Windows (Start with Windows passes --hidden): run in the tray until opened.
const startHidden = process.argv.includes("--hidden");

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: "OpenFit",
    show: !startHidden,
    backgroundColor: "#15181d",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(__dirname, "preload.js") },
  });
  activeWindow = win;
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  void loadSetupUi(win);
  status(win, "Opening OpenFit…");
  // Closing the window keeps OpenFit running in the tray, so your phone can still reach it.
  win.on("close", (e) => {
    if (quitting || !tray) return;
    e.preventDefault();
    win.hide();
    if (!readConfig().trayHintShown && process.platform === "win32") {
      tray.displayBalloon({
        iconType: "info",
        title: "OpenFit is still running",
        content: "Your phone can keep using it. To stop OpenFit, right-click its icon here and choose Quit.",
      });
      writeConfig({ ...readConfig(), trayHintShown: true });
    }
  });
  return win;
}

function showWindow(win) {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** True when OpenFit starts with Windows or at Mac login (in the tray). */
const startsWithWindows = () => (process.platform === "darwin" ? loginAgentEnabled() : app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin);
const loginProgram = () => (app.isPackaged ? [process.execPath] : [process.execPath, app.getAppPath()]);
function setStartAtLogin(enabled) {
  if (process.platform === "darwin") setLoginAgent(enabled, loginProgram());
  else app.setLoginItemSettings({ openAtLogin: enabled, args: ["--hidden"] });
}

// The AI coach's model download, shown in the tray menu while it runs (or after it fails).
let coachNote = null;
let refreshTray = () => {};

/** The tray icon: open the dashboard, your phone's addresses (click to copy), Start with Windows, Quit. */
function createTray(win) {
  const icon = nativeImage.createFromPath(path.join(__dirname, "build", "icon.png")).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip(connectionMode === "remote" ? `OpenFit · Connected to ${server.url}` : "OpenFit · Running on this computer");
  const build = () =>
    Menu.buildFromTemplate([
      { label: connectionMode === "remote" ? "Connected to PC" : "Hosting on this computer", enabled: false },
      { label: "Open OpenFit", click: () => showWindow(win) },
      ...(process.platform === "darwin" ? [{ label: "Connection settings…", click: restartConnection }] : []),
      { label: "Refresh dashboard", click: () => win.webContents.reload() },
      { type: "separator" },
      ...(coachNote ? [{ label: coachNote.text, enabled: false }, ...(coachNote.retry ? [{ label: "Retry AI model download", click: coachNote.retry }] : []), { type: "separator" }] : []),
      ...(server.phoneUrls?.length
        ? [
            { label: "On your phone (click to copy):", enabled: false },
            ...server.phoneUrls.map((p) => ({ label: `${p.url}  (${p.label})`, click: () => clipboard.writeText(p.url) })),
            { type: "separator" },
          ]
        : []),
      {
        label: process.platform === "darwin" ? "Start at login" : "Start with Windows",
        type: "checkbox",
        checked: startsWithWindows(),
        click: (item) => {
          setStartAtLogin(item.checked);
          tray.setContextMenu(build());
        },
      },
      { type: "separator" },
      { label: server.child ? "Quit OpenFit (stops it for your phone too)" : "Quit OpenFit", click: () => app.quit() },
    ]);
  refreshTray = () => { if (tray && !tray.isDestroyed()) tray.setContextMenu(build()); };
  tray.setContextMenu(build());
  tray.on("click", () => showWindow(win));
}

/**
 * Keeps the window on OpenFit's own pages; any other link opens in the default browser.
 * localhost and 127.0.0.1 on the same port count as our own: Next.js writes redirects (like the one
 * to the passcode page) with "localhost", and unlocking then sent you to the browser.
 */
function lockNavigation(win, baseUrl) {
  const isOwn = (url) => isOwnUrl(url, baseUrl, connectionMode === "local");
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && !isOwn(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (isOwn(url)) return;
    e.preventDefault();
    if (/^https?:/i.test(url)) void shell.openExternal(url);
  });
}

/**
 * The phone server uses OpenFit's own HTTPS certificate (from its local CA, which Windows doesn't
 * know). The window accepts exactly that certificate, and only from this PC's own server.
 */
function trustOwnCertificate(dir, baseUrl) {
  const { port } = new URL(baseUrl);
  const norm = (pem) => pem.replace(/\r/g, "").trim();
  let ours = null;
  try {
    ours = norm(fs.readFileSync(path.join(dir, "certs", "cert.pem"), "utf8"));
  } catch {
    return;
  }
  app.on("certificate-error", (event, _webContents, url, _error, certificate, callback) => {
    const u = new URL(url);
    if (["localhost", "127.0.0.1"].includes(u.hostname) && u.port === port && norm(certificate.data) === ours) {
      event.preventDefault();
      callback(true);
    } else {
      callback(false);
    }
  });
}

/** For testing: OPENFIT_SCREENSHOT=<file.png> saves a full-page screenshot of the dashboard and quits. */
function maybeScreenshot(win) {
  const file = process.env.OPENFIT_SCREENSHOT;
  if (!file) return;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  win.webContents.once("did-finish-load", async () => {
    await wait(Number(process.env.OPENFIT_SCREENSHOT_DELAY ?? 4000));
    const [width] = win.getContentSize();
    const height = await win.webContents.executeJavaScript("document.documentElement.scrollHeight");
    win.setContentSize(width, Math.min(height, 6000));
    await wait(1000);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    app.quit();
  });
}

function restartConnection() {
  app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== "--hidden") });
  app.quit();
}

function createAppMenu(win) {
  const navigate = (route) => { if (server) { showWindow(win); void win.loadURL(`${server.url}${route}`); } };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "OpenFit", submenu: [
      ...(process.platform === "darwin" ? [{ label: "Connection settings…", accelerator: "CmdOrCtrl+,", click: restartConnection }] : []),
      ...(process.platform === "darwin" ? [{ label: "Check AI coach setup…", click: () => void recheckCoach(win) }] : []),
      { type: "separator" }, { role: "hide" }, { role: "quit" },
    ] },
    { label: "Go", submenu: [
      { label: "Progress dashboard", accelerator: "CmdOrCtrl+1", click: () => navigate("/desktop") },
      { label: "Log & manage fitness", accelerator: "CmdOrCtrl+2", click: () => navigate("/") },
      { label: "Settings & backups", accelerator: "CmdOrCtrl+3", click: () => navigate("/settings") },
      { type: "separator" }, { role: "reload" }, { role: "togglefullscreen" },
    ] },
    { label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
  ]));
}

async function connectRemote(win) {
  let address = readConfig().remoteUrl || process.env.OPENFIT_REMOTE_URL || "";
  let error = "";
  let resume = startHidden && !!address;
  for (;;) {
    const choice = resume ? { action: "connect", address } : await ask(win, { screen: "remote", address, error });
    resume = false;
    if (choice.action === "back") return false;
    if (choice.action === "quit") { app.quit(); return false; }
    address = choice.address;
    if (choice.action === "forget") {
      try { const pins = { ...readConfig().certificatePins }; delete pins[serverOrigin(address)]; writeConfig({ ...readConfig(), certificatePins: pins }); error = "Saved certificate removed. Connect again to verify the new fingerprint."; }
      catch (err) { error = err.message; }
      continue;
    }
    try {
      const origin = serverOrigin(address);
      status(win, "Connecting to your PC…", origin);
      const result = await probeServer(origin);
      const saved = readConfig().certificatePins?.[origin];
      if (result.tls && (!result.tls.trusted || saved)) {
        if (!result.tls.fingerprint) throw new Error("The server did not provide a usable TLS certificate.");
        if (saved && saved !== result.tls.fingerprint) {
          throw new Error("The PC's certificate has changed. Verify the new certificate on your PC, then use Forget saved certificate to pair again.");
        }
        if (!saved) {
          const accept = await message(win, "warning", "Verify your PC's certificate", "OpenFit uses a private certificate. Compare this SHA-256 fingerprint with certs/cert.pem on your PC before trusting this server.", [
            { id: "trust", label: "Fingerprint matches — connect", kind: "primary" },
            { id: "cancel", label: "Cancel", kind: "quiet" },
          ], `${origin}\nSHA-256: ${result.tls.fingerprint}`);
          if (accept !== "trust") continue;
          writeConfig({ ...readConfig(), certificatePins: { ...readConfig().certificatePins, [origin]: result.tls.fingerprint } });
        }
      }
      if (!result.tls) {
        const accept = await message(win, "warning", "This connection uses HTTP", "Your passcode and fitness records travel without encryption. Continue only on a network you trust, or use your PC's HTTPS address.", [
          { id: "continue", label: "Connect over HTTP", kind: "primary" }, { id: "cancel", label: "Cancel", kind: "quiet" },
        ]);
        if (accept !== "continue") continue;
      }
      const pin = readConfig().certificatePins?.[origin];
      if (pin) win.webContents.session.setCertificateVerifyProc((request, callback) => {
        if (request.hostname !== new URL(origin).hostname) return callback(-3);
        try { callback(fingerprint(request.certificate.data) === pin ? 0 : -2); }
        catch { callback(-2); }
      });
      // Scope any private certificate exception to the exact selected origin and fingerprint.
      app.on("certificate-error", (event, contents, url, _error, certificate, callback) => {
        let matches = false;
        try { matches = contents === win.webContents && isOwnUrl(url, origin) && fingerprint(certificate.data) === readConfig().certificatePins?.[origin]; } catch {}
        if (matches) event.preventDefault();
        callback(matches);
      });
      writeConfig({ ...readConfig(), mode: "remote", remoteUrl: origin });
      server = { url: origin, child: null, phoneUrls: [], log: [] };
      return true;
    } catch (err) { error = err.message; }

  }
}

/**
 * Checks what the AI coach needs on this Mac: installs Ollama (with Homebrew, or from its website)
 * when the user agrees, and starts it. Returns the model still to download, or null. Never asks
 * when not `interactive` (started at login) or after the user chose to skip.
 */
async function prepareCoach(win, dir, interactive) {
  for (;;) {
    const coach = await checkCoach(dir);
    if (!coach.local) return null; // an Ollama server on another computer isn't ours to install
    if (!coach.app && !coach.cli && !coach.running) {
      if (!interactive || readConfig().coachSkipped) return null;
      const { action } = await ask(win, { screen: "coach", brew: !!coach.brew, model: coach.model });
      if (action === "skip") { writeConfig({ ...readConfig(), coachSkipped: true }); return null; }
      if (action === "download") void shell.openExternal("https://ollama.com/download");
      if (action === "install") {
        status(win, "Installing Ollama…", "Homebrew is installing the Ollama app. This takes a minute or two.");
        try { await installOllama(coach.brew); }
        catch (err) { await message(win, "error", "Couldn't install Ollama", err.message, [{ id: "ok", label: "Back", kind: "primary" }], err.log?.join("\n")); }
      }
      continue;
    }
    if (!coach.running) {
      if (interactive) status(win, "Starting Ollama…", "The AI coach runs on this Mac.");
      if (!(await startOllama(coach, coach.baseUrl))) {
        if (interactive) await message(win, "warning", "Ollama didn't start", "Everything except the AI coach works. Open Ollama from Applications, then choose OpenFit → Check AI coach setup.", [{ id: "ok", label: "Continue", kind: "primary" }]);
        return null;
      }
    }
    return (await modelInstalled(coach.baseUrl, coach.model)) ? null : { baseUrl: coach.baseUrl, model: coach.model };
  }
}

/** Downloads the coach's model in the background (several GB), with progress in the tray menu. */
function downloadModel(pull) {
  let last = null;
  const note = (text, retry) => { coachNote = { text, retry }; refreshTray(); };
  note(`AI coach: downloading ${pull.model}…`);
  pullModel(pull.baseUrl, pull.model, (pct) => {
    if (pct === null || pct === last) return;
    last = pct;
    note(`AI coach: downloading ${pull.model} (${pct}%)`);
  }).then(() => { coachNote = null; refreshTray(); })
    .catch((err) => note(`AI coach: download failed (${err.message})`, () => downloadModel(pull)));
}

/** OpenFit → Check AI coach setup…: asks again (even after skipping), then returns to the dashboard. */
async function recheckCoach(win) {
  if (connectionMode !== "local" || !server?.dir) return;
  writeConfig({ ...readConfig(), coachSkipped: false });
  showWindow(win);
  await loadSetupUi(win);
  status(win, "Checking the AI coach…");
  const pull = await prepareCoach(win, server.dir, true);
  if (pull) downloadModel(pull);
  else if (!coachNote) await message(win, "ok", "The AI coach is ready", "Ollama is running and its model is downloaded.", [{ id: "ok", label: "Back to OpenFit", kind: "primary" }]);
  void win.loadURL(`${server.url}/desktop`).catch(() => {});
}

async function configureMacHost(win) {
  const cfg = readConfig();
  const bundle = bundledDir(app);
  let dir = process.env.OPENFIT_DIR || cfg.openfitDir || (app.isPackaged ? path.join(app.getPath("userData"), "host") : path.resolve(__dirname, ".."));
  let resume = startHidden && !!cfg.openfitDir;
  for (;;) {
    const fresh = !fs.existsSync(path.join(dir, ".env"));
    const choice = resume && !fresh && !setupProblem(dir)
      ? { action: "start", share: cfg.shareNetwork === true }
      : await ask(win, { screen: "host", folder: dir, fresh, share: cfg.shareNetwork === true, bundled: !!bundle });
    resume = false;
    if (choice.action === "back") return false;
    if (choice.action === "existing") { const picked = await pickExistingDir(win); if (picked) dir = picked; continue; }
    if (choice.action === "quit") { app.quit(); return false; }
    try {
      status(win, "Preparing OpenFit on your Mac…", "Installing the local app and applying database updates. Your existing records stay in place.");
      if (!isOpenFitDir(dir)) {
        if (!bundle) throw new Error("Choose an existing OpenFit folder, or install the packaged Mac app.");
        if (!isEmptyDir(dir)) throw new Error("The host folder is not empty. Choose an existing OpenFit folder instead.");
        installFiles(bundle, dir);
      } else if (updateAvailable(bundle, dir)) {
        const action = await message(win, "warning", "Update local OpenFit?", "Close any other OpenFit server using this folder first. Updating preserves your database and settings.", [
          { id: "update", label: "Update", kind: "primary" }, { id: "skip", label: "Use existing version", kind: "quiet" },
        ]);
        if (action === "update") installFiles(bundle, dir);
      }
      const problem = setupProblem(dir);
      if (problem) throw new Error(`OpenFit ${problem}. In this folder, run npm ci and npm run build first.`);
      createEnvironment(dir, choice.passcode);
      fitCoachModel(dir);
      if (choice.share && !hostEnvironment(dir).APP_PASSCODE) throw new Error("Set APP_PASSCODE in this folder's .env before sharing with other devices.");
      await prepareDatabase(dir);
      if (choice.share) {
        // Phones need HTTPS for the camera and to install the app; re-issued when this Mac's address changes.
        status(win, "Preparing HTTPS…", "Creating this Mac's certificates for your phone.");
        try { await ensureCertificates(dir); }
        catch (err) {
          await message(win, "warning", "Couldn't create HTTPS certificates", `${err.message}. Sharing will use unencrypted HTTP.`, [{ id: "ok", label: "Continue", kind: "primary" }]);
        }
      }
      status(win, "Starting your Mac host…", choice.share ? "Other devices can connect while this Mac is awake." : "Your database runs privately on this Mac.");
      server = { ...(await startMacHost(dir, !!choice.share)), dir };
      writeConfig({ ...readConfig(), mode: "local", openfitDir: dir, shareNetwork: !!choice.share });
      trustOwnCertificate(dir, server.url);
      server.coachPull = await prepareCoach(win, dir, !startHidden);
      return true;
    } catch (err) {
      await message(win, "error", "Couldn't start the Mac host", err.message, [{ id: "back", label: "Back to setup", kind: "primary" }], err.log?.join("\n"));
    }
  }
}

async function main() {
  const win = createWindow();
  createAppMenu(win);
  // Only the Mac app offers a choice of host; Windows always runs OpenFit itself.
  const offerModes = process.platform === "darwin";
  let resume = startHidden;
  for (;;) {
    const choice = !offerModes ? { action: "local" } : resume ? { action: readConfig().mode || "local" } : await ask(win, { screen: "mode", mode: readConfig().mode, address: readConfig().remoteUrl });
    resume = false;
    if (choice.action === "quit") return app.quit();
    connectionMode = choice.action === "remote" ? "remote" : "local";
    if (connectionMode === "remote") {
      if (!(await connectRemote(win))) continue;
    } else if (process.platform === "darwin") {
      if (!(await configureMacHost(win))) continue;
    } else {
      const found = await resolveOpenFitDir(win);
      if (!found) return app.quit();
      const { dir } = found;
      const update = await maybeUpdate(win, dir);
      const proTraining = update.updated ? update.proTraining : found.proTraining;
      if (!(await ensureReady(win, dir, found.installed || update.updated, proTraining))) return app.quit();
      status(win, "Starting OpenFit…", "Your phone can connect as soon as it's running.");
      try { server = process.platform === "win32" ? await startPhoneServer(dir) : await startServer(dir); }
      catch (err) { return fail(win, "OpenFit couldn't start", err.message, (err.log ?? []).slice(-12).join("\n")); }
      trustOwnCertificate(dir, server.url);
      writeConfig({ ...readConfig(), mode: "local" });
    }
    break;
  }
  server.child?.on("exit", (code) => {
    if (!quitting) void fail(win, "The OpenFit server stopped unexpectedly", `Exit code ${code}.`, server.log.slice(-12).join("\n"));
  });
  lockNavigation(win, server.url);
  createTray(win);
  if (server.coachPull) downloadModel(server.coachPull);
  // Keep "Start at login" pointing at this copy of the app if it was moved.
  if (process.platform === "darwin" && loginAgentEnabled()) setLoginAgent(true, loginProgram());
  win.setTitle(connectionMode === "remote" ? `OpenFit · PC ${new URL(server.url).host}` : "OpenFit · Mac host");
  let recovering = false;
  win.webContents.on("did-fail-load", async (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3 || recovering || quitting) return;
    recovering = true;
    await loadSetupUi(win);
    const action = await message(win, "warning", "OpenFit is unreachable", "Check that the host computer is awake and connected to your network. Reconnect when it is available, or choose another connection.", [
      { id: "retry", label: "Reconnect", kind: "primary" }, { id: "settings", label: "Connection settings" },
    ], description);
    recovering = false;
    if (action === "settings") restartConnection();
    else void win.loadURL(`${server.url}/desktop`).catch(() => {});
  });
  maybeScreenshot(win);
  const range = process.env.OPENFIT_RANGE ? `?range=${encodeURIComponent(process.env.OPENFIT_RANGE)}` : "";
  await win.loadURL(`${server.url}/desktop${range}`).catch(() => {});
}

/** Stops the server this app started (one that was already running is left alone). */
function stopServer() {
  quitting = true;
  stopSetup();
  stopTree(server?.child);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Opening OpenFit again (its shortcut) brings back the window, even from the tray.
  app.on("second-instance", () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) showWindow(win);
  });
  app.whenReady().then(main).catch((err) => {
    if (activeWindow && !activeWindow.isDestroyed()) void fail(activeWindow, "OpenFit couldn't open", err.message);
    else app.quit();
  });
  app.on("activate", () => { if (activeWindow && !activeWindow.isDestroyed()) showWindow(activeWindow); });
  // Closing the window hides it while the tray icon exists (see createWindow); before that (setup
  // cancelled, an error) closing it quits.
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", stopServer);
}
