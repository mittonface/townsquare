<template>
  <div
    id="townsquare"
    data-test="townsquare"
    :data-grimoire="ui.isPublic ? 'hidden' : 'shown'"
    class="square"
    :class="{
      public: ui.isPublic,
      spectator: !isStoryteller,
      vote: view.public.nomination,
    }"
  >
    <ul
      class="circle"
      data-test="circle"
      :class="['size-' + seats.length]"
      :style="{
        '--side': side + 'px',
        '--camera-scale': ui.cameraSize / 100,
        '--token-scale': ui.tokenSize / 100,
      }"
    >
      <Player
        v-for="seat in seats"
        :key="seat"
        :seat="seat"
        :is-nominating="nominate === seat"
        :choosing="
          swap
            ? 'swap'
            : move
              ? 'move'
              : nominate
                ? 'nominate'
                : roshambo
                  ? 'roshambo'
                  : null
        "
        :is-from="(swap || move || nominate || roshambo) === seat"
        :token-menu-seat="tokenMenu"
        @trigger="handleTrigger(seat, $event)"
        :class="{
          from: (swap || move || nominate || roshambo) === seat,
          swap: !!swap,
          move: !!move,
          nominate: !!nominate,
          roshambo: !!roshambo,
          'can-roshambo': !!roshambo && isPlayerSeat(view, seat),
        }"
      ></Player>
    </ul>

    <!-- choosing a seat from an NPC's token (#359): the next token click -->
    <div
      v-if="isPickingSeat"
      class="seat-pick"
      data-test="seat-pick"
      role="status"
    >
      <font-awesome-icon icon="hat-wizard" />
      {{ ui.seatPick?.prompt }}
      <button
        type="button"
        data-test="seat-pick-cancel"
        @click="cancelSeatPick"
      >
        Cancel
      </button>
    </div>

    <!-- neighbours' private texts, as everyone notices them (#333) -->
    <WhisperEnvelopes />

    <!-- who points at whom in a pick vote (#355, #358) -->
    <PickArrows />

    <!-- Show Town Square (#243): the counts card over the circle -->
    <TownSquareCard />

    <ReminderModal :seat="selectedSeat"></ReminderModal>
    <RoleModal :seat="selectedSeat" :bluff="ui.selectedBluff"></RoleModal>
  </div>
</template>

<script>
import Player from "./Player.vue";
import ReminderModal from "./modals/ReminderModal.vue";
import RoleModal from "./modals/RoleModal.vue";
import TownSquareCard from "./TownSquareCard.vue";
import WhisperEnvelopes from "./WhisperEnvelopes.vue";
import PickArrows from "./PickArrows.vue";
import {
  canChooseSeatRole,
  hasTokenMenu,
  isPlayerSeat,
  isStoryteller,
  mySeat,
  seatDisplayName,
  sendOrToast,
  tokenClick,
  useGame,
} from "../game";
import { useUiStore } from "../stores/ui";

export default {
  components: {
    Player,
    RoleModal,
    ReminderModal,
    TownSquareCard,
    WhisperEnvelopes,
    PickArrows,
  },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
      isPlayerSeat,
      // not in data(): a reactive proxy of a ResizeObserver can't be used
      observer: /** @type {ResizeObserver | null} */ (null),
    };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    seats() {
      return this.view.public.seats;
    },
    /** The storyteller is choosing a seat for an NPC (#359): see seatPick. */
    isPickingSeat() {
      return !!this.ui.seatPick && this.isStoryteller && !this.ui.isPublic;
    },
    tokenMenuStays() {
      const seat = this.tokenMenu;
      return (
        seat === null ||
        (!this.ui.isPublic &&
          this.seats.includes(seat) &&
          hasTokenMenu(this.view, seat))
      );
    },
  },
  data() {
    return {
      selectedSeat: null,
      // the seat a swap, move, nomination or roshambo (#352) starts from
      swap: null,
      move: null,
      nominate: null,
      roshambo: /** @type {string | null} */ (null),
      // the seat whose token menu is open (#290): one at a time
      tokenMenu: /** @type {string | null} */ (null),
      // the circle's diameter, px: the smaller of the space's sides
      side: 0,
    };
  },
  mounted() {
    // the space between the edge tabs (and above a bottom sheet) changes
    // with the window and the panels docked beside it
    if (typeof ResizeObserver === "undefined") return;
    this.observer = new ResizeObserver(() => this.measure());
    this.observer.observe(this.$el);
    this.measure();
  },
  created() {
    // the token menu closes on a click elsewhere, or Escape (#290)
    if (typeof document === "undefined") return;
    document.addEventListener("click", this.clickAwayFromTokenMenu);
    document.addEventListener("keydown", this.escapeTokenMenu);
  },
  beforeUnmount() {
    this.observer?.disconnect();
    document.removeEventListener("click", this.clickAwayFromTokenMenu);
    document.removeEventListener("keydown", this.escapeTokenMenu);
  },
  watch: {
    // the BLUFFS panel (#148) chose a bluff slot for the role modal
    "ui.selectedBluff"(bluff) {
      if (bluff !== null) this.selectedSeat = null;
    },
    // the token menu goes with the grimoire (the town square view shows
    // the tokens face down), and with its seat or the last thing it offered
    tokenMenuStays(stays) {
      if (!stays) this.tokenMenu = null;
    },
  },
  methods: {
    /** The circle is as big as fits #townsquare, never an oval. */
    measure() {
      const el = this.$el;
      const style = getComputedStyle(el);
      const pad = (a, b) => parseFloat(style[a]) + parseFloat(style[b]);
      const w = el.clientWidth - pad("paddingLeft", "paddingRight");
      const h = el.clientHeight - pad("paddingTop", "paddingBottom");
      this.side = Math.max(Math.floor(Math.min(w, h)), 0);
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
      this.ui.selectedBluff = null;
      this.ui.toggleModal("reminder");
    },
    openRoleModal(seat) {
      if (!canChooseSeatRole(this.view, seat)) return;
      this.selectedSeat = seat;
      this.ui.selectedBluff = null;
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
        await this.sendNomination(this.nominate, to);
      }
    },
    /** `nominator` nominates `nominee`: the seat menu's, or the tokens'. */
    async sendNomination(nominator, nominee) {
      if (!this.isStoryteller) return;
      this.cancel();
      await this.send({ type: "nominate", nominator, nominee });
    },
    /**
     * A click on a seat's token (#290): open or close its menu, switch to
     * another token's, or (the storyteller, with a menu open) nominate the
     * clicked seat from the open one. Choosing a seat to swap, move or
     * nominate keeps its own clicks.
     */
    async tokenClick(seat) {
      if (this.isPickingSeat) return this.pickSeat(seat);
      if (
        this.ui.isPublic ||
        this.swap ||
        this.move ||
        this.nominate ||
        this.roshambo
      ) {
        return;
      }
      const action = tokenClick(this.view, this.tokenMenu, seat);
      if (action.type === "nominate") {
        await this.sendNomination(action.nominator, action.nominee);
      } else {
        this.tokenMenu = action.type === "open" ? action.seat : null;
      }
    },
    /**
     * Roshambo (#352): the token menu's Start roshambo picks the first
     * player (the Psychopath); a click on another player's seat picks the
     * opponent and starts it.
     */
    async roshamboPlayer(from, to) {
      if (!this.isStoryteller) return;
      if (to === undefined) {
        this.cancel();
        this.roshambo = from;
      } else {
        const a = this.roshambo;
        this.cancel();
        if (a && a !== to) await this.send({ type: "startRoshambo", a, b: to });
      }
    },
    /** A seat chosen for an NPC (#359): the Ug hat goes to it. */
    async pickSeat(seat) {
      const pick = this.ui.seatPick;
      this.cancelSeatPick();
      if (pick?.action === "ugHat") {
        await this.send({ type: "setUgHat", seat });
      }
    },
    cancelSeatPick() {
      this.ui.seatPick = null;
    },
    /** The token menu's Give the Ug hat / Take off the Ug hat (#359). */
    async setUgHat(seat, wear) {
      this.tokenMenu = null;
      await this.send({ type: "setUgHat", seat: wear === false ? null : seat });
    },
    /** The token menu's Nominate Self. */
    async nominateSelf(seat) {
      await this.sendNomination(seat, seat);
    },
    closeTokenMenu() {
      this.tokenMenu = null;
    },
    clickAwayFromTokenMenu(event) {
      if (this.tokenMenu === null) return;
      if (event.target?.closest?.("[data-token-menu-keep]")) return;
      this.tokenMenu = null;
    },
    escapeTokenMenu(event) {
      if (this.ui.seatPick && event.key === "Escape") this.cancelSeatPick();
      if (this.tokenMenu !== null && event.key === "Escape") {
        this.tokenMenu = null;
      }
    },
    cancel() {
      this.move = null;
      this.swap = null;
      this.nominate = null;
      this.roshambo = null;
      this.tokenMenu = null;
    },
  },
};
</script>

<style scoped lang="scss">
// the prompt while a seat is chosen for an NPC (#359), over the circle
.seat-pick {
  position: absolute;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100% - 32px);
  padding: 6px 12px;
  border-radius: 16px;
  background: rgba(0, 0, 0, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.5);
  color: white;
  button {
    padding: 2px 10px;
    border-radius: 12px;
    border: 1px solid white;
    background: transparent;
    color: white;
    font: inherit;
    cursor: pointer;
    &:hover,
    &:focus-visible {
      color: red;
      border-color: red;
    }
  }
}
</style>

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
  // always a true circle (never an oval): a square as big as the smaller
  // of the space's width and height, centred in it
  // --side (px) is set by TownSquare.vue: the smaller of the space's sides
  position: relative;
  flex: none;
  width: var(--side);
  height: var(--side);
  list-style: none;
  margin: 0;

  // Seats (#148): upright square cards on a circle that fills the town
  // square, their centres at --x / --y (-1..1, set by Player.vue), kept
  // far enough in for the card and its name label (the same inset all
  // round, so the radius is equal in x and y)
  > li {
    // the card is the size asked for (--card-want), or smaller where the
    // circle is too small for its neighbours to keep clear (--fit)
    --inset: 36px;
    --card: min(
      var(--card-want),
      calc(var(--fit) * (var(--side) / 2 - var(--inset)) / (1 + var(--fit) / 2))
    );
    --reach: calc(50% - var(--card) / 2 - var(--inset));
    // the character token's diameter: a share of the card, times this
    // browser's Token Size (#279, --token-scale)
    --token: calc(var(--card) * 0.58 * var(--token-scale, 1));
    position: absolute;
    width: var(--card);
    left: calc(50% + var(--x) * var(--reach));
    top: calc(50% + var(--y) * var(--reach));
    transform: translate(-50%, -50%);
    pointer-events: none;

    &:hover {
      z-index: 25 !important;
    }
    // a seat with its menu open sits above the other seats and the bluffs
    // (z-index 50), which a narrower circle (a side panel open) can put
    // over the menu
    &:has(> .player > .menu),
    &:has(> .player > .token-spot > .token-menu) {
      z-index: 55 !important;
    }

    > .player {
      width: 100%;
      pointer-events: all;
    }
  }
}

@mixin on-circle($item-count) {
  $angle: math.div(360, $item-count);
  $rot: 0;

  // stacking and tooltip placement (the seats themselves are placed by
  // their --x / --y)
  @for $i from 1 through $item-count {
    &:nth-child(#{$i}) {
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
        .player .overlay svg.hand.fa-hand {
          transform: scaleX(-100%);
        }
        .player.hand-raised .overlay svg.hand.fa-hand {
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

      // animation cascade
      .life,
      .token,
      .shroud,
      .night-order,
      .seat {
        animation-delay: ($i - 1) * 50ms;
        transition-delay: ($i - 1) * 50ms;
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

  // the order numbers (#279): small badges a third of the token across
  // (--token, from the seats, so they follow Token Size), centred on the
  // token's rim at ten and two o'clock, clear of the art and name. A floor
  // keeps the number legible on small tokens, but never past 60% of a tiny
  // one.
  --badge: max(
    min(14px, calc(var(--token, 60px) * 0.6)),
    calc(var(--token, 60px) * 0.32)
  );
  em {
    box-sizing: border-box;
    font-style: normal;
    position: absolute;
    top: 13%;
    width: var(--badge);
    height: var(--badge);
    transform: translate(-50%, -50%);
    border-radius: 50%;
    border: 2px solid black;
    filter: drop-shadow(0 0 4px rgba(0, 0, 0, 0.5));
    font-size: calc(var(--badge) * 0.58);
    font-weight: bold;
    line-height: 1;
    opacity: 1;
    pointer-events: all;
    transition: opacity 200ms;
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 3;
  }

  &.first em {
    left: 13%;
    background: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, $townsfolk 100%);
  }

  &.other em {
    left: 87%;
    background: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, $demon 100%);
  }

  em:hover + .description {
    opacity: 1;
  }
}
</style>
