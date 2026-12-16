<template>
  <Modal
    class="night-reference"
    :class="{
      storyteller: isStoryteller,
    }"
    @close="ui.toggleModal('nightOrder')"
    :show="ui.modals.nightOrder && sheet.roles > 0"
  >
    <font-awesome-icon
      @click="ui.toggleModal('reference')"
      icon="address-card"
      class="toggle"
      title="Show Character Reference"
    />
    <h3>
      Night Order
      <br />
      <font-awesome-icon icon="cloud-moon" />
      {{ edition.name || "Custom Script" }}
    </h3>
    <div class="night">
      <ul class="first">
        <li class="headline">First Night</li>
        <li v-for="role in sheet.first" :key="role.id" :class="[role.team]">
          <span class="name">
            {{ role.name }}
            <span class="player" v-if="role.players.length">
              <br />
              <small
                v-for="(player, index) in role.players"
                :class="{ dead: player.isDead }"
                :key="player.seat"
              >
                <template v-if="isStoryteller">
                  <div
                    class="option"
                    @click="setResponded(player.seat, role.id, role)"
                  >
                    {{ player.name }}
                    <font-awesome-icon
                      :icon="[
                        'fas',
                        role.responded[player.seat] ? 'check-square' : 'square',
                      ]"
                    />
                  </div>
                </template>
                <template v-else>{{
                  player.name + (role.players.length > index + 1 ? "," : "")
                }}</template>
              </small>
            </span>
          </span>
          <span
            class="icon"
            v-if="role.id"
            :style="{
              backgroundImage: cssUrl(getNightOrderImage(role)),
            }"
          ></span>
          <span
            class="reminder"
            v-if="role.reminder"
            v-html="formatNightReminder(role.reminder)"
          />
        </li>
      </ul>
      <ul class="other">
        <li class="headline">Other Nights</li>
        <li v-for="role in sheet.other" :key="role.id" :class="[role.team]">
          <span
            class="icon"
            v-if="role.id"
            :style="{
              backgroundImage: cssUrl(getNightOrderImage(role)),
            }"
          ></span>
          <span class="name">
            {{ role.name }}
            <span class="player" v-if="role.players.length">
              <br />
              <small
                v-for="(player, index) in role.players"
                :class="{ dead: player.isDead }"
                :key="player.seat"
              >
                <template v-if="isStoryteller">
                  <div
                    class="option"
                    @click="setResponded(player.seat, role.id, role)"
                  >
                    <font-awesome-icon
                      :icon="[
                        'fas',
                        role.responded[player.seat] ? 'check-square' : 'square',
                      ]"
                    />
                    {{ player.name }}
                  </div>
                </template>
                <template v-else>{{
                  player.name + (role.players.length > index + 1 ? "," : "")
                }}</template>
              </small>
            </span>
          </span>
          <span
            class="reminder"
            v-if="role.reminder"
            v-html="formatNightReminder(role.reminder)"
          />
        </li>
      </ul>
    </div>
  </Modal>
</template>

<script>
import formatNightReminder from "../../utils/formatNightReminder";
import cssUrl from "../../utils/cssUrl";
import Modal from "./Modal";
import { nightMarkerUrl } from "../../utils/assets";
import { getImage } from "../../utils/roleImage";
import {
  isStoryteller,
  roleById,
  scriptRoles,
  seatName,
  sendOrToast,
  useGame,
  viewNightOrder,
} from "../../game";
import { useUiStore } from "../../stores/ui";

// What the engine's night order leaves to the sheet: the markers' wording.
const MARKERS = {
  dusk: {
    name: "Dusk",
    firstNightReminder: "Start the Night Phase.",
    otherNightReminder: "Start the Night Phase.",
  },
  dawn: {
    name: "Dawn",
    firstNightReminder: "Wait a few seconds. End the Night Phase.",
    otherNightReminder: "Wait for a few seconds. End the Night Phase.",
  },
  minioninfo: {
    name: "Minion info",
    team: "minion",
    firstNightReminder:
      "If there are 7 or more players, wake all Minions: Show the *THIS IS THE DEMON* token. Point to the Demon. Show the *THESE ARE YOUR MINIONS* token. Point to the other Minions.",
  },
  demoninfo: {
    name: "Demon info & bluffs",
    team: "demon",
    firstNightReminder:
      "If there are 7 or more players, wake the Demon: Show the *THESE ARE YOUR MINIONS* token. Point to all Minions. Show the *THESE CHARACTERS ARE NOT IN PLAY* token. Show 3 not-in-play good character tokens.",
  },
};

export default {
  components: {
    Modal,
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
    edition() {
      return this.view.public.script.edition;
    },
    /** The engine's night order, as rows the template renders. */
    sheet() {
      const order = viewNightOrder(this.view);
      const progress = this.view.grimoire?.nightProgress ?? {};
      const row = (entry, night) => {
        const reminderKey = night + "Reminder";
        const marker = MARKERS[entry.id];
        const role = marker ? undefined : roleById(this.view, entry.id);
        const info = marker ?? role;
        if (!info) return null;
        return {
          id: entry.id,
          name: info.name,
          team: info.team,
          image: role,
          reminder: info[reminderKey],
          players: entry.seats.map((seat) => ({
            seat,
            name: seatName(this.view, seat),
            isDead: !!this.view.public.seatsById[seat]?.isDead,
          })),
          responded: Object.fromEntries(
            entry.seats.map((seat) => [seat, !!progress[seat]?.[entry.id]]),
          ),
        };
      };
      const rows = (entries, night) =>
        entries.map((entry) => row(entry, night)).filter(Boolean);
      return {
        roles: scriptRoles(this.view).length,
        first: rows(order.first, "firstNight"),
        other: rows(order.other, "otherNight"),
      };
    },
  },
  methods: {
    formatNightReminder,
    cssUrl,
    getNightOrderImage(row) {
      return row.image
        ? getImage(row.image, 0, this.ui)
        : nightMarkerUrl(row.id);
    },
    async setResponded(seat, roleId, row) {
      await this.send({
        type: "setNightResponded",
        seat,
        roleId,
        responded: !row.responded[seat],
      });
    },
  },
};
</script>

<style lang="scss" scoped>
@import "../../vars.scss";

.toggle {
  position: absolute;
  left: 20px;
  top: 15px;
  cursor: pointer;
  &:hover {
    color: red;
  }
}

@media (orientation: portrait) {
  .toggle {
    width: 20px;
    height: 15px;
  }
}

h3 {
  margin: 0 40px;
  svg {
    vertical-align: middle;
  }
  line-height: 90%;
}

h4 {
  text-transform: capitalize;
  display: flex;
  align-items: center;
  height: 20px;
  &:before,
  &:after {
    content: " ";
    width: 100%;
    height: 1px;
    border-radius: 2px;
  }
  &:before {
    margin-right: 15px;
  }
  &:after {
    margin-left: 15px;
  }
}

.storyteller small {
  display: block;
}

.fabled {
  .name {
    background: linear-gradient(90deg, $fabled, transparent 35%);
    .night .other & {
      background: linear-gradient(-90deg, $fabled, transparent 35%);
    }
  }
}
.loric {
  .name {
    background: linear-gradient(90deg, $loric, transparent 35%);
    .night .other & {
      background: linear-gradient(-90deg, $loric, transparent 35%);
    }
  }
}
.townsfolk {
  .name {
    background: linear-gradient(90deg, $townsfolk, transparent 35%);
    .night .other & {
      background: linear-gradient(-90deg, $townsfolk, transparent 35%);
    }
  }
}
.outsider {
  .name {
    background: linear-gradient(90deg, $outsider, transparent 35%);
    .night .other & {
      background: linear-gradient(-90deg, $outsider, transparent 35%);
    }
  }
}
.minion {
  .name {
    background: linear-gradient(90deg, $minion, transparent 35%);
    .night .other & {
      background: linear-gradient(-90deg, $minion, transparent 35%);
    }
  }
}
.demon {
  .name {
    background: linear-gradient(90deg, $demon, transparent 35%);
    .night .other & {
      background: linear-gradient(-90deg, $demon, transparent 35%);
    }
  }
}
ul {
  li {
    display: flex;
    width: 100%;
    margin-bottom: 3px;
    .icon {
      width: 5vh;
      background-size: 100%;
      background-position: 50%;
      background-repeat: no-repeat;
      flex-grow: 0;
      flex-shrink: 0;
      text-align: center;
      margin: -7px 2px -10px;
      &:after {
        content: " ";
        display: block;
        padding-top: 66%;
      }
    }
    .name {
      flex-grow: 0;
      flex-shrink: 0;
      width: 15%;
      text-align: right;
      font-size: 110%;
      padding: 5px;
      border-left: 1px solid rgba(255, 255, 255, 0.4);
      border-right: 1px solid rgba(255, 255, 255, 0.4);
      small {
        color: #888;
        margin-right: 5px;
        &.dead {
          text-decoration: line-through;
        }
      }
      @media (orientation: portrait) {
        font-size: 16px;
        line-height: 16px;
      }
    }
    .reminder {
      position: fixed;
      padding: 5px 10px;
      left: 50%;
      bottom: 0;
      width: 500px;
      z-index: 25;
      background: rgba(0, 0, 0, 0.75);
      border-radius: 10px;
      border: 3px solid black;
      filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
      text-align: left;
      pointer-events: none;
      opacity: 0;
      transition: opacity 200ms ease-in-out;
      margin-left: -250px;
      :deep(.reminder-token) {
        display: inline-block;
        vertical-align: middle;
        height: 20px;
        width: 20px;
        border: 1px solid black;
        border-radius: 50%;
        top: -2px;
        background: url("../../assets/reminder.webp") no-repeat 50%;
        background-size: 100%;
      }
    }
    &:hover .reminder {
      opacity: 1;
    }
  }
  &.legend {
    font-weight: bold;
    height: 20px;
    margin-top: 10px;
    li span {
      background: none;
      height: auto;
      font-family: inherit;
      font-size: inherit;
    }
    .icon:after {
      padding-top: 0;
    }
  }
}

.night {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  > *:first-child {
    margin-right: 2vh;
  }
  > * {
    flex-grow: 0;
    flex-wrap: nowrap;
    flex-direction: column;
  }
  .headline {
    display: block;
    font-weight: bold;
    border-bottom: 1px solid rgba(255, 255, 255, 0.4);
    padding: 5px 10px;
    border-radius: 0;
    text-align: center;

    @media (orientation: portrait) {
      font-size: 16px;
      line-height: 16px;
    }
  }
  .name {
    flex-grow: 1;
  }
  .first {
    .name {
      border-left: 0;
    }
  }
  .other {
    li .name {
      text-align: left;
      border-right: 0;
    }
  }
}

/** hide players when town square is set to "public" **/
#townsquare.public ~ .night-reference .modal .player {
  display: none;
}
</style>
