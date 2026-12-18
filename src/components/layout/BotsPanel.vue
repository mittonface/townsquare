<template>
  <div class="bots" data-test="bots-panel">
    <p class="intro">
      Sandbox game: bots are players you drive. Everything they do goes through
      the same rules as a real player.
    </p>

    <form class="add" data-test="bots-add-form" @submit.prevent="addBots">
      <label>
        Add
        <input
          v-model.number="addCount"
          type="number"
          min="1"
          :max="room"
          class="count"
          data-test="bots-count"
          aria-label="How many bots"
        />
        bots
      </label>
      <label class="check">
        <input v-model="seatNew" type="checkbox" data-test="bots-seat-new" />
        and seat them
      </label>
      <button
        type="submit"
        :disabled="busy || room < 1"
        data-test="bots-add"
        :title="room < 1 ? 'A game has at most ' + MAX_BOTS + ' bots' : ''"
      >
        <font-awesome-icon icon="user-plus" /> Add
      </button>
    </form>

    <section v-if="bots.length" class="group" aria-label="Every bot">
      <h3>Every bot</h3>
      <div class="row">
        <button
          type="button"
          :disabled="busy"
          data-test="bots-seat-all"
          @click="seatAll"
        >
          <font-awesome-icon icon="chair" /> Seat all
        </button>
        <button
          type="button"
          :disabled="busy"
          data-test="bots-hands-up"
          @click="handsAll(true)"
        >
          <font-awesome-icon icon="hand" /> Hands up
        </button>
        <button
          type="button"
          :disabled="busy"
          data-test="bots-hands-down"
          @click="handsAll(false)"
        >
          Hands down
        </button>
      </div>
      <div v-if="nomination" class="row" data-test="bots-group-votes">
        <span class="what">Vote:</span>
        <button
          type="button"
          :disabled="busy"
          data-test="bots-vote-all-yes"
          @click="voteAll('yes')"
        >
          All yes
        </button>
        <button
          type="button"
          :disabled="busy"
          data-test="bots-vote-all-no"
          @click="voteAll('no')"
        >
          All no
        </button>
        <button
          type="button"
          :disabled="busy"
          data-test="bots-vote-half"
          title="The first half of the seated bots yes, the rest no"
          @click="voteAll('half')"
        >
          Half
        </button>
        <button
          type="button"
          :disabled="busy"
          data-test="bots-vote-random"
          @click="voteAll('random')"
        >
          <font-awesome-icon icon="dice" /> Random
        </button>
      </div>
    </section>

    <p v-else class="empty">No bots yet.</p>

    <ul class="list">
      <li
        v-for="bot in bots"
        :key="bot.id"
        class="bot"
        :class="{ away: !bot.connected, viewing: viewingAs === bot.id }"
        data-test="bot"
        :data-bot="bot.id"
        :data-name="bot.name"
      >
        <div class="head">
          <div class="avatar">
            <AvatarImage :avatar="bot.avatar" :name="bot.name" />
          </div>
          <div class="who">
            <span class="name">{{ bot.name }}</span>
            <span class="where" data-test="bot-seat">{{ whereOf(bot) }}</span>
          </div>
          <button
            type="button"
            class="icon"
            :class="{ on: viewingAs === bot.id }"
            data-test="bot-view-as"
            :aria-pressed="viewingAs === bot.id"
            :title="
              viewingAs === bot.id
                ? 'Back to your own view'
                : 'View the game as ' + bot.name
            "
            @click="toggleViewAs(bot)"
          >
            <font-awesome-icon icon="eye" />
          </button>
        </div>

        <div class="row">
          <template v-if="seatOf(bot)">
            <button
              type="button"
              data-test="bot-leave-seat"
              @click="botSend(bot, { type: 'claimSeat', seat: null })"
            >
              Leave seat
            </button>
            <template v-if="nomination">
              <button
                type="button"
                class="yes"
                data-test="bot-vote-yes"
                :class="{ on: voteOf(bot) === 1 }"
                @click="vote(bot, 1)"
              >
                Yes
              </button>
              <button
                type="button"
                class="no"
                data-test="bot-vote-no"
                :class="{ on: voteOf(bot) === 0 && hasVoted(bot) }"
                @click="vote(bot, 0)"
              >
                No
              </button>
            </template>
            <button
              type="button"
              data-test="bot-hand"
              :aria-pressed="handRaised(bot)"
              :class="{ on: handRaised(bot) }"
              @click="hand(bot, !handRaised(bot))"
            >
              <font-awesome-icon icon="hand" />
              {{ handRaised(bot) ? "Lower" : "Raise" }}
            </button>
          </template>
          <template v-else>
            <select
              :ref="(el) => (seatPick[bot.id] = el)"
              data-test="bot-seat-select"
              aria-label="Seat to claim"
            >
              <option v-for="seat in emptySeats" :key="seat" :value="seat">
                Seat {{ seatNumber(seat) }}
              </option>
            </select>
            <button
              type="button"
              :disabled="!emptySeats.length"
              data-test="bot-claim-seat"
              @click="claim(bot)"
            >
              Sit
            </button>
          </template>
        </div>

        <details class="more">
          <summary data-test="bot-more">More</summary>

          <div v-if="seatOf(bot) && !nomination" class="row">
            <select
              :ref="(el) => (nomineePick[bot.id] = el)"
              data-test="bot-nominee"
              aria-label="Nominee"
            >
              <option v-for="seat in occupiedSeats" :key="seat" :value="seat">
                {{ seatLabel(seat) }}
              </option>
            </select>
            <button
              type="button"
              data-test="bot-nominate"
              title="Opens the nomination with this bot as the nominator (only a storyteller can, as in a real game)"
              @click="nominate(bot)"
            >
              Nominate
            </button>
          </div>

          <form class="row chat" @submit.prevent="say(bot)">
            <select
              :ref="(el) => (channelPick[bot.id] = el)"
              data-test="bot-chat-channel"
              aria-label="Chat to"
            >
              <option value="public">Everyone</option>
              <option value="storyteller">The storyteller</option>
              <option
                v-for="other in neighboursOf(bot)"
                :key="other.id"
                :value="'neighbour:' + other.id"
              >
                {{ other.name }} (neighbour)
              </option>
            </select>
            <input
              v-model="drafts[bot.id]"
              type="text"
              maxlength="500"
              placeholder="Say…"
              data-test="bot-chat-text"
              aria-label="Message"
            />
            <button type="submit" data-test="bot-chat-send">
              <font-awesome-icon icon="paper-plane" />
              <span class="sr-only">Send</span>
            </button>
          </form>

          <div class="row">
            <select
              :ref="(el) => (roomPick[bot.id] = el)"
              data-test="bot-room"
              aria-label="Room"
            >
              <option v-for="room in ROOMS" :key="room.id" :value="room.id">
                {{ room.name }}
              </option>
            </select>
            <button
              type="button"
              data-test="bot-enter-room"
              @click="enter(bot)"
            >
              Enter
            </button>
            <button
              type="button"
              data-test="bot-ask-storyteller"
              title="Start a private chat with the storyteller (by night too)"
              @click="askStoryteller(bot)"
            >
              Ask storyteller
            </button>
            <button
              type="button"
              data-test="bot-leave-chat"
              @click="botSend(bot, { type: 'leaveConversation' })"
            >
              Leave chat
            </button>
          </div>

          <div v-if="invitesTo(bot).length" class="row">
            <span class="what">Invited:</span>
            <template v-for="invite in invitesTo(bot)" :key="invite.id">
              <button
                type="button"
                data-test="bot-accept-invite"
                @click="respond(bot, invite, true)"
              >
                Accept
              </button>
              <button
                type="button"
                data-test="bot-decline-invite"
                @click="respond(bot, invite, false)"
              >
                Decline
              </button>
            </template>
          </div>

          <div class="row">
            <button
              type="button"
              data-test="bot-connection"
              @click="setConnected(bot, !bot.connected)"
            >
              <font-awesome-icon icon="wifi" />
              {{ bot.connected ? "Disconnect" : "Reconnect" }}
            </button>
            <button
              type="button"
              class="danger"
              data-test="bot-remove"
              @click="remove(bot)"
            >
              <font-awesome-icon icon="trash-can" /> Remove
            </button>
          </div>
        </details>
      </li>
    </ul>
  </div>
</template>

<script>
// The BOTS tab (#248): only in a sandbox game, only for its storyteller.
// Adds bots and drives them: every action here is a `sandbox` message, and
// a bot's actions are the very commands a player's client would send, which
// the server applies as the bot (src/game/session.ts `sandbox`). The
// storyteller's own commands (adding seats, opening a nomination) go as
// themselves even while viewing the game as a bot (`sendAsSelf`).
import { reactive } from "vue";
import { chatNeighbours, PUBLIC_ROOMS } from "../../../engine/index.ts";
import { MAX_BOTS } from "../../../engine/protocol.ts";
import { seatHandRaised, seatName, useGame, useSession } from "../../game";
import { dialog } from "../../utils/dialog";
import AvatarImage from "../AvatarImage.vue";

export default {
  components: { AvatarImage },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      session: useSession(),
      MAX_BOTS,
      ROOMS: PUBLIC_ROOMS,
      seatPick: {},
      nomineePick: {},
      channelPick: {},
      roomPick: {},
      drafts: reactive({}),
    };
  },
  data() {
    return { addCount: 8, seatNew: true, busy: false };
  },
  computed: {
    bots() {
      return this.view.members.filter((m) => m.bot);
    },
    room() {
      return MAX_BOTS - this.bots.length;
    },
    viewingAs() {
      return this.session.state.value.viewingAs;
    },
    nomination() {
      return this.view.public.nomination;
    },
    seats() {
      return this.view.public.seats;
    },
    emptySeats() {
      return this.seats.filter(
        (id) => !this.view.public.seatsById[id].occupant,
      );
    },
    occupiedSeats() {
      return this.seats.filter((id) => this.view.public.seatsById[id].occupant);
    },
  },
  methods: {
    seatOf(bot) {
      return (
        this.seats.find(
          (id) => this.view.public.seatsById[id].occupant === bot.id,
        ) ?? null
      );
    },
    seatNumber(seat) {
      return this.seats.indexOf(seat) + 1;
    },
    seatLabel(seat) {
      return `${this.seatNumber(seat)}. ${seatName(this.view, seat)}`;
    },
    whereOf(bot) {
      const seat = this.seatOf(bot);
      const where = seat ? `Seat ${this.seatNumber(seat)}` : "No seat";
      return bot.connected ? where : `${where}, disconnected`;
    },
    voteOf(bot) {
      const seat = this.seatOf(bot);
      return seat ? this.view.ballots.votes[seat] : undefined;
    },
    hasVoted(bot) {
      const seat = this.seatOf(bot);
      return !!seat && Object.hasOwn(this.view.ballots.votes, seat);
    },
    handRaised(bot) {
      const seat = this.seatOf(bot);
      return !!seat && seatHandRaised(this.view, seat);
    },
    neighboursOf(bot) {
      return chatNeighbours(this.view.public, bot.id).flatMap((id) => {
        const member = this.view.members.find((m) => m.id === id);
        return member ? [member] : [];
      });
    },
    invitesTo(bot) {
      return this.view.conversations.invites.filter((i) => i.to === bot.id);
    },

    /** Run `action` (a sandbox action); an error is toasted. */
    async act(action, { quiet = false } = {}) {
      const result = await this.session.sandbox(action);
      if (!result.ok && !quiet) dialog.toast(result.error, { type: "error" });
      return result;
    },
    botSend(bot, command, options) {
      return this.act({ kind: "command", bot: bot.id, command }, options);
    },
    async asSelf(command) {
      const result = await this.session.sendAsSelf(command);
      if (!result.ok) dialog.toast(result.error, { type: "error" });
      return result;
    },
    /** Run `fn` for each of `list`, one at a time; one toast for failures. */
    async each(list, fn) {
      this.busy = true;
      const errors = new Set();
      try {
        for (const item of list) {
          const result = await fn(item);
          if (result && !result.ok) errors.add(result.error);
        }
      } finally {
        this.busy = false;
      }
      if (errors.size) dialog.toast([...errors].join("; "), { type: "error" });
    },

    async addBots() {
      const count = Math.max(1, Math.min(this.room, Number(this.addCount)));
      if (!Number.isInteger(count) || count < 1) return;
      this.busy = true;
      let added;
      try {
        added = await this.act({ kind: "addBots", count });
      } finally {
        this.busy = false;
      }
      if (added.ok && this.seatNew) await this.seatAll();
    },
    /** Every bot without a seat sits down, adding seats if there are too few. */
    async seatAll() {
      const unseated = this.bots.filter((b) => !this.seatOf(b));
      if (!unseated.length) return;
      const missing = unseated.length - this.emptySeats.length;
      if (missing > 0) {
        const added = await this.asSelf({ type: "addSeats", count: missing });
        if (!added.ok) return;
      }
      await this.each(unseated, (bot) => {
        const seat = this.emptySeats[0];
        if (!seat) return null;
        return this.botSend(bot, { type: "claimSeat", seat }, { quiet: true });
      });
    },
    seated() {
      return this.bots.filter((b) => this.seatOf(b));
    },
    handsAll(raised) {
      return this.each(this.seated(), (bot) => this.hand(bot, raised, true));
    },
    voteAll(how) {
      const seated = this.seated();
      const half = Math.ceil(seated.length / 2);
      return this.each(seated, (bot) => {
        const index = seated.indexOf(bot);
        const yes =
          how === "yes" ||
          (how === "half" && index < half) ||
          (how === "random" && Math.random() < 0.5);
        return this.vote(bot, yes ? 1 : 0, true);
      });
    },
    vote(bot, value, quiet = false) {
      const seat = this.seatOf(bot);
      if (!seat) return null;
      return this.botSend(bot, { type: "vote", seat, value }, { quiet });
    },
    hand(bot, raised, quiet = false) {
      const seat = this.seatOf(bot);
      if (!seat) return null;
      return this.botSend(bot, { type: "raiseHand", seat, raised }, { quiet });
    },
    claim(bot) {
      const seat = this.seatPick[bot.id]?.value;
      if (seat) this.botSend(bot, { type: "claimSeat", seat });
    },
    nominate(bot) {
      const nominator = this.seatOf(bot);
      const nominee = this.nomineePick[bot.id]?.value;
      if (nominator && nominee) {
        this.asSelf({ type: "nominate", nominator, nominee });
      }
    },
    async say(bot) {
      const text = (this.drafts[bot.id] ?? "").trim();
      if (!text) return;
      const choice = this.channelPick[bot.id]?.value ?? "public";
      const command = choice.startsWith("neighbour:")
        ? {
            type: "sendMessage",
            channel: "neighbour",
            to: choice.slice("neighbour:".length),
            text,
          }
        : { type: "sendMessage", channel: choice, text };
      const result = await this.botSend(bot, command);
      if (result.ok) this.drafts[bot.id] = "";
    },
    enter(bot) {
      const room = this.roomPick[bot.id]?.value;
      if (room) this.botSend(bot, { type: "enterRoom", room });
    },
    askStoryteller(bot) {
      const storytellers = this.view.members
        .filter((m) => m.kind === "storyteller")
        .map((m) => m.id);
      if (!storytellers.length) {
        dialog.toast("There is no storyteller to ask", { type: "error" });
        return;
      }
      this.botSend(bot, { type: "startConversation", with: storytellers });
    },
    respond(bot, invite, accept) {
      this.botSend(bot, { type: "respondToInvite", invite: invite.id, accept });
    },
    setConnected(bot, connected) {
      this.act({ kind: "connect", bot: bot.id, connected });
    },
    async remove(bot) {
      this.act({ kind: "remove", bot: bot.id });
    },
    toggleViewAs(bot) {
      this.act({
        kind: "viewAs",
        bot: this.viewingAs === bot.id ? null : bot.id,
      });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.bots {
  padding: 8px 10px 10px;
  font-size: 13px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.intro,
.empty {
  margin: 0;
  opacity: 0.75;
  font-size: 12px;
  line-height: 1.35;
}

button,
select,
input {
  font: inherit;
  font-size: 12px;
  color: inherit;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 4px;
  padding: 3px 7px;
  min-height: 26px;
}

button {
  cursor: pointer;
  &:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.18);
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
  &.on {
    border-color: $townsfolk;
    background: rgba($townsfolk, 0.35);
  }
  &.yes.on {
    border-color: #3c3;
    background: rgba(60, 200, 60, 0.35);
  }
  &.no.on {
    border-color: $demon;
    background: rgba($demon, 0.35);
  }
  &.danger:hover:not(:disabled) {
    background: rgba($demon, 0.45);
  }
  &:focus-visible {
    outline: 2px solid $townsfolk;
    outline-offset: 1px;
  }
}

select {
  max-width: 9.5em;
}

option {
  color: black;
}

.add {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  label {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .count {
    width: 3.5em;
  }
}

.group h3 {
  margin: 0 0 4px;
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  opacity: 0.8;
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
}

.what {
  opacity: 0.75;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.bot {
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 6px;
  padding: 6px;
  background: rgba(0, 0, 0, 0.25);
  &.away {
    opacity: 0.6;
  }
  &.viewing {
    border-color: $townsfolk;
    box-shadow: 0 0 0 1px $townsfolk;
  }
}

.head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.avatar {
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 50%;
  overflow: hidden;
}

.who {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  .name {
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .where {
    font-size: 11px;
    opacity: 0.75;
  }
}

.icon {
  padding: 3px 8px;
}

.more summary {
  cursor: pointer;
  font-size: 12px;
  opacity: 0.8;
  margin-top: 4px;
}

.chat input {
  flex: 1;
  min-width: 6em;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}
</style>
