<template>
  <Modal
    class="vote-history"
    :show="ui.modals.voteHistory && isStoryteller"
    @close="ui.toggleModal('voteHistory')"
  >
    <font-awesome-icon
      @click="clear"
      icon="trash-can"
      class="clear"
      title="Clear vote history"
    />

    <h3>Vote history</h3>

    <table>
      <thead>
        <tr>
          <td>Time</td>
          <td>Nominator</td>
          <td>Nominee</td>
          <td>Type</td>
          <td>Votes</td>
          <td>Majority</td>
          <td>
            <font-awesome-icon icon="user-group" />
            Voters
          </td>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(record, index) in history"
          :key="index"
          data-test="vote-record"
        >
          <td>{{ time(record.at) }}</td>
          <td>{{ record.nominatorName }}</td>
          <td>
            {{ record.nomineeName }}
            <span
              v-if="onBlock.has(index)"
              class="on-block"
              data-test="vote-record-block"
              title="On the block at the end of the day"
            >
              on the block
            </span>
          </td>
          <td>{{ record.kind }}{{ record.secret ? " (secret)" : "" }}</td>
          <td>
            {{ record.count }}
            <font-awesome-icon icon="hand" />
          </td>
          <td>
            {{ record.majority }}
            <font-awesome-icon
              :icon="[
                'fas',
                record.count >= record.majority ? 'square-check' : 'square',
              ]"
            />
          </td>
          <td>
            {{ record.voters.join(", ") }}
          </td>
        </tr>
      </tbody>
    </table>
  </Modal>
</template>

<script>
import Modal from "./Modal.vue";
import { dayBlocks } from "../../../engine/index.ts";
import { isStoryteller, sendOrToast, useGame } from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  components: {
    Modal,
  },
  setup() {
    const game = useGame();
    return { game, view: game.view, ui: useUiStore() };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    history() {
      return this.view.grimoire?.voteHistory ?? [];
    },
    /** Indexes of the records that left their nominee on the block that day (#297). */
    onBlock() {
      const indexes = new Set();
      for (const day of dayBlocks(this.history).values()) {
        if (day.index !== null) indexes.add(day.index);
      }
      return indexes;
    },
  },
  methods: {
    clear() {
      return sendOrToast(this.game, { type: "clearVoteHistory" });
    },
    /** HH:MM of when a vote ended; empty if the host didn't say. */
    time(at) {
      if (at === undefined) return "";
      const date = new Date(at);
      const pad = (n) => n.toString().padStart(2, "0");
      return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    },
  },
};
</script>

<style lang="scss" scoped>
@import "../../vars.scss";

.clear {
  position: absolute;
  left: 20px;
  top: 15px;
  cursor: pointer;
  &:hover {
    color: red;
  }
}

h3 {
  margin: 0 40px 0 10px;
  svg {
    vertical-align: middle;
  }
}

table {
  border-spacing: 10px 0;
  margin-left: auto;
  margin-right: auto;
}

thead td {
  font-weight: bold;
  border-bottom: 1px solid white;
  text-align: center;
  padding: 0 3px;
}

tbody {
  td:nth-child(2) {
    color: $townsfolk;
  }
  td:nth-child(3) {
    color: $demon;
  }
  td:nth-child(5) {
    text-align: center;
  }
  td:nth-child(6) {
    text-align: center;
  }
}

.on-block {
  font-size: 75%;
  color: white;
  white-space: nowrap;
}
</style>
