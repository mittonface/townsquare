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

const secondsBetween = (a, b) => Math.floor(Math.abs(a - b) / 1000);

/**
 * Vuex plugin: reports day and night lengths. Runs after the toggleNight
 * mutation has recorded the timestamps. Only the storyteller records them,
 * so only the storyteller reports.
 */
export const analyticsPlugin = (store) => {
  store.subscribe((mutation, state) => {
    if (mutation.type !== "toggleNight") return;
    const { grimoire, session, players, edition } = state;
    if (session.isSpectator) return;
    const params = {
      playerCount: players.players.length,
      nightNumber: grimoire.nightNumber,
      edition: edition.name,
    };
    if (grimoire.isNight) {
      if (grimoire.nightEnd !== null) {
        track("day_end", {
          duration: secondsBetween(grimoire.nightStart, grimoire.nightEnd),
          ...params,
        });
      }
    } else if (grimoire.nightStart !== null) {
      track("night_end", {
        duration: secondsBetween(grimoire.nightEnd, grimoire.nightStart),
        ...params,
      });
    }
  });
};
