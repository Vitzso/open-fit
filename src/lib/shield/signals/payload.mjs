// SH-002: classic attack strings in the URL. (Bodies are left to the app: reading them here
// would consume the stream before Next.js sees it.)
import { requestText } from "./text.mjs";

/** @type {[string, RegExp][]} */
const PAYLOADS = [
  ["SQL injection", /union(\s|\/\*.*?\*\/)+(all\s+)?select|\bor\s+['"]?1['"]?\s*=\s*['"]?1|'\s*or\s*'|sleep\s*\(\s*\d|benchmark\s*\(|information_schema|;\s*drop\s+table|waitfor\s+delay|pg_sleep/],
  ["cross-site scripting", /<\s*script|javascript\s*:|\bon(error|load|mouseover|focus)\s*=|<\s*svg[^>]*on\w+\s*=/],
  ["path traversal", /\.\.\/|\.\.\\|\/etc\/(passwd|shadow)|\bwin\.ini\b|\/proc\/self\//],
  ["template or log4j injection", /\{\{\s*\d+\s*[*+]\s*\d+\s*\}\}|\$\{\s*(jndi|\d+\s*\*)|<%=/],
  ["command injection", /[;|&`]\s*(cat|id|whoami|uname|curl|wget|nc|bash|sh)\b(\s|$)|\$\(\s*(id|whoami|cat)/],
  ["cloud metadata request (SSRF)", /169\.254\.169\.254|metadata\.google\.internal|\/latest\/meta-data/],
];

/** @type {import("../engine.mjs").Signal} */
export function attackPayload(req) {
  const text = requestText(req);
  return PAYLOADS.filter(([, rx]) => rx.test(text))
    .slice(0, 3)
    .map(([label]) => ({ id: "SH-002", points: 40, reason: `${label} pattern in the URL` }));
}
