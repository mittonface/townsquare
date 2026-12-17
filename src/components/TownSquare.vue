<template>
  <div
    id="townsquare"
    class="square"
    :class="{
      public: ui.isPublic,
      spectator: !isStoryteller,
      vote: view.public.nomination,
    }"
  >
    <ul class="circle" :class="['size-' + seats.length]">
      <Player
        v-for="seat in seats"
        :key="seat"
        :seat="seat"
        :is-nominating="nominate === seat"
        @trigger="handleTrigger(seat, $event)"
        :class="{
          from: (swap || move || nominate) === seat,
          swap: !!swap,
          move: !!move,
          nominate: !!nominate,
        }"
      ></Player>
    </ul>

    <div
      class="bluffs"
      v-if="seats.length"
      ref="bluffs"
      :class="{ closed: !isBluffsOpen }"
    >
      <h3>
        <span v-if="!isStoryteller">Other Characters</span>
        <span v-else>Demon Bluffs</span>
        <font-awesome-icon icon="times-circle" @click.stop="toggleBluffs" />
        <font-awesome-icon icon="plus-circle" @click.stop="toggleBluffs" />
      </h3>
      <ul>
        <li
          v-for="(role, index) in bluffs"
          :key="index"
          @click="openBluffModal(index)"
        >
          <Token :role="role"></Token>
        </li>
      </ul>
    </div>

    <div
      class="npcs"
      :class="{ closed: !isNpcsOpen }"
      v-if="npcs.length && seats.length"
    >
      <h3>
        <span>NPCs</span>
        <font-awesome-icon icon="times-circle" @click.stop="toggleNpcs" />
        <font-awesome-icon icon="plus-circle" @click.stop="toggleNpcs" />
      </h3>
      <ul>
        <li v-for="role in npcs" :key="role.id" @click="removeNpc(role.id)">
          <div
            class="night-order first"
            v-if="nightNumbers[role.id]?.first && ui.isNightOrder"
          >
            <em>{{ nightNumbers[role.id].first }}</em>
            <span class="description" v-if="role.firstNightReminder">
              <span v-html="formatNightReminder(role.firstNightReminder)" />
            </span>
          </div>
          <div
            class="night-order other"
            v-if="nightNumbers[role.id]?.other && ui.isNightOrder"
          >
            <em>{{ nightNumbers[role.id].other }}</em>
            <span class="description" v-if="role.otherNightReminder">
              <span v-html="formatNightReminder(role.otherNightReminder)" />
            </span>
          </div>
          <Token :role="role"></Token>
        </li>
      </ul>
    </div>

    <ReminderModal :seat="selectedSeat"></ReminderModal>
    <RoleModal :seat="selectedSeat" :bluff="selectedBluff"></RoleModal>
  </div>
</template>

<script>
import formatNightReminder from "../utils/formatNightReminder";
import Player from "./Player";
import Token from "./Token";
import ReminderModal from "./modals/ReminderModal";
import RoleModal from "./modals/RoleModal";
import {
  canChooseSeatRole,
  grimoireBluffs,
  isStoryteller,
  mySeat,
  notebookBluffs,
  npcsInPlay,
  seatDisplayName,
  sendOrToast,
  useGame,
  viewNightNumbers,
} from "../game";
import { useUiStore } from "../stores/ui";

export default {
  components: {
    Player,
    Token,
    RoleModal,
    ReminderModal,
  },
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
    seats() {
      return this.view.public.seats;
    },
    /** Demon bluffs for the storyteller; a player's own "other characters". */
    bluffs() {
      const bluffs = grimoireBluffs(this.view);
      if (bluffs) return bluffs.map((role) => role || {});
      return notebookBluffs(this.view).map((role) => role || {});
    },
    npcs() {
      return npcsInPlay(this.view);
    },
    /** Night order badges (storytellers only; empty for players). */
    nightNumbers() {
      return viewNightNumbers(this.view);
    },
  },
  data() {
    return {
      selectedSeat: null,
      selectedBluff: null,
      // the seat a swap, move or nomination starts from
      swap: null,
      move: null,
      nominate: null,
      isBluffsOpen: true,
      isNpcsOpen: true,
      // the bluffs were folded because the side panel opened in portrait
      bluffsFoldedForPanel: false,
    };
  },
  watch: {
    // on a phone held upright the side panel takes the space under the
    // circle, so the bluffs fold away while it is open (and come back after)
    "ui.isPanelOpen"(open) {
      if (open) {
        const portrait =
          typeof window !== "undefined" &&
          window.matchMedia?.("(orientation: portrait)").matches;
        if (!portrait || !this.isBluffsOpen) return;
        this.isBluffsOpen = false;
        this.bluffsFoldedForPanel = true;
      } else if (this.bluffsFoldedForPanel) {
        this.isBluffsOpen = true;
        this.bluffsFoldedForPanel = false;
      }
    },
  },
  methods: {
    formatNightReminder,
    toggleBluffs() {
      this.bluffsFoldedForPanel = false;
      this.isBluffsOpen = !this.isBluffsOpen;
    },
    toggleNpcs() {
      this.isNpcsOpen = !this.isNpcsOpen;
    },
    async removeNpc(roleId) {
      if (!this.isStoryteller) return;
      await this.send({ type: "removeNpc", roleId });
    },
    handleTrigger(seat, [method, params]) {
      if (typeof this[method] === "function") {
        this[method](seat, params);
      }
    },
    async claimSeat(seat) {
      if (this.view.me?.kind !== "player") return;
      await this.send({
        type: "claimSeat",
        seat: mySeat(this.view) === seat ? null : seat,
      });
    },
    openReminderModal(seat) {
      this.selectedSeat = seat;
      this.selectedBluff = null;
      this.ui.toggleModal("reminder");
    },
    openRoleModal(seat) {
      if (!canChooseSeatRole(this.view, seat)) return;
      this.selectedSeat = seat;
      this.selectedBluff = null;
      this.ui.toggleModal("role");
    },
    openBluffModal(index) {
      this.selectedSeat = null;
      this.selectedBluff = index;
      this.ui.toggleModal("role");
    },
    async removePlayer(seat) {
      if (!this.isStoryteller) return;
      const name = seatDisplayName(this.view, seat);
      // an occupied seat goes only with its player unseated, said explicitly
      const occupied = !!this.view.public.seatsById[seat]?.occupant;
      const question = occupied
        ? `${name} is sitting in this seat. Unseat them and remove the seat? They stay in the game and can claim another seat.`
        : `Do you really want to remove ${name}?`;
      if (await this.$dialog.confirm(question)) {
        // the seat may have gone while the dialog was open
        const now = this.view.public.seatsById[seat];
        if (!now) return;
        // someone sat down while the dialog was open: ask again
        if (!occupied && now.occupant) return this.removePlayer(seat);
        await this.send(
          occupied
            ? { type: "removeSeat", seat, unseat: true }
            : { type: "removeSeat", seat },
        );
      }
    },
    async swapPlayer(from, to) {
      if (!this.isStoryteller) return;
      if (to === undefined) {
        this.cancel();
        this.swap = from;
      } else {
        const a = this.swap;
        this.cancel();
        await this.send({ type: "swapSeats", a, b: to });
      }
    },
    async movePlayer(from, to) {
      if (!this.isStoryteller) return;
      if (to === undefined) {
        this.cancel();
        this.move = from;
      } else {
        const seat = this.move;
        this.cancel();
        await this.send({
          type: "moveSeat",
          seat,
          toIndex: this.view.public.seats.indexOf(to),
        });
      }
    },
    async nominatePlayer(from, to) {
      if (!this.isStoryteller) return;
      if (to === undefined) {
        const previous = this.nominate;
        this.cancel();
        if (from !== previous) {
          this.nominate = from;
        }
      } else {
        const nominator = this.nominate;
        this.cancel();
        await this.send({ type: "nominate", nominator, nominee: to });
      }
    },
    cancel() {
      this.move = null;
      this.swap = null;
      this.nominate = null;
    },
  },
};
</script>

<style lang="scss">
@use "sass:math";
@import "../vars.scss";

#townsquare {
  width: 100%;
  height: 100%;
  padding: 20px;
  display: flex;
  align-items: center;
  align-content: center;
  justify-content: center;
}

.circle {
  padding: 0;
  width: 100%;
  height: 100%;
  list-style: none;
  margin: 0;

  @media (orientation: portrait) {
    height: 100vw;
  }

  > li {
    position: absolute;
    left: 50%;
    height: 50%;
    transform-origin: 0 100%;
    pointer-events: none;

    &:hover {
      z-index: 25 !important;
    }
    // a seat with its menu open sits above the other seats and the bluffs
    // (z-index 50), which a narrower circle (a side panel open) can put
    // over the menu
    &:has(> .player > .menu) {
      z-index: 55 !important;
    }

    > .player {
      margin-left: -50%;
      width: 100%;
      pointer-events: all;
    }
    > .reminder {
      margin-left: calc(-25% - 2.5px);
      width: 50%;
      pointer-events: all;
    }
  }
}

@mixin on-circle($item-count) {
  $angle: math.div(360, $item-count);
  $rot: 0;

  // rotation and tooltip placement
  @for $i from 1 through $item-count {
    &:nth-child(#{$i}) {
      transform: rotate($rot * 1deg);
      @if $i - 1 <= math.div($item-count, 2) {
        // first half of players
        z-index: $item-count - $i + 1;
        // open menu on the left
        .player > .menu {
          left: auto;
          right: 110%;
          margin-right: 15px;
          &:before {
            border-left-color: black;
            border-right-color: transparent;
            right: auto;
            left: 100%;
          }
        }
        .player .overlay svg.hand.fa-hand-paper {
          transform: scaleX(-100%);
        }
        .player.hand-raised .overlay svg.hand.fa-hand-paper {
          transform: scaleX(-100%) rotateZ(45deg) translateY(-35%);
        }
        .fold-enter-active,
        .fold-leave-active {
          transform-origin: right center;
        }
        .fold-enter-from,
        .fold-leave-to {
          transform: perspective(200px) rotateY(-90deg);
        }
        // show ability tooltip on the left
        .ability {
          right: 120%;
          left: auto;
          &:before {
            border-right-color: transparent;
            border-left-color: black;
            right: auto;
            left: 100%;
          }
        }
      } @else {
        // second half of players
        z-index: $i - 1;
      }

      > * {
        transform: rotate($rot * -1deg);
      }

      // animation cascade
      .life,
      .token,
      .shroud,
      .night-order,
      .seat {
        animation-delay: ($i - 1) * 50ms;
        transition-delay: ($i - 1) * 50ms;
      }

      // move reminders closer to the sides of the circle
      $q: math.div($item-count, 4);
      $x: $i - 1;
      @if $x < $q or ($x >= math.div($item-count, 2) and $x < $q * 3) {
        .player {
          margin-bottom: -10% + 20% * (1 - math.div($x % $q, $q));
        }
      } @else {
        .player {
          margin-bottom: -10% + 20% * math.div($x % $q, $q);
        }
      }
    }
    $rot: $rot + $angle;
  }
}

@for $i from 1 through 20 {
  .circle.size-#{$i} > li {
    @include on-circle($item-count: $i);
  }
}

/***** Demon bluffs / NPCs *******/
#townsquare > .bluffs,
#townsquare > .npcs {
  position: absolute;
  &.bluffs {
    bottom: 10px;
  }
  &.npcs {
    top: 10px;
  }
  left: 10px;
  background: rgba(0, 0, 0, 0.5);
  border-radius: 10px;
  border: 3px solid black;
  filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
  transform-origin: bottom left;
  transform: scale(1);
  opacity: 1;
  transition: all 200ms ease-in-out;
  z-index: 50;

  > svg {
    position: absolute;
    top: 10px;
    right: 10px;
    cursor: pointer;
    &:hover {
      color: red;
    }
  }
  h3 {
    margin: 5px 1vh 0;
    display: flex;
    align-items: center;
    align-content: center;
    justify-content: center;
    span {
      flex-grow: 1;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    svg {
      cursor: pointer;
      flex-grow: 0;
      &.fa-times-circle {
        margin-left: 1vh;
      }
      &.fa-plus-circle {
        margin-left: 1vh;
        display: none;
      }
      &:hover path {
        fill: url(#demon);
        stroke-width: 30px;
        stroke: white;
      }
    }
  }
  ul {
    display: flex;
    align-items: center;
    justify-content: center;
    li {
      width: 14vh;
      height: 14vh;
      margin: 0 0.5%;
      display: inline-block;
      transition: all 250ms;
    }

    @media (orientation: portrait) {
      li {
        width: 16vw;
        height: 16vw;
      }
    }
  }
  &.closed {
    svg.fa-times-circle {
      display: none;
    }
    svg.fa-plus-circle {
      display: block;
    }
    ul li {
      width: 0;
      height: 0;
      .night-order {
        opacity: 0;
      }
      .token {
        border-width: 0;
      }
    }
  }
}

#townsquare.public > .bluffs {
  opacity: 0;
  transform: scale(0.1);
}

.npcs ul li .token:before {
  content: " ";
  opacity: 0;
  transition: opacity 250ms;
  background-image: url("../assets/x.webp");
  z-index: 2;
}

/**** Night reminders ****/
.night-order {
  position: absolute;
  width: 100%;
  cursor: pointer;
  opacity: 1;
  transition: opacity 200ms;
  display: flex;
  top: 0;
  align-items: center;
  pointer-events: none;

  &:after {
    content: " ";
    display: block;
    padding-top: 100%;
  }

  #townsquare.public & {
    opacity: 0;
    pointer-events: none;
  }

  &:hover ~ .token .ability {
    opacity: 0;
  }

  .description {
    display: flex;
    position: absolute;
    padding: 5px 10px 5px 30px;
    width: 350px;
    z-index: 25;
    font-size: 70%;
    background: rgba(0, 0, 0, 0.5);
    border-radius: 10px;
    border: 3px solid black;
    filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
    text-align: left;
    align-items: center;
    opacity: 0;
    transition: opacity 200ms ease-in-out;

    i.reminder-token {
      display: inline-block;
      vertical-align: middle;
      height: 20px;
      width: 20px;
      border: 1px solid white;
      border-radius: 50%;
      top: -2px;
      background: url("../assets/reminder.webp") no-repeat 50%;
      background-size: 100%;
    }

    &:before {
      transform: rotate(-90deg);
      transform-origin: center top;
      left: -98px;
      top: 50%;
      font-size: 100%;
      position: absolute;
      font-weight: bold;
      text-align: center;
      width: 200px;
    }

    &:after {
      content: " ";
      border: 10px solid transparent;
      width: 0;
      height: 0;
      position: absolute;
    }
  }

  &.first .description {
    right: 120%;
    background: linear-gradient(
      to right,
      $townsfolk 0%,
      rgba(0, 0, 0, 0.5) 20%
    );
    &:before {
      content: "First Night";
    }
    &:after {
      border-left-color: $townsfolk;
      margin-left: 3px;
      left: 100%;
    }
  }

  &.other .description {
    left: 120%;
    background: linear-gradient(to right, $demon 0%, rgba(0, 0, 0, 0.5) 20%);
    &:before {
      content: "Other Nights";
    }
    &:after {
      right: 100%;
      margin-right: 3px;
      border-right-color: $demon;
    }
  }

  em {
    font-style: normal;
    position: absolute;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: 3px solid black;
    filter: drop-shadow(0 0 6px rgba(0, 0, 0, 0.5));
    font-weight: bold;
    opacity: 1;
    pointer-events: all;
    transition: opacity 200ms;
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 3;
  }

  &.first em {
    left: -10%;
    background: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, $townsfolk 100%);
  }

  &.other em {
    right: -10%;
    background: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, $demon 100%);
  }

  em:hover + .description {
    opacity: 1;
  }

  // adjustment for npcs
  .npcs &.first {
    .description {
      right: auto;
      left: 40px;
      &:after {
        left: auto;
        right: 100%;
        margin-left: 0;
        margin-right: 3px;
        border-left-color: transparent;
        border-right-color: $townsfolk;
      }
    }
  }
}

#townsquare:not(.spectator) .npcs ul li:hover .token:before {
  opacity: 1;
}
</style>
