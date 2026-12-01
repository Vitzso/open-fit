import { describe, expect, it } from "vitest";
import { configFromEnv } from "./config.mjs";
import { makeEngine, req } from "./test-helpers";

const SCANNER = { headers: { "user-agent": "nikto/2.5" } };

describe("Shield engine", () => {
  it("climbs from allow to throttle to block, alerting once per level", () => {
    const { engine, alerts } = makeEngine();
    expect(engine.inspect(req("/", SCANNER)).action).toBe("throttle");
    expect(engine.inspect(req("/.env", SCANNER)).action).toBe("block");
    engine.inspect(req("/", SCANNER));
    expect(alerts.map((a) => a.action)).toEqual(["throttle", "block"]);
  });

  it("keeps a block for its duration, then lets the visitor back", () => {
    const { engine, clock } = makeEngine({ blockSeconds: 3600 });
    engine.inspect(req("/admin-backup/"));
    expect(engine.inspect(req("/")).action).toBe("block");
    clock.now += 3601 * 1000;
    expect(engine.inspect(req("/")).action).toBe("allow");
  });

  it("lets scores fade for quiet visitors", () => {
    const { engine, clock } = makeEngine({ halfLifeSeconds: 60 });
    engine.inspect(req("/", SCANNER));
    clock.now += 600 * 1000;
    expect(engine.inspect(req("/.env")).score).toBeLessThan(60);
  });

  it("only logs in watch mode", () => {
    const { engine, alerts } = makeEngine({ mode: "watch" });
    const d = engine.inspect(req("/admin-backup/"));
    expect([d.action, d.enforced]).toEqual(["block", false]);
    expect(alerts[0].enforced).toBe(false);
    expect(engine.inspect(req("/")).enforced).toBe(false);
  });

  it("does nothing when off, and never scores trusted addresses", () => {
    expect(makeEngine({ mode: "off" }).engine.inspect(req("/.env", SCANNER)).action).toBe("allow");
    expect(makeEngine({ trustedIps: ["192.168.1.50"] }).engine.inspect(req("/.env", SCANNER)).action).toBe("allow");
  });

  it("scores each address separately, and unblock clears a false positive", () => {
    const { engine } = makeEngine();
    engine.inspect(req("/admin-backup/", { ip: "10.0.0.9" }));
    expect(engine.inspect(req("/", { ip: "10.0.0.8" })).action).toBe("allow");
    engine.unblock("10.0.0.9");
    expect(engine.inspect(req("/", { ip: "10.0.0.9" })).action).toBe("allow");
  });

  it("reads its settings from the environment with safe defaults", () => {
    expect(configFromEnv({}).mode).toBe("watch");
    expect(configFromEnv({ SHIELD_MODE: "nonsense" }).mode).toBe("watch");
    const cfg = configFromEnv({ SHIELD_MODE: "enforce", SHIELD_CANARY_TOKENS: "a, b", SHIELD_WEBHOOK_URL: "http://insecure" });
    expect([cfg.mode, cfg.canaryTokens, cfg.webhookUrl]).toEqual(["enforce", ["a", "b"], ""]);
    expect(cfg.trustedIps).toContain("127.0.0.1");
  });
});
