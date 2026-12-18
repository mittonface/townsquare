<template>
  <Modal class="role" :show="isDisplayed" @close="ui.toggleModal('role')">
    <ul class="heading">
      <li>
        <div class="button-group alignment">
          <span
            v-if="hasSeat"
            class="button alignment"
            :class="{
              townsfolk: alignment === 'Good',
              demon: alignment === 'Evil',
            }"
            @click="toggleAlignment"
            >{{ alignment }}</span
          >
        </div>
      </li>
      <li>
        <h3>
          Choose a new character for
          {{ hasSeat && seat ? seatDisplayName(view, seat) : "bluffing" }}:
        </h3>
      </li>
    </ul>
    <ul class="tokens">
      <li
        v-for="role in displayedRoles"
        data-test="role-option"
        :class="[role.team, { match: queryMatches(role.name) }]"
        :key="role.id || ''"
        @click="setRole(role, getAlignmentIndex(role))"
      >
        <Token :role="role" :alignment-index="getAlignmentIndex(role)" />
      </li>
    </ul>
    <div
      class="button-group"
      v-if="hasSeat && otherTravellers.length && isStoryteller"
    >
      <span
        class="button"
        :class="{ townsfolk: tab === 'editionRoles' }"
        @click="tab = 'editionRoles'"
      >
        Edition Roles
      </span>
      <span
        class="button"
        :class="{ townsfolk: tab === 'otherTravellers' }"
        @click="tab = 'otherTravellers'"
      >
        Other Travellers
      </span>
    </div>
    <input
      ref="searchInput"
      class="role-search"
      placeholder="Search"
      v-model="query"
      @keyup="keyup"
    />
  </Modal>
</template>

<script>
import Modal from "./Modal.vue";
import Token from "../Token.vue";
import { otherTravellers } from "../../../engine/scripts.ts";
import {
  alignmentFor,
  isStoryteller,
  myNotebook,
  notebookWithBluff,
  notebookWithRole,
  scriptRoles,
  seatDisplayName,
  seatToken,
  sendOrToast,
  useGame,
} from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  components: { Token, Modal },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  props: {
    /** The seat to choose a character for, or null for a bluff slot. */
    seat: { type: [String, null], default: null },
    /** The bluff slot (0..2) when `seat` is null. */
    bluff: { type: [Number, null], default: null },
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    hasSeat() {
      return !!this.seat && !!this.view.public.seatsById[this.seat];
    },
    availableRoles() {
      let roles = scriptRoles(this.view);
      if (!this.hasSeat) {
        // don't offer bluffs that are already on a seat
        const taken = new Set(
          this.view.public.seats.map((s) => seatToken(this.view, s).role?.id),
        );
        roles = roles.filter((role) => !taken.has(role.id));
      }
      return [...roles, {}];
    },
    otherTravellers() {
      return otherTravellers(this.view.public.script);
    },
    isDisplayed() {
      return this.ui.modals.role && (this.hasSeat || this.bluff !== null);
    },
    displayedRoles() {
      if (this.tab === "editionRoles" || !this.otherTravellers.length)
        return this.availableRoles;
      else return this.otherTravellers;
    },
  },
  data() {
    return {
      tab: "editionRoles",
      alignment: /** @type {"Regular" | "Good" | "Evil"} */ ("Regular"),
      query: "",
    };
  },
  methods: {
    seatDisplayName,
    async setRole(role, alignment) {
      const roleId = role.id || null;
      const seat = this.hasSeat ? this.seat : null;
      if (!seat) {
        await this.setBluff(role);
      } else if (this.isStoryteller) {
        const command = { type: "assignRole", seat, roleId };
        if (roleId && alignment) command.alignment = alignment;
        if (!(await this.send(command))) return;
      } else {
        // a player's guess, in their own notebook
        if (role.team === "traveller") return;
        const notebook = myNotebook(this.view);
        if (!notebook) return;
        await this.send({
          type: "saveNotebook",
          notebook: notebookWithRole(notebook, seat, roleId, alignment),
        });
      }
      this.ui.toggleModal("role");
    },
    async setBluff(role) {
      if (this.bluff === null) return;
      if (this.isStoryteller) {
        await this.send({
          type: "setBluff",
          index: this.bluff,
          roleId: role.id || null,
        });
      } else {
        // a player's "other characters", in their own notebook
        const notebook = myNotebook(this.view);
        if (!notebook) return;
        await this.send({
          type: "saveNotebook",
          notebook: notebookWithBluff(notebook, this.bluff, role.id || null),
        });
      }
    },
    toggleAlignment() {
      if (this.alignment === "Regular") this.alignment = "Good";
      else if (this.alignment === "Good") this.alignment = "Evil";
      else this.alignment = "Regular";
    },
    getAlignmentIndex(role) {
      return alignmentFor(this.alignment, role.team);
    },
    queryMatches(name) {
      // A search query matches if, after removing all non-word characters,
      // it is a case-insensitive prefix of the character name.
      const simplify = (str) => str.replaceAll(/\W+/g, "").toLowerCase();
      return simplify(name || "").startsWith(simplify(this.query));
    },
    keyup(event) {
      // Allow Escape for modal dialog dismissal.
      if (event.key === "Esc" || event.key === "Escape") return;
      if (event.key === "Control") this.toggleAlignment();

      event.stopPropagation();

      // If there's a unique match and the user presses Enter, select that role.
      if (event.key === "Enter") {
        const matchingRoles = this.displayedRoles.filter((r) =>
          this.queryMatches(r.name),
        );
        if (matchingRoles.length === 1) {
          const role = matchingRoles[0];
          this.setRole(role, this.getAlignmentIndex(role));
        }
      }
    },
  },
  watch: {
    isDisplayed(shown) {
      if (shown) {
        this.tab = "editionRoles";
        this.alignment = "Regular";
        this.query = "";
        this.$nextTick(() =>
          /** @type {HTMLInputElement | undefined} */ (
            this.$refs.searchInput
          )?.focus(),
        );
      }
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.modal {
  overflow-y: auto;
  overflow-x: hidden;
}

ul.heading {
  display: grid;
  justify-items: center;
  grid-template-columns: 1fr auto 1fr;
  grid-column-gap: 5px;
  li:nth-child(1) {
    margin-right: auto;
  }
}

ul.tokens li {
  border-radius: 50%;
  width: 6vw;
  margin: 1%;
  transition: transform 500ms ease;

  @media (orientation: portrait) {
    width: 8vh;
  }

  &.townsfolk {
    box-shadow:
      0 0 10px $townsfolk,
      0 0 10px #004cff;
  }
  &.outsider {
    box-shadow:
      0 0 10px $outsider,
      0 0 10px $outsider;
  }
  &.minion {
    box-shadow:
      0 0 10px $minion,
      0 0 10px $minion;
  }
  &.demon {
    box-shadow:
      0 0 10px $demon,
      0 0 10px $demon;
  }
  &.traveller {
    box-shadow:
      0 0 10px $traveller,
      0 0 10px $traveller;
  }
  &:hover {
    transform: scale(1.2);
    z-index: 10;
  }
  &:not(.match) {
    opacity: 0.4;
  }
}

#townsquare.spectator ul.tokens li.traveller {
  display: none;
}

input.role-search {
  display: block;
  width: 100%;
  background: transparent;
  border: solid white;
  border-width: 0 0 1px 0;
  outline: none;
  color: white;
  font-size: 1em;
  touch-action: none;

  &:not(:focus) {
    border-bottom-color: #777;
  }
}
</style>
