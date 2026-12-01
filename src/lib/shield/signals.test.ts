import { describe, expect, it } from "vitest";
import { makeEngine, req } from "./test-helpers";

const ids = (d: { hits: { id: string }[] }) => d.hits.map((h) => h.id);

describe("Shield signals", () => {
  it.each([
    ["/", ""],
    ["/food", "date=2026-12-01"],
    ["/train/session/42", "set=3&reps=8"],
    ["/api/coach", ""],
    ["/exercises/bench-press/0.jpg", ""],
    ["/login", "next=%2Ftrain"],
  ])("lets normal use of %s through", (path, query) => {
    const { engine, alerts } = makeEngine();
    expect(engine.inspect(req(path, { query })).action).toBe("allow");
    expect(alerts).toEqual([]);
  });

  it.each([
    ["SH-001", req("/", { headers: { "user-agent": "sqlmap/1.8#stable (https://sqlmap.org)" } })],
    ["SH-001", req("/", { headers: { "user-agent": "Nuclei - Open-source project (github.com/projectdiscovery/nuclei)" } })],
    ["SH-002", req("/api/foods", { query: "q=1%2527%2520UNION%2520SELECT%2520passcode" })],
    ["SH-002", req("/search", { query: "q=%3Cscript%3Ealert(1)%3C/script%3E" })],
    ["SH-002", req("/api/media", { query: "file=../../prisma/openfit.db" })],
    ["SH-004", req("/.env")],
    ["SH-004", req("/prisma/openfit.db")],
    ["SH-004", req("/wp-login.php")],
    ["SH-009", req("/", { headers: { "user-agent": "python-requests/2.32" } })],
  ])("%s fires on attack traffic", (id, request) => {
    const { engine } = makeEngine();
    expect(ids(engine.inspect(request))).toContain(id);
  });

  it("blocks a trap route at once", () => {
    const { engine, alerts } = makeEngine();
    const d = engine.inspect(req("/admin-backup/users.csv"));
    expect([d.action, ids(d)]).toEqual(["block", ["SH-006"]]);
    expect(alerts[0].action).toBe("block");
  });

  it("blocks a canary key at once", () => {
    const { engine } = makeEngine({ canaryTokens: ["ofk_canary_123"] });
    expect(engine.inspect(req("/api/ingest/health", { headers: { authorization: "Bearer OFK_CANARY_123" } })).action).toBe("block");
  });

  it("notices machine-speed requests", () => {
    const { engine } = makeEngine({ rateLimitRequests: 5 });
    let last = engine.inspect(req());
    for (let i = 0; i < 6; i++) last = engine.inspect(req());
    expect(ids(last)).toContain("SH-005");
  });

  it("counts 404 bursts after the app answers", () => {
    const { engine } = makeEngine({ notFoundBurst: 5 });
    let last = null;
    for (let i = 0; i < 5; i++) last = engine.observe(req(`/guess-${i}`), 404);
    expect(last && ids(last)).toEqual(["SH-003"]);
  });

  it("counts failed passcode guesses, including OpenFit's own lockout answers", () => {
    const { engine } = makeEngine({ failedLoginBurst: 4 });
    let last = null;
    for (const status of [401, 401, 401, 429]) last = engine.observe(req("/api/login", { method: "POST" }), status);
    expect(last && ids(last)).toEqual(["SH-008"]);
  });

  it("leaves the Apple Health Shortcut alone", () => {
    const { engine } = makeEngine();
    const d = engine.inspect(req("/api/ingest/health", { method: "POST", headers: { "user-agent": "Shortcuts/1.0 CFNetwork/1568" } }));
    expect(d.action).toBe("allow");
  });
});
