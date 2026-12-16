/**
 * Thin wrapper around Google Analytics. Does nothing when gtag is missing
 * (tests, blocked by an ad blocker) and never throws. The game clients report
 * the engine's analytics effects through it (src/game/analytics.ts).
 */
export const track = (event, params) => {
  try {
    if (typeof window !== "undefined" && typeof window.gtag === "function") {
      window.gtag("event", event, params);
    }
  } catch {
    // analytics must never break the app
  }
};
