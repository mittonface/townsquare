/**
 * Thin wrapper around Google Analytics. Does nothing when gtag is missing
 * (tests, blocked by an ad blocker) and never throws.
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
