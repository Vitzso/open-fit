// SH-005: request speed no person tapping a phone can reach.
import { prune } from "../state.mjs";

/** @type {import("../engine.mjs").Signal} */
export function requestRate(req, visitor, cfg) {
  const recent = prune(visitor.requests, req.now, cfg.rateLimitWindow * 1000).length;
  return recent > cfg.rateLimitRequests
    ? [{ id: "SH-005", points: 20, reason: `${recent} requests in ${cfg.rateLimitWindow}s` }]
    : [];
}
