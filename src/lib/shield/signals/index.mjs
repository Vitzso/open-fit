// Every Shield signal, in the order they run. REQUEST signals see the request before the app;
// RESPONSE signals see the status the app answered with.
import { automationTraits } from "./automation.mjs";
import { scannerFingerprint } from "./fingerprint.mjs";
import { attackPayload } from "./payload.mjs";
import { requestRate } from "./rate.mjs";
import { failedLogins, notFoundBurst } from "./responses.mjs";
import { sensitivePaths } from "./sensitive-paths.mjs";
import { canaryToken, trapRoute } from "./traps.mjs";

export const REQUEST_SIGNALS = [scannerFingerprint, attackPayload, sensitivePaths, requestRate, trapRoute, canaryToken, automationTraits];
export const RESPONSE_SIGNALS = [notFoundBurst, failedLogins];
