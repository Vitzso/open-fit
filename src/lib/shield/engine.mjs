// The Shield engine: runs the signals, keeps each visitor's score and decides
// allow / throttle / block. Framework-neutral; the Node adapter feeds it requests.
import { decayedScore, VisitorStore } from "./state.mjs";
import { REQUEST_SIGNALS, RESPONSE_SIGNALS } from "./signals/index.mjs";

/**
 * @typedef {object} RequestInfo
 * @property {string} ip
 * @property {string} method
 * @property {string} path
 * @property {string} query
 * @property {Record<string, string>} headers   lower-case names
 * @property {number} now                      ms timestamp
 * @typedef {{ id: string, points: number, reason: string, instantBlock?: boolean }} Hit
 * @typedef {(req: RequestInfo, visitor: import("./state.mjs").Visitor, cfg: import("./config.mjs").ShieldConfig) => Hit[]} Signal
 * @typedef {(req: RequestInfo, status: number, visitor: import("./state.mjs").Visitor, cfg: import("./config.mjs").ShieldConfig) => Hit[]} ResponseSignal
 * @typedef {{ action: "allow" | "throttle" | "block", score: number, hits: Hit[], enforced: boolean }} Decision
 */

const LEVEL = { allow: 0, throttle: 1, block: 2 };

export class ShieldEngine {
  /**
   * @param {import("./config.mjs").ShieldConfig} config
   * @param {((a: import("./alerts.mjs").Alert) => void)[]} alertSinks
   * @param {() => number} [clock]
   */
  constructor(config, alertSinks, clock = Date.now) {
    this.config = config;
    this.alertSinks = alertSinks;
    this.clock = clock;
    this.store = new VisitorStore();
  }

  /** Score a request before the app sees it. @param {Omit<RequestInfo, "now">} raw @returns {Decision} */
  inspect(raw) {
    const req = { ...raw, now: this.clock() };
    if (this.isExempt(req.ip)) return { action: "allow", score: 0, hits: [], enforced: false };
    const visitor = this.store.get(req.ip, req.now);
    visitor.requests.push(req.now);
    if (visitor.blockedUntil > req.now) {
      return this.finish(req, visitor, { action: "block", score: Math.round(visitor.score), hits: [], enforced: true });
    }
    const hits = REQUEST_SIGNALS.flatMap((signal) => signal(req, visitor, this.config));
    return this.finish(req, visitor, this.score(req, visitor, hits));
  }

  /** Feed back the app's status; may raise the score for the visitor's next requests. @param {Omit<RequestInfo, "now">} raw @param {number} status */
  observe(raw, status) {
    const req = { ...raw, now: this.clock() };
    if (this.isExempt(req.ip)) return null;
    const visitor = this.store.get(req.ip, req.now);
    const hits = RESPONSE_SIGNALS.flatMap((signal) => signal(req, status, visitor, this.config));
    return hits.length ? this.finish(req, visitor, this.score(req, visitor, hits)) : null;
  }

  /** Lift a block and reset the score, after a false positive. @param {string} ip */
  unblock(ip) {
    const v = this.store.visitors.get(ip);
    if (v) Object.assign(v, { blockedUntil: 0, score: 0, alertLevel: 0 });
  }

  /** @param {string} ip */
  isExempt(ip) {
    return this.config.mode === "off" || this.config.trustedIps.includes(ip);
  }

  /** Add the hits to the decayed score and map the total to an action. @param {RequestInfo} req @param {import("./state.mjs").Visitor} visitor @param {Hit[]} hits @returns {Decision} */
  score(req, visitor, hits) {
    const cfg = this.config;
    const enforcing = cfg.mode === "enforce";
    visitor.score = decayedScore(visitor, req.now, cfg.halfLifeSeconds) + hits.reduce((t, h) => t + h.points, 0);
    visitor.scoreAt = req.now;
    const score = Math.round(visitor.score);
    /** @type {Decision["action"]} */
    let action = "allow";
    if (hits.some((h) => h.instantBlock) || score >= cfg.blockAt) {
      action = "block";
      if (enforcing) visitor.blockedUntil = req.now + cfg.blockSeconds * 1000;
    } else if (score >= cfg.throttleAt) {
      action = "throttle";
    }
    return { action, score, hits, enforced: enforcing && action !== "allow" };
  }

  /** Alert the first time a visitor reaches a new level, not on every request. @param {RequestInfo} req @param {import("./state.mjs").Visitor} visitor @param {Decision} d */
  finish(req, visitor, d) {
    const level = LEVEL[d.action];
    if (level > visitor.alertLevel && d.action !== "allow") {
      visitor.alertLevel = level;
      const alert = { ip: req.ip, action: d.action, enforced: d.enforced, score: d.score, method: req.method, path: req.path.slice(0, 200), reasons: d.hits.map((h) => `${h.id}: ${h.reason}`) };
      for (const sink of this.alertSinks) sink(alert);
    }
    return d;
  }
}
