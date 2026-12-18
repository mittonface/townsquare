<template>
  <Modal
    class="roles"
    :show="ui.modals.roles && nonTravellers >= 5"
    @close="ui.toggleModal('roles')"
  >
    <h3>Select the characters for {{ nonTravellers }} players:</h3>
    <ul class="tokens" v-for="(teamRoles, team) in roleSelection" :key="team">
      <li class="count" :class="[team]">
        {{ teamRoles.reduce((a, role) => a + count(role), 0) }} /
        {{ game[nonTravellers - 5][team] }}
      </li>
      <li
        v-for="role in teamRoles"
        data-test="roles-option"
        :class="[
          {
            selected: count(role),
            disabled: isDisabled(role),
          },
          role.team,
        ]"
        :key="role.id"
      >
        <Token
          v-press
          :role="role"
          :aria-label="role.name"
          :aria-pressed="count(role) ? 'true' : 'false'"
          @click="selection[role.id] = count(role) ? 0 : 1"
        />
        <font-awesome-icon
          icon="triangle-exclamation"
          v-if="role.setup || isDisabled(role)"
        />
        <div class="buttons" v-if="allowMultiple">
          <font-awesome-icon
            v-press
            icon="circle-minus"
            :aria-label="'Fewer ' + role.name"
            data-test="roles-minus"
            @click.stop="selection[role.id] = Math.max(0, count(role) - 1)"
          />
          <span>{{ count(role) > 1 ? "x" + count(role) : "" }}</span>
          <font-awesome-icon
            v-press
            icon="circle-plus"
            :aria-label="'More ' + role.name"
            data-test="roles-plus"
            @click.stop="selection[role.id] = count(role) + 1"
          />
        </div>
      </li>
    </ul>
    <label class="multiple" :class="{ checked: allowMultiple }">
      <font-awesome-icon :icon="allowMultiple ? 'square-check' : 'square'" />
      <input
        type="checkbox"
        name="allow-multiple"
        data-test="roles-multiple"
        v-model="allowMultiple"
      />
      Allow duplicate characters
    </label>
    <div class="bottom">
      <div class="button-group">
        <button
          type="button"
          class="button assign"
          data-test="roles-assign"
          v-if="isGardenerOrTorActive || ui.isMockAssignmentsAllowed"
          @click="assignRoles"
          :class="{ disabled: !canAssign }"
          :aria-disabled="canAssign ? undefined : 'true'"
        >
          <font-awesome-icon
            :icon="isGardenerOrTorActive ? 'masks-theater' : 'magnifying-glass'"
          />
          <template v-if="isGardenerOrTorActive">
            Assign {{ selectedRoles }} characters randomly
          </template>
          <template v-else> Mock assignment </template>
        </button>
        <button
          type="button"
          class="button assign-send"
          data-test="roles-assign-send"
          v-if="!isGardenerOrTorActive"
          @click="assignAndSendRoles"
          :class="{ disabled: !canAssign }"
          :aria-disabled="canAssign ? undefined : 'true'"
        >
          <font-awesome-icon icon="people-arrows" />
          Pass out {{ selectedRoles }} characters randomly
        </button>
        <button
          type="button"
          class="button shuffle"
          data-test="roles-shuffle"
          @click="selectRandomRoles"
        >
          <font-awesome-icon icon="shuffle" />
          Shuffle characters
        </button>
      </div>
      <div
        class="illegal warning"
        data-test="illegal-warning"
        v-if="isIllegalTokenSelected"
      >
        <font-awesome-icon icon="triangle-exclamation" />
        <span>
          Warning: there are characters selected cannot be sent to players! You
          will not be able to distribute characters until these characters are
          removed.
        </span>
      </div>
      <div class="setup warning" v-if="hasSelectedSetupRoles">
        <font-awesome-icon icon="triangle-exclamation" />
        <span>
          Warning: there are characters selected that modify the game setup! The
          randomizer does not account for these characters.
        </span>
      </div>
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal.vue";
import gameJSON from "./../../counts.json";
import Token from "./../Token.vue";
import {
  npcsInPlay,
  scriptRoles,
  seatRole,
  sendOrToast,
  shuffled,
  townStats,
  useGame,
} from "../../game";
import { useUiStore } from "../../stores/ui";
import { press } from "../../utils/press.ts";

const randomElement = (arr) => arr[Math.floor(Math.random() * arr.length)];

export default {
  components: {
    Token,
    Modal,
  },
  directives: { press },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  data: function () {
    return {
      // how many of each character are selected, by role id (the view is frozen)
      selection: {},
      game: gameJSON,
      allowMultiple: false,
    };
  },
  computed: {
    nonTravellers() {
      return townStats(this.view).nonTravellers;
    },
    /** The script's characters by team, without Travellers. */
    roleSelection() {
      /** @type {Record<string, import("../../../engine/index.ts").RoleDefinition[]>} */
      const groups = {};
      scriptRoles(this.view).forEach((role) => {
        if (role.team === "traveller") return;
        (groups[role.team] ??= []).push(role);
      });
      return groups;
    },
    /** Changes when the script does, to pick a new random selection. */
    scriptKey() {
      return this.view.public.script.roles.join(",");
    },
    selectedRoles() {
      return Object.values(this.roleSelection)
        .flat()
        .reduce((a, role) => a + this.count(role), 0);
    },
    hasSelectedSetupRoles() {
      return Object.values(this.roleSelection).some((roles) =>
        roles.some((role) => this.count(role) && role.setup),
      );
    },
    isGardenerOrTorActive() {
      return npcsInPlay(this.view).some(
        (npc) => npc.id === "gardener" || npc.id === "tor",
      );
    },
    isIllegalTokenSelected() {
      return Object.values(this.roleSelection).some((roles) =>
        roles.some((role) => this.count(role) && this.isDisabled(role)),
      );
    },
    canAssign() {
      return (
        this.selectedRoles === this.nonTravellers &&
        !!this.selectedRoles &&
        !this.isIllegalTokenSelected
      );
    },
  },
  methods: {
    count(role) {
      return this.selection[role.id] || 0;
    },
    selectRandomRoles() {
      const selection = {};
      const playerCount = Math.max(5, this.nonTravellers);
      const composition = this.game[playerCount - 5];
      Object.keys(composition).forEach((team) => {
        for (let x = 0; x < composition[team]; x++) {
          const available = (this.roleSelection[team] ?? []).filter(
            (role) => !selection[role.id],
          );
          if (available.length) {
            selection[randomElement(available).id] = 1;
          }
        }
      });
      this.selection = selection;
    },
    /** Shuffle the selected characters in the browser and give one to each non-Traveller seat. */
    async assignRoles() {
      if (!this.canAssign) return false;
      const bag = shuffled(
        Object.values(this.roleSelection)
          .flat()
          // a character selected more than once goes in the bag that many times
          .flatMap((role) => Array(this.count(role)).fill(role.id)),
      );
      const roles = {};
      this.view.public.seats.forEach((seat) => {
        if (
          seatRole(this.view, seat)?.role.team !== "traveller" &&
          bag.length
        ) {
          roles[seat] = bag.pop();
        }
      });
      if (!(await this.send({ type: "assignRoles", roles }))) return false;
      this.ui.toggleModal("roles");
      return true;
    },
    async assignAndSendRoles() {
      if (!this.canAssign) return;
      const { seats, seatsById } = this.view.public;
      const popup = seats.some((seat) => !seatsById[seat].occupant)
        ? "WARNING: Some players have not yet taken their seats. Are you sure you want to assign and distribute characters?"
        : "Do you want to assign and distribute characters to all players?";
      if (!(await this.$dialog.confirm(popup))) return;
      if (!(await this.assignRoles())) return;
      if (!(await this.send({ type: "sendCharacters" }))) return;
      // the 2-second highlight on the seats that were told
      this.ui.isRolesDistributed = true;
      setTimeout(() => {
        this.ui.isRolesDistributed = false;
      }, 2000);
    },
    isDisabled(role) {
      return (
        role.special &&
        role.special.some(
          (special) =>
            special.type === "selection" && special.name === "bag-disabled",
        )
      );
    },
  },
  mounted: function () {
    this.selectRandomRoles();
  },
  watch: {
    scriptKey() {
      this.selectRandomRoles();
    },
    nonTravellers() {
      this.selectRandomRoles();
    },
  },
};
</script>

<style lang="scss" scoped>
@import "../../vars.scss";

ul.tokens {
  padding-left: 5%;
  li {
    border-radius: 50%;
    width: 5vw;
    margin: 5px;
    filter: brightness(0.5);
    transition: all 250ms;

    @media (orientation: portrait) {
      width: 7vh;
    }

    &.disabled {
      box-shadow:
        0 0 10px gray,
        0 0 10px gray;
      .token {
        filter: grayscale(1);
      }
      .fa-triangle-exclamation {
        color: gold;
      }
    }
    &.selected {
      filter: none;
      .buttons {
        display: flex;
      }
      .fa-triangle-exclamation {
        display: block;
      }
    }
    &.townsfolk:not(.disabled) {
      box-shadow:
        0 0 10px $townsfolk,
        0 0 10px #004cff;
    }
    &.outsider:not(.disabled) {
      box-shadow:
        0 0 10px $outsider,
        0 0 10px $outsider;
    }
    &.minion:not(.disabled) {
      box-shadow:
        0 0 10px $minion,
        0 0 10px $minion;
    }
    &.demon:not(.disabled) {
      box-shadow:
        0 0 10px $demon,
        0 0 10px $demon;
    }
    &.traveller:not(.disabled) {
      box-shadow:
        0 0 10px $traveller,
        0 0 10px $traveller;
    }
    &:hover,
    &:focus-within {
      transform: scale(1.2);
      z-index: 10;
    }
    &:focus-within {
      filter: none;
    }
    .token[data-press]:focus-visible,
    svg[data-press]:focus-visible {
      outline: 2px solid #008cf7;
      outline-offset: 2px;
      border-radius: 50%;
    }
    .fa-triangle-exclamation {
      position: absolute;
      color: red;
      filter: drop-shadow(0 0 3px black) drop-shadow(0 0 3px black);
      top: 5px;
      right: -5px;
      font-size: 150%;
      display: none;
    }
    .buttons {
      display: none;
      position: absolute;
      top: 95%;
      text-align: center;
      width: 100%;
      z-index: 30;
      font-weight: bold;
      filter: drop-shadow(0 0 5px rgba(0, 0, 0, 1));
      span {
        flex-grow: 1;
      }
      svg {
        opacity: 0.25;
        cursor: pointer;
        &:hover {
          opacity: 1;
          color: red;
        }
      }
    }
  }
  .count {
    opacity: 1;
    position: absolute;
    left: 0;
    font-weight: bold;
    font-size: 75%;
    width: 5%;
    display: flex;
    align-items: center;
    justify-content: center;

    @media (orientation: portrait) {
      width: 8%;
    }

    &:after {
      content: " ";
      display: block;
      padding-top: 100%;
    }
    &.townsfolk {
      color: $townsfolk;
    }
    &.outsider {
      color: $outsider;
    }
    &.minion {
      color: $minion;
    }
    &.demon {
      color: $demon;
    }
  }
}

.roles .modal {
  .multiple {
    display: block;
    text-align: center;
    cursor: pointer;
    &.checked,
    &:hover,
    &:focus-within {
      color: red;
    }
    &.checked {
      margin-top: 10px;
    }
    svg {
      margin-right: 5px;
    }
    // out of sight, but still in the tab order
    input {
      position: absolute;
      opacity: 0;
      width: 1px;
      height: 1px;
      margin: 0;
    }
    &:focus-within {
      outline: 2px solid #008cf7;
      outline-offset: 2px;
    }
  }

  .bottom {
    display: flex;
    justify-content: center;
    align-items: center;
    .warning {
      position: absolute;
      bottom: 20px;
      z-index: 10;
      &.setup {
        color: red;
        right: 20px;
      }
      &.illegal {
        color: gold;
        right: 80px;
      }
      svg {
        font-size: 150%;
        vertical-align: middle;
      }
      span {
        display: none;
        text-align: center;
        position: absolute;
        right: -20px;
        bottom: 30px;
        width: 420px;
        background: rgba(0, 0, 0, 0.75);
        padding: 5px;
        border-radius: 10px;
        border: 2px solid black;
      }
      &:hover span {
        display: block;
      }
    }
  }
}
</style>
