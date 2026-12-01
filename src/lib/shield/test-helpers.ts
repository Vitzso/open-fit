// Shared helpers for the Shield tests: an enforcing engine with a hand-moved clock.
import { DEFAULTS, type ShieldConfig } from "./config.mjs";
import { ShieldEngine } from "./engine.mjs";
import type { Alert } from "./alerts.mjs";

export const BROWSER = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1", "accept-language": "en-US" };

export function makeEngine(overrides: Partial<ShieldConfig> = {}) {
  const alerts: Alert[] = [];
  const clock = { now: 1_700_000_000_000 };
  const config: ShieldConfig = { ...DEFAULTS, mode: "enforce", trustedIps: [], ...overrides };
  const engine = new ShieldEngine(config, [(a) => alerts.push(a)], () => clock.now);
  return { engine, clock, alerts };
}

export function req(path = "/", opts: { ip?: string; method?: string; query?: string; headers?: Record<string, string> } = {}) {
  return { ip: opts.ip ?? "192.168.1.50", method: opts.method ?? "GET", path, query: opts.query ?? "", headers: opts.headers ?? { ...BROWSER } };
}
