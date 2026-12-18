<template>
  <div
    v-if="viewingAs"
    class="view-as"
    role="status"
    data-test="view-as-banner"
    :data-bot="viewingAs"
  >
    <font-awesome-icon icon="eye" />
    <span class="text">
      Viewing as <strong data-test="view-as-name">{{ name }}</strong
      >: exactly what they see. What you do here, they do.
    </span>
    <button
      type="button"
      data-test="view-as-back"
      :disabled="busy"
      @click="back"
    >
      Back to my view
    </button>
  </div>
</template>

<script>
// "View as" a bot in a sandbox game (#248): while the server sends the
// storyteller a bot's view, this says so and switches back. The view itself
// (and so the whole page) is the bot's: src/game/remoteClient.ts.
import { useGame, useSession } from "../../game";
import { dialog } from "../../utils/dialog";

export default {
  setup() {
    return { view: useGame().view, session: useSession() };
  },
  data() {
    return { busy: false };
  },
  computed: {
    viewingAs() {
      return this.session.state.value.viewingAs;
    },
    name() {
      return this.view.me?.name ?? "a bot";
    },
  },
  methods: {
    async back() {
      this.busy = true;
      try {
        const result = await this.session.sandbox({
          kind: "viewAs",
          bot: null,
        });
        if (!result.ok) dialog.toast(result.error, { type: "error" });
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.view-as {
  position: fixed;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 90;
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 32px);
  padding: 6px 8px 6px 14px;
  border-radius: 8px;
  border: 2px solid #f5c518;
  background: rgba(40, 30, 0, 0.92);
  color: #fff;
  font-size: 14px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);

  .text {
    line-height: 1.3;
  }

  button {
    flex: none;
    font: inherit;
    font-size: 13px;
    color: #000;
    background: #f5c518;
    border: none;
    border-radius: 5px;
    padding: 5px 10px;
    cursor: pointer;
    &:hover {
      background: #ffd84a;
    }
    &:focus-visible {
      outline: 2px solid #fff;
      outline-offset: 2px;
    }
  }
}
</style>
