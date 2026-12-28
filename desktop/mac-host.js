// macOS host lifecycle. Code and dependencies come from the app; personal data lives in a writable folder.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { waitForServer, stopTree } = require('./server');

const setupProcesses = new Set();
function stopSetup() { for (const child of setupProcesses) stopTree(child); }

function runNode(dir, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: dir, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    setupProcesses.add(child);
    child.once('exit', () => setupProcesses.delete(child));
    child.once('error', () => setupProcesses.delete(child));
    let log = '';
    const keep = (chunk) => { log = (log + chunk).slice(-12000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(log || `Setup exited with code ${code}.`)));
  });
}

function hostEnvironment(dir) {
  const file = path.join(dir, '.env');
  // Node's parser handles quoted passcodes and comments exactly as the server does.
  return fs.existsSync(file) ? require('node:util').parseEnv(fs.readFileSync(file, 'utf8')) : {};
}

function createEnvironment(dir, passcode) {
  if (fs.existsSync(path.join(dir, '.env'))) return;
  if (typeof passcode !== 'string' || passcode.length < 8 || /[\r\n\0"'`#\\]/.test(passcode)) {
    throw new Error('Use at least 8 characters without quotes, #, backslashes or line breaks.');
  }
  const template = fs.readFileSync(path.join(dir, '.env.example'), 'utf8');
  // A replacement function, not a string: "$$" or "$&" in a passcode must be written as typed.
  fs.writeFileSync(path.join(dir, '.env'), template.replace('APP_PASSCODE=""', () => `APP_PASSCODE="${passcode}"`), { mode: 0o600, flag: 'wx' });
}

/** True when something on this Mac already accepts connections on `port`. */
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port, timeout: 1000 });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
  });
}

// "Start at login" as a LaunchAgent: unlike Electron's login item it can pass --hidden, so the
// host resumes in the menu bar instead of waiting at the setup screen.
const LOGIN_AGENT = () => path.join(os.homedir(), 'Library/LaunchAgents/app.openfit.desktop.plist');
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const loginAgentPlist = (...program) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>app.openfit.desktop</string>
  <key>ProgramArguments</key>
  <array>
${[...program, '--hidden'].map((arg) => `    <string>${xml(arg)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key>
  <true/>
</dict>
</plist>
`;
const loginAgentEnabled = () => fs.existsSync(LOGIN_AGENT());
/** `program`: the app's executable, plus the app folder when run from source. */
function setLoginAgent(enabled, program) {
  if (!enabled) return fs.rmSync(LOGIN_AGENT(), { force: true });
  fs.mkdirSync(path.dirname(LOGIN_AGENT()), { recursive: true });
  fs.writeFileSync(LOGIN_AGENT(), loginAgentPlist(...program));
}

async function prepareDatabase(dir) {
  const env = { ...hostEnvironment(dir), DATABASE_URL: hostEnvironment(dir).DATABASE_URL || 'file:./openfit.db' };
  // Prisma 6's CLI cannot parse the single-line P1003 response from this schema engine
  // for a missing SQLite file. Creating an empty file lets migrate deploy initialize it.
  if (!env.DATABASE_URL.startsWith('file:')) throw new Error('OpenFit requires a SQLite file database.');
  const database = path.resolve(dir, 'prisma', env.DATABASE_URL.slice(5).split('?')[0]);
  fs.mkdirSync(path.dirname(database), { recursive: true });
  if (!fs.existsSync(database)) fs.closeSync(fs.openSync(database, 'wx', 0o600));
  // Resolve explicitly: generated Prisma clients may retain the build machine's schema path.
  env.DATABASE_URL = `file:${database}`;
  await runNode(dir, [path.join(dir, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'], env);
  await runNode(dir, [path.join(dir, 'prisma/seed.mjs')], env);
}

async function startMacHost(dir, share = false) {
  const env = hostEnvironment(dir);
  env.DATABASE_URL = `file:${path.resolve(dir, 'prisma', (env.DATABASE_URL || 'file:./openfit.db').slice(5).split('?')[0])}`;
  if (share && !env.APP_PASSCODE) throw new Error('Set APP_PASSCODE in your OpenFit .env before allowing other devices to connect.');
  const tls = fs.existsSync(path.join(dir, 'certs/key.pem')) && fs.existsSync(path.join(dir, 'certs/cert.pem'));
  // TLS server.mjs binds all interfaces; use it only when sharing is explicitly enabled.
  const secure = share && tls;
  const port = secure ? 3443 : 3000;
  const protocol = secure ? 'https' : 'http';
  // Otherwise the readiness check could succeed against the other server while ours fails to bind.
  if (await portInUse(port)) throw new Error(`Port ${port} is already in use, possibly by another OpenFit server. Quit that program, then start the Mac host again.`);
  const phoneUrls = share ? [...new Set(Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && !i.internal && i.family === 'IPv4').map((i) => i.address))]
    .map((ip) => ({ url: `${protocol}://${ip}:${port}`, label: 'Mac network address' })) : [];
  const args = secure ? [path.join(dir, 'server.mjs')] : [path.join(dir, 'node_modules/next/dist/bin/next'), 'start', '-H', share ? '0.0.0.0' : '127.0.0.1', '-p', String(port)];
  const log = [];
  const child = spawn(process.execPath, args, {
    cwd: dir, detached: true,
    env: { ...process.env, ...env, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'production', PORT: String(port), OPENFIT_ADDRESSES: phoneUrls.map((p) => `${p.url}|${p.label}`).join(';') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.openfitProcessGroup = true;
  const keep = (chunk) => { log.push(...String(chunk).split(/\r?\n/).filter(Boolean)); if (log.length > 60) log.splice(0, log.length - 60); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  const url = `${protocol}://127.0.0.1:${port}`;
  try { await waitForServer(`${url}/manifest.webmanifest`, child); }
  catch (err) { stopTree(child); err.log = log; throw err; }
  return { child, url, phoneUrls, log };
}
module.exports = {
  createEnvironment, prepareDatabase, startMacHost, hostEnvironment, stopSetup, portInUse, loginAgentPlist, loginAgentEnabled, setLoginAgent,
};
