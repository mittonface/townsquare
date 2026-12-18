<template>
  <!-- Game (#309): how the game shows for you, then the live game's own
       controls (Hosting for storytellers, Playing for everyone else). -->
  <ul class="rows">
    <ToggleRow
      label="Show App Tutorial Steps"
      test-id="show-tutorial"
      :on="!ui.isTutorialHidden"
      @toggle="ui.toggleTutorialHidden()"
    />
    <ToggleRow
      v-if="!isStoryteller"
      label="Show Night Order Tabs"
      test-id="show-night-orders"
      :on="layout.state.showNightOrders"
      @toggle="layout.toggleNightOrders()"
    />
    <ToggleRow
      v-if="isStoryteller && seated"
      label="Night Order on the Seats"
      :on="ui.isNightOrder"
      @toggle="ui.toggleNightOrder()"
    />
    <ActionRow
      v-if="seated"
      :label="ui.isPublic ? 'Show Grimoire' : 'Hide Grimoire'"
      icon="book-open"
      test-id="toggle-grimoire"
      @run="ui.toggleGrimoire()"
    />
  </ul>

  <!-- These are actions rather than settings: here until the cog menu
       takes them (#309). -->
  <h4>{{ isStoryteller ? "Hosting" : "Playing" }}</h4>
  <ul class="rows">
    <SettingRow v-if="live.ping" class="info">
      <template #label>
        {{ isStoryteller ? "Delay to Players" : "Delay to Host" }}
      </template>
      {{ live.ping }}ms
    </SettingRow>
    <SettingRow v-if="live.sessionId" label="Session" class="info">
      {{ live.sessionId }}
    </SettingRow>
    <ActionRow label="Copy Player Link" icon="copy" @run="copySessionUrl" />
    <template v-if="isStoryteller">
      <ActionRow
        v-if="showSendCharacters"
        label="Send Characters"
        icon="seedling"
        @run="sendCharacters"
      />
      <ToggleRow
        label="Secret Vote"
        test-id="secret-vote"
        :on="view.public.settings.secretVote"
        @toggle="setSecretVote"
      />
      <ToggleRow
        label="Voting Twice"
        test-id="two-votes"
        :on="view.public.settings.twoVotesEnabled"
        @toggle="setTwoVotes"
      />
      <ToggleRow
        v-if="voice.available.value"
        label="Cameras"
        test-id="cameras-allowed"
        :on="!view.public.cameras.off"
        @toggle="setCamerasOff"
      />
      <template v-if="!view.public.result">
        <ActionRow
          label="End Game: Good Wins"
          icon="flag-checkered"
          test-id="end-game-good"
          @run="endGame('good')"
        />
        <ActionRow
          label="End Game: Evil Wins"
          icon="flag-checkered"
          test-id="end-game-evil"
          @run="endGame('evil')"
        />
      </template>
      <ActionRow
        v-else
        label="New Game"
        icon="arrow-rotate-right"
        test-id="new-game"
        @run="newGame"
      />
      <!-- every seat's hand, and the storytellers' own (#277) -->
      <ActionRow
        v-if="seated || view.public.storytellerHands.length > 0"
        label="Lower All Hands"
        icon="hands"
        test-id="lower-all-hands"
        @run="lowerHands"
      />
    </template>
  </ul>
  <!-- Co-storytellers (live games) -->
  <ul v-if="isStoryteller" class="rows storytellers">
    <StorytellerList />
  </ul>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { Command } from "../../../engine/index.ts";
import {
  isStoryteller as storyteller,
  npcsInPlay,
  sendOrToast,
  useGame,
  useSession,
} from "../../game";
import { useVoice } from "../../game/voice";
import { useLayoutStore } from "../../stores/layout";
import { useUiStore } from "../../stores/ui";
import { dialog } from "../../utils/dialog.ts";
import StorytellerList from "../StorytellerList.vue";
import ActionRow from "./ActionRow.vue";
import SettingRow from "./SettingRow.vue";
import ToggleRow from "./ToggleRow.vue";

const game = useGame();
const { view } = game;
const session = useSession();
const live = session.state;
const ui = useUiStore();
const layout = useLayoutStore();
const voice = useVoice();
const send = (command: Command) => sendOrToast(game, command);

const isStoryteller = computed(() => storyteller(view.value));
const seated = computed(() => view.value.public.seats.length > 0);
const showSendCharacters = computed(() => {
  const npcs = npcsInPlay(view.value);
  return (
    npcs.some((npc) => npc.id === "gardener") &&
    !npcs.some((npc) => npc.id === "tor")
  );
});

function copySessionUrl() {
  const link = session.shareUrl();
  if (link) navigator.clipboard.writeText(link);
}

async function sendCharacters() {
  if (!isStoryteller.value) return;
  const popup =
    "Do you want to distribute assigned characters to all SEATED players?";
  if (!(await dialog.confirm(popup))) return;
  if (await send({ type: "sendCharacters" })) {
    // the 2-second highlight on the seats that were told
    ui.isRolesDistributed = true;
    setTimeout(() => {
      ui.isRolesDistributed = false;
    }, 2000);
  }
}

/** Record the winner (the server stores the game) after a confirmation. */
async function endGame(winner: "good" | "evil") {
  if (!isStoryteller.value || view.value.public.result) return;
  const side = winner === "good" ? "Good" : "Evil";
  const popup = `End the game with ${side} winning? Everyone will see the result and the game is recorded.`;
  if (!(await dialog.confirm(popup))) return;
  await send({ type: "endGame", winner });
}

/** Same players, seats and script; a new game. */
async function newGame() {
  if (!isStoryteller.value || !view.value.public.result) return;
  const popup =
    "Start a new game? Characters, reminders and votes are cleared; seats and players stay.";
  if (!(await dialog.confirm(popup))) return;
  await send({ type: "resetGame" });
}

async function lowerHands() {
  if (!isStoryteller.value) return;
  await send({ type: "lowerHands" });
}

/** Every camera in the game off, or on again (#129). */
async function setCamerasOff() {
  if (!isStoryteller.value) return;
  await send({ type: "setCamerasOff", off: !view.value.public.cameras.off });
}

async function setTwoVotes() {
  if (!isStoryteller.value) return;
  // turning it off also clears every seat's double vote
  await send({
    type: "setSetting",
    key: "twoVotesEnabled",
    value: !view.value.public.settings.twoVotesEnabled,
  });
}

function setSecretVote() {
  if (!isStoryteller.value) return;
  return send({
    type: "setSetting",
    key: "secretVote",
    value: !view.value.public.settings.secretVote,
  });
}
</script>
