// SH-006 trap routes and SH-007 canary keys: nobody honest ever touches these.
import { requestText } from "./text.mjs";

/** @type {import("../engine.mjs").Signal} */
export function trapRoute(req, _visitor, cfg) {
  const path = req.path.toLowerCase();
  const trap = cfg.trapPaths.find((t) => path.startsWith(t.toLowerCase()));
  return trap ? [{ id: "SH-006", points: 100, reason: `touched trap route ${trap}`, instantBlock: true }] : [];
}

/** @type {import("../engine.mjs").Signal} */
export function canaryToken(req, _visitor, cfg) {
  if (!cfg.canaryTokens.length) return [];
  const haystack = `${requestText(req)} ${Object.values(req.headers).join(" ")}`.toLowerCase();
  const used = cfg.canaryTokens.some((t) => haystack.includes(t.toLowerCase()));
  return used ? [{ id: "SH-007", points: 100, reason: "a planted canary key was used", instantBlock: true }] : [];
}
