// Plugs Shield into a plain Node (req, res) handler, as used by server.mjs.
//
//   const shield = createShield(process.env);
//   createServer(opts, shield.wrap((req, res) => handle(req, res)));

/** @typedef {import("node:http").IncomingMessage} Req @typedef {import("node:http").ServerResponse} Res */

/** Robots.txt for a private app: keep every crawler out, and list the trap routes (only attack tools visit them). @param {string[]} traps */
export function robotsTxt(traps) {
  return ["User-agent: *", "Disallow: /", ...traps.map((t) => `Disallow: ${t}`), ""].join("\n");
}

/**
 * Framework-neutral request info. The client IP is the connection's own address:
 * nothing sits in front of OpenFit's server, so X-Forwarded-For is never trusted.
 * @param {Req} req
 */
export function requestInfo(req) {
  const url = req.url ?? "/";
  const q = url.indexOf("?");
  /** @type {Record<string, string>} */
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
  return {
    ip: req.socket?.remoteAddress ?? "unknown",
    method: (req.method ?? "GET").toUpperCase(),
    path: q === -1 ? url : url.slice(0, q),
    query: q === -1 ? "" : url.slice(q + 1),
    headers,
  };
}

/**
 * Wrap a request handler: answer robots.txt, refuse throttled/blocked visitors when enforcing,
 * and report the app's status back to the engine once the response is sent.
 * @param {import("./engine.mjs").ShieldEngine} engine
 * @param {(req: Req, res: Res) => unknown} handler
 */
export function wrapHandler(engine, handler) {
  return (/** @type {Req} */ req, /** @type {Res} */ res) => {
    const info = requestInfo(req);
    if (info.method === "GET" && info.path === "/robots.txt" && engine.config.mode !== "off") {
      res.writeHead(200, { "Content-Type": "text/plain" }).end(robotsTxt(engine.config.trapPaths));
      return;
    }
    const decision = engine.inspect(info);
    if (decision.enforced && decision.action === "block") {
      res.writeHead(403, { "Content-Type": "text/plain" }).end("Forbidden.\n");
      return;
    }
    if (decision.enforced && decision.action === "throttle") {
      res.writeHead(429, { "Content-Type": "text/plain", "Retry-After": "60" }).end("Too many requests. Please slow down.\n");
      return;
    }
    res.once("finish", () => engine.observe(info, res.statusCode));
    return handler(req, res);
  };
}
