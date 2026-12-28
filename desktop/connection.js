// Connection validation is shared by the setup screen, navigation guard and tests.
const http = require('node:http');
const https = require('node:https');
const { X509Certificate } = require('node:crypto');

function serverOrigin(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('Enter the OpenFit address shown on your PC.');
  const value = raw.trim();
  if (!/^https?:\/\//i.test(value)) throw new Error('Include https:// or http:// and the port shown on your PC.');
  let url;
  try { url = new URL(value); } catch { throw new Error('That address is not valid.'); }
  if (url.username || url.password || url.search || url.hash || !['/', '/desktop', '/desktop/'].includes(url.pathname)) {
    throw new Error('Use the server address only, for example https://192.168.1.20:3443.');
  }
  return url.origin;
}

function isOwnUrl(candidate, base, local = false) {
  try {
    const url = new URL(candidate);
    const origin = new URL(base);
    if (url.username || url.password) return false;
    if (url.origin === origin.origin) return true;
    return local && ['localhost', '127.0.0.1'].includes(origin.hostname) &&
      ['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol === origin.protocol && url.port === origin.port;
  } catch { return false; }
}

const fingerprint = (pem) => new X509Certificate(pem).fingerprint256;

// This unauthenticated probe never sends cookies or passcodes and never follows redirects.
// An untrusted TLS certificate is returned for explicit confirmation before any app page is loaded.
function probeServer(raw, timeout = 8000) {
  const origin = serverOrigin(raw);
  return new Promise((resolve, reject) => {
    const req = (origin.startsWith('https:') ? https : http).get(`${origin}/manifest.webmanifest`, { rejectUnauthorized: false }, (res) => {
      const socket = res.socket;
      const cert = socket.getPeerCertificate?.();
      const tls = origin.startsWith('https:') ? {
        trusted: socket.authorized === true,
        fingerprint: cert?.raw ? fingerprint(cert.raw) : null,
      } : null;
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 65536) req.destroy(new Error('The server returned an unexpected response.'));
      });
      res.on('end', () => {
        try {
          if (res.statusCode !== 200 || JSON.parse(body).name !== 'OpenFit') throw new Error();
          resolve({ origin, tls });
        } catch { reject(new Error('This address did not respond as an OpenFit server. Check its address and port.')); }
      });
      res.on('error', reject);
    });
    const timer = setTimeout(() => req.destroy(new Error('Connection timed out. Check that the PC is awake, OpenFit is running, and both computers share Wi-Fi or a VPN.')), timeout);
    req.on('close', () => clearTimeout(timer));
    req.on('error', reject);
  });
}
module.exports = { serverOrigin, isOwnUrl, fingerprint, probeServer };
