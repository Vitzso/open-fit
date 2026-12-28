// What a Mac host needs besides the bundled app: Ollama and its model for the AI coach, and HTTPS
// certificates for phones. The macOS counterpart of launcher/setup/ollama.ps1 and make-certs.ps1.
// Apps opened from Finder get a minimal PATH, so programs are looked up at their install paths.
const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { hostEnvironment } = require('./mac-host');

const OLLAMA_APPS = ['/Applications/Ollama.app', path.join(os.homedir(), 'Applications/Ollama.app')];
const OLLAMA_CLIS = ['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama'];
const BREWS = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'];
const DEFAULT_OLLAMA = 'http://127.0.0.1:11434';
const DEFAULT_MODEL = 'gemma4:latest';
const OLLAMA_CASK = 'ollama-app';
const RENEW_DAYS = 30;

const firstExisting = (paths) => paths.find((p) => fs.existsSync(p)) ?? null;
const findOllama = ({ apps = OLLAMA_APPS, clis = OLLAMA_CLIS } = {}) => ({ app: firstExisting(apps), cli: firstExisting(clis) });
const findBrew = (brews = BREWS) => firstExisting(brews);

/** The coach's Ollama server and model from the host's .env; only a local server is ours to install. */
function coachSettings(dir) {
  const env = hostEnvironment(dir);
  const baseUrl = (env.OLLAMA_BASE_URL || DEFAULT_OLLAMA).replace(/\/+$/, '');
  let local = false;
  try { local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname); } catch {}
  return { baseUrl, model: env.OLLAMA_MODEL || DEFAULT_MODEL, local };
}

function getJson(url, timeout = 3000) {
  return new Promise((resolve) => {
    const req = (url.startsWith('https:') ? https : http).get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(res.statusCode === 200 ? JSON.parse(body) : null); } catch { resolve(null); } });
    });
    req.setTimeout(timeout, () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

const ollamaVersion = async (baseUrl) => (await getJson(`${baseUrl}/api/version`))?.version ?? null;
// "gemma4" means "gemma4:latest", as in Ollama itself.
const matchesModel = (names, model) => names.includes(model) || names.includes(model.includes(':') ? model : `${model}:latest`);
async function modelInstalled(baseUrl, model) {
  const tags = await getJson(`${baseUrl}/api/tags`);
  return matchesModel((tags?.models ?? []).map((m) => m.name), model);
}

// The largest gemma4 that runs in this much memory (GiB of RAM, most first). The default needs about
// 8.8 GiB free, so it never loads on an 8 GB Mac; Ollama's -qat builds keep quality at a smaller size.
const MODEL_TIERS = [[16, DEFAULT_MODEL], [12, 'gemma4:e4b-it-qat'], [0, 'gemma4:e2b-it-qat']];
const modelForMemory = (bytes = os.totalmem()) => MODEL_TIERS.find(([gib]) => bytes >= gib * 1024 ** 3)[1];

/**
 * Swaps the default model in the host's .env for one that fits this Mac's memory. A model chosen on
 * purpose (in .env, or in Settings, which wins over .env) is left alone. Returns { from, to } or null.
 */
function fitCoachModel(dir, bytes = os.totalmem()) {
  const file = path.join(dir, '.env');
  const current = hostEnvironment(dir).OLLAMA_MODEL || DEFAULT_MODEL;
  const fit = modelForMemory(bytes);
  if (current !== DEFAULT_MODEL || fit === DEFAULT_MODEL || !fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const line = `OLLAMA_MODEL="${fit}"`;
  fs.writeFileSync(file, /^OLLAMA_MODEL=.*$/m.test(text) ? text.replace(/^OLLAMA_MODEL=.*$/m, () => line) : `${text.replace(/\n?$/, '\n')}${line}\n`);
  return { from: current, to: fit };
}

/** Everything the coach needs, as found on this Mac right now. */
async function checkCoach(dir) {
  const settings = coachSettings(dir);
  const version = await ollamaVersion(settings.baseUrl);
  return {
    ...settings, ...findOllama(), brew: findBrew(), running: version !== null, version,
    hasModel: version !== null && await modelInstalled(settings.baseUrl, settings.model),
  };
}

/** Starts the Ollama app (or `ollama serve`) unless it already answers. Resolves true once it does. */
async function startOllama({ app, cli }, baseUrl, waitMs = 30000) {
  if (await ollamaVersion(baseUrl)) return true;
  // By path, not name: a just-installed app isn't registered with Launch Services yet.
  if (app) spawn('/usr/bin/open', ['-g', app], { stdio: 'ignore' }).on('error', () => {});
  else if (cli) spawn(cli, ['serve'], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  else return false;
  for (const end = Date.now() + waitMs; Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await ollamaVersion(baseUrl)) return true;
  }
  return false;
}

/** Installs the Ollama app with Homebrew. Rejects with the end of brew's output when it fails. */
function installOllama(brew) {
  return new Promise((resolve, reject) => {
    const child = spawn(brew, ['install', '--cask', OLLAMA_CASK], {
      env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1', PATH: `${path.dirname(brew)}:/usr/bin:/bin:/usr/sbin:/sbin` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    const keep = (c) => { log = (log + c).slice(-8000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(Object.assign(new Error('Homebrew could not install Ollama.'), { log: log.trim().split('\n').slice(-12) })));
  });
}

/** Downloads a model through Ollama's API, calling onProgress(percent or null, status) as it goes. */
function pullModel(baseUrl, model, onProgress) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${baseUrl}/api/pull`);
    const req = (url.protocol === 'https:' ? https : http).request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Ollama answered ${res.statusCode} to the model download.`)); }
      let pending = '';
      let done = false;
      const line = (text) => {
        if (!text.trim()) return;
        let msg;
        try { msg = JSON.parse(text); } catch { return; }
        if (msg.error) { done = true; req.destroy(); return reject(new Error(msg.error)); }
        if (msg.status === 'success') { done = true; return resolve(); }
        onProgress(msg.total ? Math.floor((msg.completed ?? 0) * 100 / msg.total) : null, msg.status ?? '');
      };
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        pending += chunk;
        const lines = pending.split('\n');
        pending = lines.pop();
        lines.forEach(line);
      });
      res.on('end', () => { line(pending); if (!done) reject(new Error('The model download stopped before it finished.')); });
    });
    req.on('error', reject);
    req.end(JSON.stringify({ model, stream: true }));
  });
}

// ── HTTPS certificates, laid out like make-certs.ps1 so phones keep trusting the same CA ──

/** This Mac's addresses for other devices: IPv4 on every active non-loopback interface (LAN and VPN). */
const macAddresses = () => [...new Set(Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && !i.internal && i.family === 'IPv4' && !i.address.startsWith('169.254.')).map((i) => i.address))];
const localName = (hostname = os.hostname()) => hostname.toLowerCase().replace(/\.local$/, '').replace(/[^a-z0-9-]/g, '-');
const sanFor = (addresses, hostname) => [...new Set(['DNS:localhost', `DNS:${localName(hostname)}.local`, 'IP:127.0.0.1',
  ...addresses.map((a) => (net.isIP(a) ? `IP:${a}` : `DNS:${a}`))])];

/** Why certs/ needs (re)issuing for these addresses, or null when it is fine. "missing" when there is nothing yet. */
function certProblem(dir, addresses, hostname) {
  const file = (f) => path.join(dir, 'certs', f);
  const has = (f) => fs.existsSync(file(f));
  if (!has('cert.pem') && !has('key.pem')) return 'missing';
  if (has('rootCA.pem') !== has('rootCA-key.pem')) return 'the certificate authority files are incomplete';
  if (!has('cert.pem') || !has('key.pem')) return 'the certificate or its key is missing';
  let cert;
  try {
    cert = new crypto.X509Certificate(fs.readFileSync(file('cert.pem')));
    if (!cert.checkPrivateKey(crypto.createPrivateKey(fs.readFileSync(file('key.pem'))))) return "key.pem doesn't belong to cert.pem";
  } catch { return 'the certificate files cannot be read'; }
  if (Date.parse(cert.validTo) - Date.now() < RENEW_DAYS * 86400000) return `the certificate expires within ${RENEW_DAYS} days`;
  if (has('rootCA.pem')) {
    try { if (!cert.verify(new crypto.X509Certificate(fs.readFileSync(file('rootCA.pem'))).publicKey)) return "the certificate isn't signed by this Mac's certificate authority"; }
    catch { return 'rootCA.pem cannot be read'; }
  }
  const covered = (cert.subjectAltName ?? '').split(', ').map((s) => s.replace(/^IP Address:/, 'IP:'));
  const missing = sanFor(addresses, hostname ?? os.hostname()).filter((s) => !covered.includes(s));
  return missing.length ? `the certificate doesn't cover ${missing.map((s) => s.slice(s.indexOf(':') + 1)).join(', ')}` : null;
}

const run = (cmd, args, cwd) => new Promise((resolve, reject) => {
  execFile(cmd, args, { cwd }, (err, _stdout, stderr) => err ? reject(new Error(`${path.basename(cmd)} ${args[0]}: ${stderr.trim() || err.message}`)) : resolve());
});

/**
 * Makes sure certs/ holds a server certificate for these addresses, signed by this Mac's OpenFit CA
 * (created on first use, then reused so phones that trust it keep working). Returns true when it wrote files.
 */
async function ensureCertificates(dir, { addresses = macAddresses(), hostname = os.hostname(), openssl = '/usr/bin/openssl' } = {}) {
  if (!certProblem(dir, addresses, hostname)) return false;
  const certs = path.join(dir, 'certs');
  const caCrt = path.join(certs, 'rootCA.pem');
  const caKey = path.join(certs, 'rootCA-key.pem');
  let makeCa = !fs.existsSync(caCrt) || !fs.existsSync(caKey);
  if (!makeCa) {
    try { makeCa = Date.parse(new crypto.X509Certificate(fs.readFileSync(caCrt)).validTo) < Date.now(); } catch { makeCa = true; }
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'openfit-certs-'));
  try {
    const name = localName(hostname);
    if (makeCa) {
      fs.writeFileSync(path.join(tmp, 'ca.cnf'), [
        '[req]', 'distinguished_name = dn', 'prompt = no', 'x509_extensions = v3_ca',
        '[dn]', `CN = OpenFit Local CA (${name})`, 'O = OpenFit (self-hosted)',
        '[v3_ca]', 'basicConstraints = critical, CA:TRUE, pathlen:0', 'keyUsage = critical, keyCertSign, cRLSign', 'subjectKeyIdentifier = hash', '',
      ].join('\n'));
      await run(openssl, ['req', '-x509', '-new', '-newkey', 'rsa:3072', '-nodes', '-sha256', '-days', '3650',
        '-keyout', 'rootCA-key.pem', '-out', 'rootCA.pem', '-config', 'ca.cnf'], tmp);
    } else {
      fs.copyFileSync(caCrt, path.join(tmp, 'rootCA.pem'));
      fs.copyFileSync(caKey, path.join(tmp, 'rootCA-key.pem'));
    }
    // iOS requires SAN entries, the serverAuth usage and at most 825 days of validity.
    fs.writeFileSync(path.join(tmp, 'srv.cnf'), [
      '[req]', 'distinguished_name = dn', 'prompt = no', '[dn]', `CN = OpenFit (${addresses[0] ?? 'localhost'})`,
      '[v3_srv]', 'basicConstraints = critical, CA:FALSE', 'keyUsage = critical, digitalSignature, keyEncipherment',
      'extendedKeyUsage = serverAuth', `subjectAltName = ${sanFor(addresses, hostname).join(', ')}`,
      'authorityKeyIdentifier = keyid', 'subjectKeyIdentifier = hash', '',
    ].join('\n'));
    await run(openssl, ['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'srv.csr', '-config', 'srv.cnf'], tmp);
    await run(openssl, ['x509', '-req', '-in', 'srv.csr', '-CA', 'rootCA.pem', '-CAkey', 'rootCA-key.pem', '-CAcreateserial', '-CAserial', 'ca.srl',
      '-out', 'cert.pem', '-days', '800', '-sha256', '-extfile', 'srv.cnf', '-extensions', 'v3_srv'], tmp);
    await run(openssl, ['verify', '-CAfile', 'rootCA.pem', 'cert.pem'], tmp);
    // Everything worked: put the files in place, keys readable only by this user.
    fs.mkdirSync(certs, { recursive: true, mode: 0o700 });
    const files = makeCa ? ['rootCA.pem', 'rootCA-key.pem', 'cert.pem', 'key.pem'] : ['cert.pem', 'key.pem'];
    for (const f of files) {
      fs.copyFileSync(path.join(tmp, f), path.join(certs, f));
      fs.chmodSync(path.join(certs, f), f.includes('key') ? 0o600 : 0o644);
    }
    return true;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = {
  certProblem, checkCoach, coachSettings, ensureCertificates, findBrew, findOllama, fitCoachModel, installOllama,
  macAddresses, matchesModel, modelForMemory, modelInstalled, ollamaVersion, pullModel, startOllama,
};
