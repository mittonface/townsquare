<template>
  <template v-if="isStoryteller">
    <li class="headline">Storytellers</li>
    <li
      v-for="member in storytellers"
      :key="member.id"
      data-test="storyteller"
      :class="{ disconnected: !member.connected }"
    >
      <span>
        {{ member.name }}
        <small v-if="member.pronouns" class="pronouns" data-test="pronouns">{{
          member.pronouns
        }}</small>
        <small v-if="member.id === me">(you)</small>
      </span>
      <button
        v-if="member.id === me"
        type="button"
        class="action"
        data-test="step-down"
        @click="stepDown"
        title="Stop being a storyteller (you become a spectator)"
      >
        Step down
      </button>
      <button
        v-else
        type="button"
        class="action"
        data-test="remove-storyteller"
        @click="remove(member)"
        title="They become a spectator"
        :aria-label="`Remove ${member.name} as a storyteller`"
      >
        Remove
      </button>
    </li>
    <template v-if="candidates.length">
      <li class="headline">Invite</li>
      <li v-for="member in candidates" :key="member.id" class="row">
        <button
          type="button"
          class="item"
          data-test="invite-candidate"
          @click="invite(member)"
          :title="`Invite ${member.name} as co-storyteller`"
        >
          <span>
            {{ member.name }}
            <small
              v-if="member.pronouns"
              class="pronouns"
              data-test="pronouns"
              >{{ member.pronouns }}</small
            >
            <small v-if="member.kind === 'spectator'">(spectator)</small>
          </span>
          <em v-if="invited(member)"><small>Invited</small></em>
          <em v-else><font-awesome-icon icon="user-group" /></em>
        </button>
      </li>
    </template>
  </template>
</template>

<script>
// The storytellers of a live game, for storytellers (ADR 0001 section 3):
// remove another storyteller, step down yourself, and invite a player or a
// spectator to be a co-storyteller. Spectators are listed here only, so
// inviting one never shows them to players.
import { isStoryteller, sendOrToast, useGame } from "../game";

export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    me() {
      return this.view.me?.id ?? null;
    },
    storytellers() {
      return this.view.members.filter((m) => m.kind === "storyteller");
    },
    /** Players and spectators, who could be invited. */
    candidates() {
      return this.view.members.filter((m) => m.kind !== "storyteller");
    },
  },
  methods: {
    invited(member) {
      return this.view.requests.some((r) => r.to === member.id);
    },
    async invite(member) {
      if (this.invited(member)) return;
      if (await this.send({ type: "requestPromotion", member: member.id })) {
        this.$dialog.toast(`Invited ${member.name} to be a co-storyteller`);
      }
    },
    async remove(member) {
      const ok = await this.$dialog.confirm(
        `Remove ${member.name} as a storyteller? They become a spectator.`,
      );
      if (ok) await this.send({ type: "removeStoryteller", member: member.id });
    },
    async stepDown() {
      const alone = this.storytellers.length === 1;
      const ok = await this.$dialog.confirm(
        alone
          ? "Step down? You are the only storyteller: after a while, anyone in the session can claim the role."
          : "Step down as a storyteller? You become a spectator.",
      );
      if (ok) await this.send({ type: "stepDown" });
    },
  },
};
</script>

<style scoped lang="scss">
// a member's pronouns (#307), subdued after the name
.pronouns {
  opacity: 0.7;
}

@import "../vars.scss";

// Menu.vue's item styles (scoped there, so they don't reach a component
// with several root elements)
li {
  padding: 2px 5px;
  color: white;
  text-align: left;
  background: rgba(0, 0, 0, 0.7);
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 30px;

  @media (orientation: portrait) {
    font-size: 16px;
  }

  em,
  .action {
    flex-grow: 0;
    font-style: normal;
    margin-left: 10px;
    font-size: 80%;
  }

  // "Step down", "Remove"
  .action {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font-family: inherit;
    cursor: pointer;
  }

  // an invitable member: the whole row is the button
  &.row {
    padding: 0;
  }
  .item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-grow: 1;
    align-self: stretch;
    min-height: 30px;
    margin: 0;
    padding: 2px 5px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .action,
  .item {
    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid white;
      outline-offset: -3px;
    }
  }

  &.disconnected span {
    opacity: 0.5;
  }
}

.headline {
  font-family: PiratesBay, sans-serif;
  letter-spacing: 1px;
  padding: 0 10px;
  text-align: center;
  justify-content: center;
  background: linear-gradient(
    to right,
    $townsfolk 0%,
    rgba(0, 0, 0, 0.5) 20%,
    rgba(0, 0, 0, 0.5) 80%,
    $demon 100%
  );
}
</style>
