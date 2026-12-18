<template>
  <Modal
    class="reveal-modal"
    :show="ui.modals.reveal && isStoryteller"
    @close="ui.closeReveal()"
  >
    <h3>Reveal Grimoire</h3>

    <!-- 1. who won -->
    <template v-if="!result">
      <p class="hint">
        Who won? Everyone sees the result and the game is recorded. Players' own
        notes and guessed tokens are cleared.
      </p>
      <p v-if="view.public.nomination" class="hint warning" role="alert">
        End the nomination first.
      </p>
      <div class="winners">
        <button
          type="button"
          class="winner good"
          data-test="reveal-winner-good"
          :disabled="!!view.public.nomination"
          @click="declare('good')"
        >
          Good wins
        </button>
        <button
          type="button"
          class="winner evil"
          data-test="reveal-winner-evil"
          :disabled="!!view.public.nomination"
          @click="declare('evil')"
        >
          Evil wins
        </button>
      </div>
    </template>

    <!-- 2. the characters, one by one or all at once -->
    <template v-else>
      <p class="result" :class="result.winner" data-test="reveal-result">
        {{ result.winner === "good" ? "Good" : "Evil" }} wins
      </p>
      <p class="hint">
        Click a character to show it to everyone, or reveal them all.
      </p>
      <ul class="seats">
        <li
          v-for="seat in seats"
          :key="seat.id"
          :class="{ revealed: seat.revealed, empty: !seat.role }"
          data-test="reveal-seat"
          :data-seat-name="seat.name"
          :data-revealed="seat.revealed ? 'true' : 'false'"
        >
          <button
            type="button"
            :disabled="!seat.role || seat.revealed"
            :aria-label="
              seat.role
                ? seat.revealed
                  ? `${seat.name}: ${seat.role.name}, revealed`
                  : `Reveal ${seat.name}'s character (${seat.role.name})`
                : `${seat.name} has no character`
            "
            @click="reveal(seat.id)"
          >
            <Token
              :role="seat.role || undefined"
              :alignmentIndex="seat.alignment"
            />
            <span class="state" v-if="seat.revealed">
              <font-awesome-icon icon="check" /> Revealed
            </span>
          </button>
          <span class="name">{{ seat.name }}</span>
        </li>
      </ul>
      <div class="button-group">
        <button
          type="button"
          class="button townsfolk"
          data-test="reveal-all"
          :disabled="allRevealed"
          :class="{ disabled: allRevealed }"
          @click="revealAll"
        >
          <font-awesome-icon icon="book-open" /> Reveal All
        </button>
      </div>
    </template>
  </Modal>
</template>

<script>
// The storyteller's end-of-game screen (#242), opened from the menu (G) with
// the ui store's openReveal(): choose who won (endGame, which also clears
// the players' notebooks), then reveal each seat's character to everyone
// (revealSeat) or all of them with the whole grimoire (revealGrimoire).
import Modal from "./Modal.vue";
import Token from "../Token.vue";
import {
  isStoryteller,
  roleById,
  seatDisplayName,
  sendOrToast,
  useGame,
} from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  components: { Modal, Token },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    result() {
      return this.view.public.result;
    },
    seats() {
      const view = this.view;
      const roles = view.grimoire?.roles ?? {};
      const revealed = view.public.revealedRoles ?? {};
      return view.public.seats.map((id) => {
        const entry = Object.hasOwn(roles, id) ? roles[id] : null;
        return {
          id,
          name: seatDisplayName(view, id),
          role: (entry && roleById(view, entry.roleId)) || null,
          alignment: entry?.alignment ?? 0,
          revealed: Object.hasOwn(revealed, id),
        };
      });
    },
    allRevealed() {
      return (
        !!this.view.grimoire?.revealed ||
        this.seats.every((s) => !s.role || s.revealed)
      );
    },
  },
  methods: {
    async declare(winner) {
      if (!this.isStoryteller || this.result) return;
      const side = winner === "good" ? "Good" : "Evil";
      const popup = `End the game with ${side} winning? Everyone sees the result, players' notebooks are cleared and the game is recorded.`;
      if (!(await this.$dialog.confirm(popup))) return;
      await this.send({ type: "endGame", winner });
    },
    reveal(seat) {
      if (this.isStoryteller) this.send({ type: "revealSeat", seat });
    },
    revealAll() {
      if (this.isStoryteller && !this.allRevealed) {
        this.send({ type: "revealGrimoire" });
      }
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.reveal-modal :deep(.modal) {
  max-width: 860px;
  text-align: center;
}

h3 {
  margin-bottom: 8px;
}

.hint {
  margin: 0 0 12px;
  font-style: italic;
  &.warning {
    color: $demon;
    font-style: normal;
  }
}

.winners {
  display: flex;
  gap: 20px;
  justify-content: center;
  margin: 10px 0;
}

.winner {
  font-family: PiratesBay, sans-serif;
  font-size: 200%;
  letter-spacing: 1px;
  padding: 10px 30px;
  border-radius: 15px;
  border: 3px solid black;
  color: white;
  cursor: pointer;
  text-shadow: 0 2px 1px black;
  box-shadow: 0 0 10px #000;
  &.good {
    background: linear-gradient(#0031ad, #001142);
    &:hover:not(:disabled),
    &:focus-visible {
      border-color: $townsfolk;
    }
  }
  &.evil {
    background: linear-gradient(#ad0000, #420000);
    &:hover:not(:disabled),
    &:focus-visible {
      border-color: $demon;
    }
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}

.result {
  font-family: PiratesBay, sans-serif;
  font-size: 220%;
  margin: 0 0 4px;
  text-shadow: 0 2px 1px black;
  &.good {
    color: $townsfolk;
  }
  &.evil {
    color: $demon;
  }
}

.seats {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  margin-bottom: 10px;

  li {
    width: 110px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  button {
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    cursor: pointer;
    color: inherit;
    &:focus-visible {
      outline: 3px solid $townsfolk;
      outline-offset: 2px;
    }
    &:disabled {
      cursor: default;
    }
  }

  // not yet revealed: dim, so the storyteller sees what's left
  // the ability's hover text would spill out of the small tokens
  :deep(.token .ability) {
    display: none;
  }
  li:not(.revealed) :deep(.token) {
    filter: brightness(0.35) grayscale(1);
    transition: filter 250ms;
  }
  li:not(.revealed):not(.empty) button:hover :deep(.token),
  li:not(.revealed):not(.empty) button:focus-visible :deep(.token) {
    filter: brightness(0.8);
  }
  li.empty {
    opacity: 0.5;
  }

  .state {
    position: absolute;
    left: 50%;
    bottom: -4px;
    transform: translateX(-50%);
    font-size: 70%;
    white-space: nowrap;
    padding: 0 6px;
    border-radius: 8px;
    background: rgba(0, 80, 0, 0.85);
  }

  .name {
    margin-top: 6px;
    font-weight: bold;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

@media (prefers-reduced-motion: reduce) {
  .seats li :deep(.token) {
    transition: none;
  }
}
</style>
