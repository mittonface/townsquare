<template>
  <div class="storyteller-notices">
    <div
      v-for="request in myRequests"
      :key="request.id"
      class="notice"
      role="alertdialog"
      data-test="promotion-request"
    >
      <p>{{ nameOf(request.from) }} invites you to be a co-storyteller.</p>
      <p>
        <small v-if="mySeatTaken">You will leave your seat.</small>
      </p>
      <div class="button-group">
        <button
          type="button"
          class="button townsfolk"
          data-test="promotion-accept"
          @click="respond(request, true)"
        >
          Accept
        </button>
        <button
          type="button"
          class="button"
          data-test="promotion-decline"
          @click="respond(request, false)"
        >
          Decline
        </button>
      </div>
    </div>
    <div
      v-if="canClaim"
      class="notice"
      role="alertdialog"
      data-test="storyteller-claim"
    >
      <p>The storyteller has left. Claim the storyteller role?</p>
      <p>
        <small v-if="mySeatTaken">You will leave your seat.</small>
      </p>
      <div class="button-group">
        <button
          type="button"
          class="button townsfolk"
          data-test="storyteller-claim-button"
          @click="claim"
        >
          Claim
        </button>
      </div>
    </div>
  </div>
</template>

<script>
// Co-storytellers, for everyone (ADR 0001 section 3): the invitation to
// become a co-storyteller, the offer to claim the role once no storyteller
// is left, and a notice when someone becomes a storyteller. The storyteller
// list is in the menu (StorytellerList.vue).
import { storytellerClaimsOpen } from "../../engine/slices/storytellers.ts";
import {
  BANSHEE_NOTICE,
  isStoryteller,
  mySeat,
  sendOrToast,
  useGame,
} from "../game";
import { dialog } from "../utils/dialog";

/** What everyone is told when the storyteller announces the Ferryman's act. */
export const FERRYMAN_NOTICE = "The Ferryman returns the dead's vote tokens";

/** What everyone is told when someone becomes a storyteller. */
export function noticeText(notice) {
  return notice.kind === "claimed"
    ? `${notice.name} claimed the storyteller role`
    : `${notice.name} is now a storyteller`;
}

export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    myRequests() {
      const me = this.view.me?.id;
      if (!me || isStoryteller(this.view)) return [];
      return this.view.requests.filter((r) => r.to === me);
    },
    canClaim() {
      return (
        !!this.view.me &&
        !isStoryteller(this.view) &&
        storytellerClaimsOpen(this.view.public, this.view.members)
      );
    },
    mySeatTaken() {
      return mySeat(this.view) !== null;
    },
    notice() {
      return this.view.public.storytellerNotice ?? null;
    },
    ghostVotesRestored() {
      return this.view.public.ghostVotesRestored ?? null;
    },
    bansheeAnnounced() {
      return this.view.public.bansheeAnnounced ?? null;
    },
  },
  watch: {
    // only news: a notice already there when the game is first seen isn't
    notice(notice, previous) {
      if (!notice || notice.version === previous?.version) return;
      if (!previous && this.view.version > notice.version) return;
      dialog.toast(noticeText(notice), { duration: 8000 });
    },
    // the Ferryman gave the dead their vote tokens back (#357), same rule
    ghostVotesRestored(notice, previous) {
      if (!notice || notice.version === previous?.version) return;
      if (!previous && this.view.version > notice.version) return;
      dialog.toast(FERRYMAN_NOTICE, { duration: 8000 });
    },
    // the storyteller announced the Banshee killed by the Demon (#351)
    bansheeAnnounced(notice, previous) {
      if (!notice || notice.version === previous?.version) return;
      if (!previous && this.view.version > notice.version) return;
      dialog.toast(BANSHEE_NOTICE, { duration: 8000 });
    },
  },
  methods: {
    nameOf(id) {
      return (
        this.view.members.find((m) => m.id === id)?.name || "A storyteller"
      );
    },
    respond(request, accept) {
      return this.send({
        type: "respondToPromotion",
        request: request.id,
        accept,
      });
    },
    claim() {
      return this.send({ type: "claimStoryteller" });
    },
  },
};
</script>

<style scoped lang="scss">
.storyteller-notices {
  position: fixed;
  left: 50%;
  top: 60px;
  transform: translateX(-50%);
  z-index: 250;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 90%;
}

.notice {
  background: rgba(0, 0, 0, 0.85);
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 10px;
  box-shadow: 2px 2px 20px 1px #000;
  padding: 10px 20px;
  text-align: center;

  p {
    margin: 0 0 5px;
  }

  .button-group {
    justify-content: center;
  }
}
</style>
