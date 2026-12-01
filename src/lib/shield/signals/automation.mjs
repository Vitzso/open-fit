// SH-009: weak hints of a script rather than a phone or browser. Counted once per visitor,
// and never for /api/ (the Apple Health Shortcut legitimately calls the API without a browser).

const LIBRARY_AGENTS = ["python-requests", "python-urllib", "go-http-client", "curl/", "wget/", "libwww", "java/", "okhttp"];

/** @type {import("../engine.mjs").Signal} */
export function automationTraits(req, visitor) {
  if (visitor.fired.has("SH-009") || req.path.startsWith("/api/")) return [];
  const agent = (req.headers["user-agent"] ?? "").toLowerCase();
  const reasons = [];
  if (!agent) reasons.push("no user agent");
  else if (LIBRARY_AGENTS.some((l) => agent.includes(l))) reasons.push("scripting-library user agent");
  if (agent.startsWith("mozilla") && !req.headers["accept-language"]) reasons.push("browser user agent with no Accept-Language");
  if (!reasons.length) return [];
  visitor.fired.add("SH-009");
  return [{ id: "SH-009", points: 10, reason: reasons.join("; ") }];
}
