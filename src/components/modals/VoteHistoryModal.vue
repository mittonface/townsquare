<template>
  <Modal
    class="vote-history"
    :show="ui.modals.voteHistory && isStoryteller"
    @close="ui.toggleModal('voteHistory')"
  >
    <font-awesome-icon
      @click="clear"
      icon="trash-alt"
      class="clear"
      title="Clear vote history"
    />

    <h3>Vote history</h3>

    <table>
      <thead>
        <tr>
          <td>Nominator</td>
          <td>Nominee</td>
          <td>Type</td>
          <td>Votes</td>
          <td>Majority</td>
          <td>
            <font-awesome-icon icon="user-friends" />
            Voters
          </td>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(record, index) in history" :key="index">
          <td>{{ record.nominatorName }}</td>
          <td>{{ record.nomineeName }}</td>
          <td>{{ record.kind }}{{ record.secret ? " (secret)" : "" }}</td>
          <td>
            {{ record.count }}
            <font-awesome-icon icon="hand-paper" />
          </td>
          <td>
            {{ record.majority }}
            <font-awesome-icon
              :icon="[
                'fas',
                record.count >= record.majority ? 'check-square' : 'square',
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
import Modal from "./Modal";
import { clearVoteHistory, isStoryteller, useGame } from "../../game";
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
  },
  methods: {
    clear() {
      // GAP: clearVoteHistory (local only: rewrites the local state)
      const result = clearVoteHistory(this.game);
      if (!result.ok) this.$dialog.toast(result.error, { type: "error" });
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
  td:nth-child(1) {
    color: $townsfolk;
  }
  td:nth-child(2) {
    color: $demon;
  }
  td:nth-child(4) {
    text-align: center;
  }
  td:nth-child(5) {
    text-align: center;
  }
}
</style>
