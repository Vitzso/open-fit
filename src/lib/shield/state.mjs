// Per-visitor memory: recent request times, the running score and any block.
// Kept in process memory and trimmed, so it cannot grow without limit.

const MAX_VISITORS = 20_000;

/**
 * @typedef {object} Visitor
 * @property {number[]} requests        recent request times (ms)
 * @property {number[]} notFound        recent 403/404 answer times (ms)
 * @property {number[]} failedLogins    recent failed-login times (ms)
 * @property {number} score
 * @property {number} scoreAt           when score was last updated (ms)
 * @property {number} blockedUntil      ms timestamp, 0 when not blocked
 * @property {number} lastSeen
 * @property {number} alertLevel        0 none, 1 throttle, 2 block: alert once per level
 * @property {Set<string>} fired        one-off signals that already counted
 */

/** @returns {Visitor} */
function newVisitor() {
  return { requests: [], notFound: [], failedLogins: [], score: 0, scoreAt: 0, blockedUntil: 0, lastSeen: 0, alertLevel: 0, fired: new Set() };
}

/**
 * Keep only timestamps inside the window (and at most `cap` of them).
 * @param {number[]} times @param {number} now @param {number} windowMs @param {number} [cap]
 */
export function prune(times, now, windowMs, cap = 1000) {
  while (times.length && (times[0] < now - windowMs || times.length > cap)) times.shift();
  return times;
}

/**
 * The score after quiet time has worn it down (exponential decay).
 * @param {Visitor} v @param {number} now @param {number} halfLifeSeconds
 */
export function decayedScore(v, now, halfLifeSeconds) {
  if (v.score <= 0 || halfLifeSeconds <= 0) return v.score;
  return v.score * Math.pow(0.5, Math.max(0, now - v.scoreAt) / 1000 / halfLifeSeconds);
}

export class VisitorStore {
  constructor() {
    /** @type {Map<string, Visitor>} */
    this.visitors = new Map();
  }

  /** The visitor for this IP, created on first sight. @param {string} ip @param {number} now */
  get(ip, now) {
    let v = this.visitors.get(ip);
    if (!v) {
      if (this.visitors.size >= MAX_VISITORS) this.evictIdle();
      v = newVisitor();
      this.visitors.set(ip, v);
    }
    v.lastSeen = now;
    return v;
  }

  /** Drop the quietest tenth of visitors that are not blocked. */
  evictIdle() {
    const idle = [...this.visitors].filter(([, v]) => v.blockedUntil === 0).sort((a, b) => a[1].lastSeen - b[1].lastSeen);
    for (const [ip] of idle.slice(0, Math.max(1, Math.floor(idle.length / 10)))) this.visitors.delete(ip);
  }
}
