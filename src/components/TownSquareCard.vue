<template>
  <transition name="town-square-card">
    <section
      v-if="shown"
      ref="card"
      class="town-square-card"
      data-test="town-square-card"
      aria-labelledby="town-square-card-title"
      @keyup.esc.stop="back()"
    >
      <h2 id="town-square-card-title" class="headline">Town Square</h2>
      <!-- Only what everyone may know: no characters, no private chats -->
      <table class="counts">
        <tbody>
          <tr>
            <th scope="row">Players</th>
            <td data-test="town-square-players">{{ counts.players }}</td>
            <th scope="row">Alive</th>
            <td data-test="town-square-alive">{{ counts.alive }}</td>
          </tr>
          <template v-if="counts.setup">
            <tr>
              <th scope="row" class="townsfolk">Townsfolk</th>
              <td class="townsfolk" data-test="town-square-townsfolk">
                {{ counts.setup.townsfolk }}
              </td>
              <th scope="row" class="minion">Minion</th>
              <td class="minion" data-test="town-square-minion">
                {{ counts.setup.minion }}
              </td>
            </tr>
            <tr>
              <th scope="row" class="outsider">Outsider</th>
              <td class="outsider" data-test="town-square-outsider">
                {{ counts.setup.outsider }}
              </td>
              <th scope="row" class="demon">Demon</th>
              <td class="demon" data-test="town-square-demon">
                {{ counts.setup.demon }}
              </td>
            </tr>
          </template>
        </tbody>
      </table>
      <button
        ref="back"
        type="button"
        class="back"
        data-test="town-square-return"
        aria-keyshortcuts="T"
        @click="back()"
      >
        Return to Grimoire (Shortcut: <kbd class="key">T</kbd>)
      </button>
    </section>
  </transition>
</template>

<script>
// Show Town Square (#243; the menu's During Game row, T): while the town
// square view is on (ui.isPublic), the storyteller's grimoire or a player's
// own guesses and notes are hidden and this card sits over the circle with
// the counts anyone may know. T again, its button, or Escape returns. It is
// this browser's view only: no command, nobody else is told.
import { townSquareCounts, useGame } from "../game";
import { useUiStore } from "../stores/ui";

export default {
  setup() {
    return { view: useGame().view, ui: useUiStore() };
  },
  data() {
    return {
      /** What had focus before the card opened, to give it back. */
      returnFocus: /** @type {HTMLElement | null} */ (null),
    };
  },
  computed: {
    shown() {
      return this.ui.isPublic && this.view.public.seats.length > 0;
    },
    counts() {
      return townSquareCounts(this.view);
    },
  },
  watch: {
    shown: {
      immediate: true,
      handler(shown, was) {
        if (shown) this.opened();
        else if (was) this.closed();
      },
    },
  },
  methods: {
    back() {
      this.ui.toggleTownSquare(false);
    },
    /** Focus moves to the card's button (Enter, Space or T returns). */
    async opened() {
      const active = document.activeElement;
      this.returnFocus =
        active instanceof HTMLElement && active !== document.body
          ? active
          : null;
      await this.$nextTick();
      /** @type {HTMLElement | undefined} */ (this.$refs.back)?.focus();
    },
    /**
     * Focus goes back where it was, if it was on the card (or nowhere):
     * the menu row or the app, never lost to the page.
     */
    closed() {
      const active = document.activeElement;
      const card = /** @type {HTMLElement | undefined} */ (this.$refs.card);
      const onCard =
        !active || active === document.body || !!card?.contains(active);
      const target = this.returnFocus;
      this.returnFocus = null;
      if (!onCard) return;
      if (target?.isConnected) target.focus();
      else document.getElementById("app")?.focus();
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

// In #townsquare (a centring flex box): absolute with no offsets, it sits
// in the middle of the town square, over the circle
.town-square-card {
  position: absolute;
  z-index: 50;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  max-width: calc(100% - 32px);
  overflow: hidden;
  // nearly opaque: the circle and the town info would show through
  background: rgba(0, 0, 0, 0.95);
  box-shadow: 0 0 20px black;
  border: 3px solid black;
  border-radius: 10px;
  color: white;
  text-align: center;
}

// the cog menu's title bar
.headline {
  margin: 0;
  padding: 4px 10px;
  font-size: 110%;
  border-bottom: 2px solid black;
  background: linear-gradient(
    to right,
    $townsfolk 0%,
    rgba(0, 0, 0, 0.5) 20%,
    rgba(0, 0, 0, 0.5) 80%,
    $demon 100%
  );
}

.counts {
  margin: 8px 16px 4px;
  border-collapse: collapse;
  font-family: PiratesBay, sans-serif;
  font-size: 150%;
  line-height: 1.25;
  text-shadow: 0 2px 1px black;

  th,
  td {
    padding: 0 12px;
    font-weight: normal;
  }
  th {
    text-align: right;
  }
  td {
    min-width: 1.6em;
    text-align: center;
    border-left: 1px dotted rgba(255, 255, 255, 0.4);
    border-right: 1px dotted rgba(255, 255, 255, 0.4);
  }
  // a gap between the two columns
  td:nth-of-type(1) {
    padding-right: 20px;
  }

  .townsfolk {
    color: $townsfolk;
  }
  .outsider {
    color: $outsider;
  }
  .minion {
    color: $minion;
  }
  .demon {
    color: $demon;
  }
}

.back {
  margin: 4px 10px 10px;
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    color: red;
    background: rgba(255, 255, 255, 0.06);
  }
  &:focus-visible {
    outline: 2px solid white;
  }
}

// the cog menu's key badge
.key {
  display: inline-block;
  min-width: 22px;
  padding: 0 6px;
  border: 1px solid rgba(255, 255, 255, 0.6);
  border-bottom-width: 2px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.08);
  font-family: inherit;
  font-size: 85%;
  line-height: 20px;
  text-align: center;
}

@media (orientation: portrait) {
  .counts {
    font-size: 130%;
    th,
    td {
      padding: 0 6px;
    }
  }
}

.town-square-card-enter-active,
.town-square-card-leave-active {
  transition:
    opacity 250ms,
    transform 250ms;
}
.town-square-card-enter-from,
.town-square-card-leave-to {
  opacity: 0;
  transform: scale(0.95);
}

@media (prefers-reduced-motion: reduce) {
  .town-square-card-enter-active,
  .town-square-card-leave-active {
    transition: none;
  }
}
</style>
