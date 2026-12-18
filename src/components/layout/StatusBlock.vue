<template>
  <section
    class="status-block"
    data-test="status-block"
    aria-label="Game status"
  >
    <TimerDisplay />
    <VoiceControls />
    <div class="status-card">
      <span class="phase" data-test="status-phase">
        <font-awesome-icon :icon="phase.icon" />
        {{ phase.text }}
      </span>
      <span v-if="stats.seats" class="alive" data-test="status-alive">
        <font-awesome-icon icon="heart-pulse" />
        {{ stats.alive }} / {{ stats.seats }} players alive
      </span>
      <span
        class="connection"
        data-test="status-connection"
        :data-status="connection.status"
        role="status"
      >
        <font-awesome-icon icon="wifi" />
        {{ connection.text }}
      </span>
    </div>
  </section>
</template>

<script>
// The bottom-right status block (#148): the phase ("In between games", day
// or night N), how many players are alive, and the connection to the live
// game, with the voice status (VoiceControls.vue) above it, and above that
// the storytellers' timer when one is set (TimerDisplay.vue, #245).
import { townStats, useGame, useSession } from "../../game";
import VoiceControls from "../VoiceControls.vue";
import TimerDisplay from "../TimerDisplay.vue";
import { gamePhase } from "../../utils/layout";

export default {
  components: { VoiceControls, TimerDisplay },
  setup() {
    return { view: useGame().view, live: useSession().state };
  },
  computed: {
    stats() {
      return townStats(this.view);
    },
    phase() {
      const phase = gamePhase(this.view.public);
      if (phase.kind === "between") {
        return { text: "In between games", icon: "hourglass-half" };
      }
      return phase.kind === "night"
        ? { text: `Night ${phase.number}`, icon: "moon" }
        : { text: `Day ${phase.number}`, icon: "sun" };
    },
    connection() {
      const live = this.live;
      if (!live.sessionId) return { status: "offline", text: "Not connected" };
      if (live.connected) {
        return {
          status: "connected",
          text: live.ping ? `Connected (${live.ping}ms)` : "Connected",
        };
      }
      return live.reconnecting
        ? { status: "reconnecting", text: "Reconnecting…" }
        : { status: "connecting", text: "Connecting…" };
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.status-block {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  pointer-events: none;

  > * {
    pointer-events: auto;
  }
}

.status-card {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  padding: 5px 10px;
  background: rgba(0, 0, 0, 0.6);
  border: 3px solid black;
  border-radius: 10px;
  filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
  font-size: 75%;
  white-space: nowrap;
}

.phase {
  font-weight: bold;
  font-size: 115%;
}

.connection {
  opacity: 0.8;
  &[data-status="connected"] svg {
    color: #5fd35f;
  }
  &[data-status="reconnecting"] svg,
  &[data-status="connecting"] svg {
    color: $minion;
  }
}
</style>
