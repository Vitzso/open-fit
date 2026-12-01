// SH-003 and SH-008: signals that need the app's answer, so they run after it has responded.
import { prune } from "../state.mjs";

/** Path guessing: many 403/404 answers in a short time. @type {import("../engine.mjs").ResponseSignal} */
export function notFoundBurst(req, status, visitor, cfg) {
  if (status !== 403 && status !== 404) return [];
  visitor.notFound.push(req.now);
  const recent = prune(visitor.notFound, req.now, cfg.notFoundWindow * 1000).length;
  return recent >= cfg.notFoundBurst && recent % cfg.notFoundBurst === 0
    ? [{ id: "SH-003", points: 30, reason: `${recent} not-found answers in ${cfg.notFoundWindow}s` }]
    : [];
}

/** Passcode guessing: repeated failed logins (OpenFit answers 401, then 429 when it locks). @type {import("../engine.mjs").ResponseSignal} */
export function failedLogins(req, status, visitor, cfg) {
  if (req.method !== "POST" || !cfg.loginPaths.includes(req.path) || (status !== 401 && status !== 429)) return [];
  visitor.failedLogins.push(req.now);
  const recent = prune(visitor.failedLogins, req.now, 5 * 60 * 1000).length;
  return recent >= cfg.failedLoginBurst && recent % cfg.failedLoginBurst === 0
    ? [{ id: "SH-008", points: 30, reason: `${recent} failed logins in 5 minutes` }]
    : [];
}
