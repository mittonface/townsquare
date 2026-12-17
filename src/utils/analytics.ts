/**
 * Thin wrapper around Google Analytics. Does nothing when gtag is missing
 * (tests, blocked by an ad blocker) and never throws. The game clients report
 * the engine's analytics effects through it (src/game/analytics.ts).
 */
declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

export const track = (event: string, params?: Record<string, unknown>) => {
  try {
    if (typeof window !== "undefined" && typeof window.gtag === "function") {
      window.gtag("event", event, params);
    }
  } catch {
    // analytics must never break the app
  }
};
