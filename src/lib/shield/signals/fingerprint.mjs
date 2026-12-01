// SH-001: default signatures of the scanners that AI attack platforms (ARTEX and similar) drive.

const SCANNER_AGENTS = [
  "sqlmap", "nikto", "nuclei", "nmap", "masscan", "zgrab", "ffuf", "fuzz faster", "gobuster", "dirbuster",
  "dirsearch", "feroxbuster", "wfuzz", "acunetix", "nessus", "openvas", "burp", "zaproxy", "owasp zap",
  "dalfox", "whatweb", "arachni", "w3af", "skipfish", "commix", "wpscan", "projectdiscovery", "hydra",
];
const SCANNER_HEADERS = ["x-scanner", "acunetix-product", "x-wipp"];

/** @type {import("../engine.mjs").Signal} */
export function scannerFingerprint(req) {
  const agent = (req.headers["user-agent"] ?? "").toLowerCase();
  const name = SCANNER_AGENTS.find((s) => agent.includes(s));
  if (name) return [{ id: "SH-001", points: 60, reason: `user agent names the scanner '${name}'` }];
  const header = SCANNER_HEADERS.find((h) => h in req.headers);
  return header ? [{ id: "SH-001", points: 60, reason: `scanner header '${header}'` }] : [];
}
