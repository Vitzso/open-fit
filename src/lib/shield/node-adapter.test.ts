import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { requestInfo, wrapHandler } from "./node-adapter.mjs";
import { BROWSER, makeEngine } from "./test-helpers";

/** Minimal stand-ins for Node's request and response objects. */
function fakeReq(url: string, headers: Record<string, string> = BROWSER, ip = "192.168.1.50") {
  return { url, method: "GET", headers, socket: { remoteAddress: ip } } as unknown as IncomingMessage;
}
function fakeRes() {
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    body: "",
    writeHead(status: number) { res.statusCode = status; return res; },
    end(body = "") { res.body = String(body); res.emit("finish"); return res; },
  });
  return res;
}
const app = (_req: IncomingMessage, res: ServerResponse) => {
  const r = res as unknown as ReturnType<typeof fakeRes>;
  r.statusCode = _req.url?.startsWith("/missing") ? 404 : 200;
  r.end("app");
};

function call(handler: ReturnType<typeof wrapHandler>, url: string, headers?: Record<string, string>) {
  const res = fakeRes();
  handler(fakeReq(url, headers), res as unknown as ServerResponse);
  return res;
}

describe("Shield Node adapter", () => {
  it("passes normal requests to the app", () => {
    const res = call(wrapHandler(makeEngine().engine, app), "/food?date=today");
    expect([res.statusCode, res.body]).toEqual([200, "app"]);
  });

  it("blocks an attacker and their following requests", () => {
    const handler = wrapHandler(makeEngine().engine, app);
    expect(call(handler, "/admin-backup/").statusCode).toBe(403);
    expect(call(handler, "/").statusCode).toBe(403);
  });

  it("throttles a scanner", () => {
    expect(call(wrapHandler(makeEngine().engine, app), "/", { "user-agent": "sqlmap/1.8" }).statusCode).toBe(429);
  });

  it("feeds the app's 404s back to the engine", () => {
    const handler = wrapHandler(makeEngine({ notFoundBurst: 3, throttleAt: 30 }).engine, app);
    for (let i = 0; i < 3; i++) call(handler, `/missing-${i}`);
    expect(call(handler, "/").statusCode).toBe(429);
  });

  it("never changes responses in watch mode", () => {
    const { engine, alerts } = makeEngine({ mode: "watch" });
    expect(call(wrapHandler(engine, app), "/admin-backup/", { "user-agent": "sqlmap" }).statusCode).toBe(200);
    expect(alerts).toHaveLength(1);
  });

  it("serves a robots.txt that keeps crawlers out and lists the traps", () => {
    const res = call(wrapHandler(makeEngine().engine, app), "/robots.txt");
    expect(res.body).toContain("Disallow: /\n");
    expect(res.body).toContain("Disallow: /admin-backup/");
  });

  it("uses the connection's address, never a client-sent X-Forwarded-For", () => {
    const info = requestInfo(fakeReq("/a?b=1", { "x-forwarded-for": "1.2.3.4" }, "192.168.1.77"));
    expect([info.ip, info.path, info.query]).toEqual(["192.168.1.77", "/a", "b=1"]);
  });
});
