// Phoenix Shield for OpenFit: spots scanners and AI attack agents probing the server
// and slows them down or blocks them. Starts in watch mode (log only); set
// SHIELD_MODE=enforce in .env to block, or SHIELD_MODE=off to disable.
import { logAlert, webhookAlert } from "./alerts.mjs";
import { configFromEnv } from "./config.mjs";
import { ShieldEngine } from "./engine.mjs";
import { wrapHandler } from "./node-adapter.mjs";

/** Build a Shield from environment variables. @param {Record<string, string | undefined>} env */
export function createShield(env) {
  const config = configFromEnv(env);
  const sinks = [logAlert, ...(config.webhookUrl ? [webhookAlert(config.webhookUrl)] : [])];
  const engine = new ShieldEngine(config, sinks);
  return {
    engine,
    config,
    /** @param {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => unknown} handler */
    wrap: (handler) => wrapHandler(engine, handler),
  };
}
