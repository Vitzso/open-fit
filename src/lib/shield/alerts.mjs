// Where Shield reports a visitor that crossed the "slow down" or "block" line:
// always the server log, plus an optional webhook (SHIELD_WEBHOOK_URL).

/**
 * @typedef {object} Alert
 * @property {string} ip
 * @property {"throttle" | "block"} action
 * @property {boolean} enforced
 * @property {number} score
 * @property {string} method
 * @property {string} path
 * @property {string[]} reasons
 */

/** One line for the log or a chat message. @param {Alert} a */
export function alertSummary(a) {
  const mode = a.enforced ? "" : " (watch mode, not enforced)";
  return `[shield] ${a.action.toUpperCase()}${mode}: ${a.ip} score ${a.score} on ${a.method} ${a.path} | ${a.reasons.join("; ")}`;
}

/** Log sink: one line to the server console. @param {Alert} a */
export const logAlert = (a) => console.warn(alertSummary(a));

/**
 * Webhook sink: POST the alert as JSON. Never awaited, so a slow webhook never slows a request.
 * @param {string} url
 * @returns {(a: Alert) => void}
 */
export function webhookAlert(url) {
  return (a) => {
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: alertSummary(a), alert: a }) })
      .catch((err) => console.error(`[shield] webhook failed: ${err.message}`));
  };
}
