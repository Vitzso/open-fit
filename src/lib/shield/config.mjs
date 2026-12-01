// Phoenix Shield settings for OpenFit. Every value has a safe default, and the
// mode starts at "watch": Shield logs what it would do but never blocks until
// SHIELD_MODE=enforce is set in .env.

/**
 * @typedef {"off" | "watch" | "enforce"} ShieldMode
 * @typedef {object} ShieldConfig
 * @property {ShieldMode} mode
 * @property {number} throttleAt          score that earns a 429 "slow down"
 * @property {number} blockAt             score that earns a 403 block
 * @property {number} blockSeconds        how long a block lasts
 * @property {number} halfLifeSeconds     a quiet visitor's score halves this often
 * @property {number} notFoundBurst       SH-003: this many 403/404 answers…
 * @property {number} notFoundWindow      …within this many seconds
 * @property {number} rateLimitRequests   SH-005: this many requests…
 * @property {number} rateLimitWindow     …within this many seconds
 * @property {number} failedLoginBurst    SH-008: this many failed logins in 5 minutes
 * @property {string[]} loginPaths
 * @property {string[]} trapPaths         SH-006: hidden URLs only listed in robots.txt
 * @property {string[]} canaryTokens      SH-007: fake keys planted where an attacker would look
 * @property {string[]} trustedIps        never scored (the PC itself)
 * @property {string} webhookUrl          optional https URL that receives alerts as JSON
 */

/** @type {ShieldConfig} */
export const DEFAULTS = Object.freeze({
  mode: "watch",
  throttleAt: 50,
  blockAt: 100,
  blockSeconds: 24 * 3600,
  halfLifeSeconds: 600,
  notFoundBurst: 20,
  notFoundWindow: 60,
  // The phone's offline outbox can sync a burst of saved sets at once, so this is generous.
  rateLimitRequests: 150,
  rateLimitWindow: 10,
  failedLoginBurst: 8,
  loginPaths: ["/api/login"],
  trapPaths: ["/admin-backup/", "/api/v0/export-all"],
  canaryTokens: [],
  // Next.js fetches pages from this same server, and the desktop app health-checks it.
  trustedIps: ["127.0.0.1", "::1", "::ffff:127.0.0.1"],
  webhookUrl: "",
});

const list = (/** @type {string | undefined} */ value) =>
  (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/**
 * Settings from environment variables, falling back to DEFAULTS.
 * @param {Record<string, string | undefined>} env
 * @returns {ShieldConfig}
 */
export function configFromEnv(env) {
  const mode = /** @type {ShieldMode} */ (["off", "watch", "enforce"].includes(env.SHIELD_MODE ?? "") ? env.SHIELD_MODE : "watch");
  return {
    ...DEFAULTS,
    mode,
    canaryTokens: list(env.SHIELD_CANARY_TOKENS),
    trustedIps: [...DEFAULTS.trustedIps, ...list(env.SHIELD_TRUSTED_IPS)],
    webhookUrl: (env.SHIELD_WEBHOOK_URL ?? "").startsWith("https://") ? String(env.SHIELD_WEBHOOK_URL) : "",
  };
}
