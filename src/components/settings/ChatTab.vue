<template>
  <!-- Chat (#309): voice and camera. The microphone and camera rows choose
       the device (#308, saved in this browser) and, in a live game with
       voice, carry the same switches as the quick toggles at the top right
       (VoiceToggles.vue), on the same voice state. The microphone's
       processing (#304, #305) and push to talk (#303) are saved in this
       browser, so they can be set outside a game too. -->
  <ul class="rows">
    <DeviceRow
      label="Microphone"
      test-id="settings-mic-device"
      :devices="lists.audioinput"
      :value="chosen('audioinput')"
      :saved="voice.devices.value.audioinput"
      @choose="(d) => choose('audioinput', d)"
    >
      <button
        v-if="voice.available.value"
        type="button"
        class="pill toggle-pill"
        data-test="settings-microphone"
        :aria-pressed="state.muted ? 'false' : 'true'"
        :aria-label="
          state.muted ? 'Unmute your microphone' : 'Mute your microphone'
        "
        :title="state.muted ? 'Unmute your microphone' : 'Mute your microphone'"
        :disabled="!canUseMic || pushToTalk"
        @click="voice.setMuted(!state.muted)"
      >
        <font-awesome-icon
          :icon="state.muted ? 'microphone-slash' : 'microphone'"
        />
      </button>
    </DeviceRow>
    <MicProcessingControls />
    <PushToTalkRow />
    <ToggleRow
      v-if="voice.available.value"
      label="Listen To Voice Chat"
      test-id="settings-listen"
      :on="!state.deafened"
      @toggle="voice.setDeafened(!state.deafened)"
    />
    <DeviceRow
      label="Camera"
      test-id="settings-camera-device"
      :devices="lists.videoinput"
      :value="chosen('videoinput')"
      :saved="voice.devices.value.videoinput"
      @choose="(d) => choose('videoinput', d)"
    >
      <button
        v-if="voice.available.value"
        type="button"
        class="pill toggle-pill"
        data-test="settings-camera"
        :aria-pressed="state.cameraWanted ? 'true' : 'false'"
        :aria-label="
          state.cameraWanted ? 'Turn your camera off' : 'Turn your camera on'
        "
        :title="
          state.cameraWanted ? 'Turn your camera off' : 'Turn your camera on'
        "
        :disabled="!state.canPublish"
        @click="voice.setCamera(!state.cameraWanted)"
      >
        <font-awesome-icon
          :icon="state.cameraWanted ? 'video' : 'video-slash'"
        />
      </button>
    </DeviceRow>
    <li class="setting-row run-setup">
      <span class="label">Microphone or Camera problems?</span>
      <button
        type="button"
        class="setup-button"
        data-test="run-media-setup"
        @click="ui.openMediaSetup('settings')"
      >
        Run the Setup
      </button>
    </li>
  </ul>
  <p
    v-if="!voice.available.value"
    class="empty"
    data-test="settings-chat-unavailable"
  >
    Your microphone settings apply whenever you speak. The rest show here during
    a live game with voice.
  </p>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount } from "vue";
import { useVoice } from "../../game/voice";
import {
  resolveDevice,
  useDeviceLists,
  type DeviceInfo,
  type InputKind,
} from "../../game/voice/devices";
import DeviceRow from "./DeviceRow.vue";
import MicProcessingControls from "./MicProcessingControls.vue";
import PushToTalkRow from "./PushToTalkRow.vue";
import ToggleRow from "./ToggleRow.vue";
import { useUiStore } from "../../stores/ui";
import { dialog } from "../../utils/dialog";

const voice = useVoice();
const ui = useUiStore();
const state = voice.state;
const pushToTalk = voice.pushToTalk;
/** As VoiceToggles: a mic needs voice on and a seat (not a spectator). */
const canUseMic = computed(
  () =>
    state.value.canPublish &&
    (state.value.status === "on" || state.value.status === "reconnecting"),
);

// the devices plugged in now (#308), kept up to date while the tab shows
const devices = useDeviceLists();
const lists = devices.lists;
onBeforeUnmount(devices.stop);

/**
 * The saved device as the browser lists it now (its id may have changed);
 * one that isn't plugged in shows as such (voice uses the default
 * meanwhile).
 */
const chosen = (kind: InputKind) => {
  const saved = voice.devices.value[kind];
  return resolveDevice(saved, lists.value[kind]).id ?? saved?.id ?? null;
};

const NAMES = { audioinput: "microphone", videoinput: "camera" } as const;

/** Applied at once, live: choosing from the list is the explicit act. */
async function choose(kind: InputKind, device: DeviceInfo | null) {
  if (!(await voice.setDevice(kind, device))) {
    dialog.toast(
      `Couldn't use that ${NAMES[kind]}: it's still the one before.`,
      {
        type: "error",
      },
    );
  }
}
</script>

<style scoped lang="scss">
.toggle-pill {
  border: 0;
  padding: 0;
  font: inherit;
  cursor: pointer;
  &:hover:not(:disabled),
  &:focus-visible {
    color: red;
  }
  &:focus-visible {
    outline: 2px solid white;
    outline-offset: 1px;
  }
  &:disabled {
    cursor: default;
    opacity: 0.5;
  }
}

.run-setup {
  margin-top: 6px;
}

.setup-button {
  flex: none;
  padding: 4px 14px;
  border: 0;
  border-radius: 9px;
  background: linear-gradient(to bottom, #7a48d8 0%, #4b2196 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.25),
    0 1px 3px #000;
  color: white;
  font: inherit;
  font-size: 105%;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    background: linear-gradient(to bottom, #8d5cec 0%, #5a2bb0 100%);
  }
  &:focus-visible {
    outline: 2px solid white;
    outline-offset: 1px;
  }
}
</style>
