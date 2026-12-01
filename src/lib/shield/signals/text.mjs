// Turns a request's URL into one decoded, lower-case string that patterns can match reliably.

/** URL-decode repeatedly so double encoding (%2527) cannot hide a payload. @param {string} text */
export function decodeLayers(text) {
  for (let i = 0; i < 3; i++) {
    let decoded;
    try {
      decoded = decodeURIComponent(text.replace(/\+/g, " "));
    } catch {
      return text; // malformed escapes: match on what we have
    }
    if (decoded === text) break;
    text = decoded;
  }
  return text;
}

/** @param {import("../engine.mjs").RequestInfo} req */
export const requestText = (req) => decodeLayers(`${req.path}?${req.query}`).toLowerCase();
