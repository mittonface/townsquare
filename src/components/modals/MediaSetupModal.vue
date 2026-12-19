<template>
  <Modal class="media-setup" :show="ui.modals.mediaSetup" @close="dismiss">
    <!-- The private microphone and camera setup (#308): pick and test your
         devices where nobody else can see or hear you. The preview is local
         (src/game/voice/preview.ts never touches LiveKit); in voice, your
         live microphone and camera carry on as they were until you press
         Apply. Before voice first starts ("join" mode), its buttons join. -->
    <h3>Microphone and Camera Setup</h3>
    <div class="app-settings body" data-test="media-setup" :data-mode="mode">
      <div class="scroll">
        <p class="private" data-test="media-setup-private">
          <font-awesome-icon icon="eye-slash" />
          Only you can see and hear this.
          <template v-if="mode === 'join'">
            Voice chat starts when you choose below.
          </template>
        </p>
        <p v-if="liveNotice" class="notice" data-test="media-setup-live">
          {{ liveNotice }}
        </p>

        <h4>Microphone</h4>
        <ul class="rows">
          <DeviceRow
            label="Microphone"
            test-id="setup-mic-device"
            :devices="lists.audioinput"
            :value="staged.audioinput ?? null"
            :saved="voice.devices.value.audioinput"
            @choose="(d) => stage('audioinput', d)"
          />
          <li class="setting-row">
            <span class="label">Level</span>
            <span class="control">
              <button
                v-if="!preview.micOn.value"
                type="button"
                class="action"
                data-test="setup-mic-start"
                @click="startMic"
              >
                {{ micAllowed ? "Test Microphone" : "Allow Microphone" }}
              </button>
              <span
                v-else
                class="meter"
                role="meter"
                aria-label="Microphone level"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="Math.round(preview.level.value * 100)"
                data-test="setup-mic-level"
                ><span
                  class="bar"
                  :style="{
                    width: `${Math.round(preview.level.value * 100)}%`,
                  }"
                ></span
              ></span>
            </span>
          </li>
          <ToggleRow
            test-id="setup-loopback"
            :on="preview.loopback.value"
            :disabled="!preview.micOn.value"
            @toggle="preview.setLoopback(!preview.loopback.value)"
          >
            Hear Yourself <em class="note">· use headphones</em>
          </ToggleRow>
          <MicProcessingControls />
          <PushToTalkRow />
        </ul>
        <p v-if="micProblem" class="problem" data-test="setup-mic-error">
          {{ micProblem }}
        </p>

        <h4>Camera</h4>
        <ul class="rows">
          <DeviceRow
            label="Camera"
            test-id="setup-camera-device"
            :devices="lists.videoinput"
            :value="staged.videoinput ?? null"
            :saved="voice.devices.value.videoinput"
            @choose="(d) => stage('videoinput', d)"
          />
        </ul>
        <div class="camera">
          <video
            v-show="preview.camera.value"
            ref="video"
            class="preview"
            data-test="setup-camera-preview"
            muted
            playsinline
            autoplay
          ></video>
          <button
            v-if="!preview.camera.value"
            type="button"
            class="action"
            data-test="setup-camera-start"
            @click="startCamera"
          >
            {{ cameraAllowed ? "Preview Camera" : "Allow Camera" }}
          </button>
        </div>
        <p v-if="cameraPaused" class="notice" data-test="setup-camera-paused">
          Your camera is paused while you preview.
        </p>
        <p v-if="cameraProblem" class="problem" data-test="setup-camera-error">
          {{ cameraProblem }}
        </p>

        <h4>Speakers</h4>
        <ul class="rows">
          <DeviceRow
            v-if="speakerChoice"
            label="Speakers"
            test-id="setup-speaker-device"
            :devices="lists.audiooutput"
            :value="staged.audiooutput ?? null"
            :saved="voice.devices.value.audiooutput"
            @choose="(d) => stage('audiooutput', d)"
          />
          <li v-else class="setting-row info" data-test="setup-speaker-system">
            <span class="label">Speakers</span>
            <span class="control"
              >Your browser plays through the system output</span
            >
          </li>
          <ActionRow
            label="Play Test Sound"
            icon="volume-high"
            test-id="setup-test-sound"
            @run="preview.playTestSound(testSound)"
          />
        </ul>
      </div>
      <p v-if="applyProblem" class="problem" data-test="setup-apply-error">
        {{ applyProblem }}
      </p>
      <div class="footer">
        <template v-if="mode === 'join'">
          <button
            type="button"
            class="primary"
            data-test="setup-join-on"
            @click="finish('on')"
          >
            Join with mic on
          </button>
          <button
            type="button"
            data-test="setup-join-muted"
            @click="finish('muted')"
          >
            Join muted
          </button>
          <button type="button" data-test="setup-skip" @click="finish('skip')">
            Skip
          </button>
        </template>
        <template v-else>
          <button
            type="button"
            class="primary"
            data-test="setup-apply"
            :disabled="!changed || applying"
            @click="apply"
          >
            Apply
          </button>
          <button
            type="button"
            data-test="setup-close"
            @click="closeToSettings"
          >
            Close
          </button>
        </template>
      </div>
    </div>
  </Modal>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import Modal from "./Modal.vue";
import DeviceRow from "../settings/DeviceRow.vue";
import ToggleRow from "../settings/ToggleRow.vue";
import ActionRow from "../settings/ActionRow.vue";
import MicProcessingControls from "../settings/MicProcessingControls.vue";
import PushToTalkRow from "../settings/PushToTalkRow.vue";
import { useVoice } from "../../game/voice";
import { browserProcessing } from "../../game/voice/audioSettings";
import {
  DEVICE_KINDS,
  isIOS,
  refreshDevices,
  resolveDevice,
  supportsSpeakerChoice,
  useDeviceLists,
  type DeviceInfo,
  type DeviceKind,
  type InputKind,
} from "../../game/voice/devices";
import { createPreview, type PreviewError } from "../../game/voice/preview";
import { useUiStore } from "../../stores/ui";
import testSound from "../../assets/sounds/roles-notify.mp3";

const ui = useUiStore();
const voice = useVoice();
const mode = computed(() => ui.mediaSetupMode);
const ios = isIOS();
const speakerChoice = supportsSpeakerChoice();

const devices = useDeviceLists();
const lists = devices.lists;

/**
 * The private preview: reused for every opening, and stopped (every track
 * it made or cloned) whenever the setup closes.
 */
const preview = createPreview();

/** The devices picked here, not yet applied (undefined: system default). */
const staged = reactive<Partial<Record<DeviceKind, string>>>({});
const micAllowed = ref(false);
const cameraAllowed = ref(false);
const cameraPaused = ref(false);
const applying = ref(false);
const applyProblem = ref("");
/** This opening ended through its buttons (or the join was settled). */
let settled = false;
const video = ref<HTMLVideoElement | null>(null);

/** The device in use for `kind`: the saved one, as listed now. */
const applied = (kind: DeviceKind) =>
  resolveDevice(voice.devices.value[kind], lists.value[kind]).id;

const changed = computed(() =>
  DEVICE_KINDS.some((kind) => staged[kind] !== applied(kind)),
);

const inVoice = computed(() => {
  const s = voice.state.value;
  return voice.available.value && s.status !== "off" && s.canPublish;
});

/** In voice: what others get from you meanwhile (nothing from here). */
const liveNotice = computed(() => {
  if (!inVoice.value) return "";
  const s = voice.state.value;
  const mic = s.pushToTalk
    ? "they hear you only while you hold push to talk"
    : s.muted
      ? "your microphone is muted"
      : "people with you can still hear your microphone";
  const camera = s.cameraOn ? ", and see your camera" : "";
  return `You're in voice: ${mic}${camera}. Nothing you test here reaches them; new devices apply when you press Apply.`;
});

const PROBLEMS: Record<InputKind, Record<PreviewError, string>> = {
  audioinput: {
    denied:
      "Your browser blocked the microphone: allow it in the site settings (the padlock by the address).",
    not_found: "No microphone found: is it plugged in?",
    in_use: "Your microphone is in use by another app.",
    failed: "Couldn't start the microphone.",
  },
  videoinput: {
    denied:
      "Your browser blocked the camera: allow it in the site settings (the padlock by the address).",
    not_found: "No camera found: is it plugged in?",
    in_use: "Your camera is in use by another app.",
    failed: "Couldn't start the camera.",
  },
};
const micProblem = computed(() => {
  const error = preview.micError.value;
  return error ? PROBLEMS.audioinput[error] : "";
});
const cameraProblem = computed(() => {
  const error = preview.cameraError.value;
  return error ? PROBLEMS.videoinput[error] : "";
});

/** The permission is already granted (no prompt), where the browser says. */
async function granted(name: "microphone" | "camera"): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({
      name: name as PermissionName,
    });
    return status?.state === "granted";
  } catch {
    // Firefox has no "microphone" or "camera" permission names
    return false;
  }
}

/** The live track to preview, if it runs on the device being previewed. */
function liveFor(kind: InputKind): MediaStreamTrack | null {
  const live = voice.liveTrack(kind);
  if (!live) return null;
  // iOS: a second microphone capture would cut the live one
  if (kind === "audioinput" && ios) return live;
  return staged[kind] === applied(kind) ? live : null;
}

/** After a capture is allowed the browser lists every device, with names. */
async function relist() {
  await refreshDevices();
  for (const kind of DEVICE_KINDS) {
    if (staged[kind] === undefined) staged[kind] = applied(kind);
  }
}

/** The setup is open (async work after it closed does nothing). */
const isOpen = () => ui.modals.mediaSetup;

async function startMic() {
  if (!isOpen()) return;
  preview.resume();
  const ok = await preview.startMic({
    deviceId: staged.audioinput,
    processing: browserProcessing(voice.micProcessing.value),
    live: liveFor("audioinput"),
  });
  if (ok) {
    micAllowed.value = true;
    await relist();
  }
}

async function startCamera() {
  if (!isOpen()) return;
  const live = voice.liveTrack("videoinput");
  const same = staged.videoinput === applied("videoinput");
  // iOS: another camera stops the live one, so pause it first (#308)
  if (ios && live && !same && !cameraPaused.value) {
    cameraPaused.value = true;
    await voice.setCameraPaused(true);
  } else if (cameraPaused.value && same) {
    preview.stopCamera();
    cameraPaused.value = false;
    await voice.setCameraPaused(false);
  }
  if (!isOpen()) return;
  const ok = await preview.startCamera({
    deviceId: staged.videoinput,
    live: cameraPaused.value ? null : liveFor("videoinput"),
  });
  if (ok) {
    cameraAllowed.value = true;
    await relist();
  }
}

function stage(kind: DeviceKind, device: DeviceInfo | null) {
  staged[kind] = device?.id;
  applyProblem.value = "";
  if (kind === "audioinput" && preview.micOn.value) void startMic();
  if (kind === "videoinput" && preview.camera.value) void startCamera();
  if (kind === "audiooutput") preview.setOutput(device?.id);
}

// hear the processing (#304, #305) change: capture again with it
watch(
  () => voice.micProcessing.value,
  () => {
    if (preview.micOn.value && !liveFor("audioinput")) void startMic();
  },
);

watch(
  () => preview.camera.value,
  (track) => {
    const el = video.value;
    if (!el) return;
    el.srcObject = track ? new MediaStream([track]) : null;
  },
);

async function open() {
  settled = false;
  applyProblem.value = "";
  cameraPaused.value = false;
  for (const kind of DEVICE_KINDS) delete staged[kind];
  await refreshDevices();
  for (const kind of DEVICE_KINDS) staged[kind] = applied(kind);
  preview.setOutput(staged.audiooutput);
  // start at once only what the browser already allows: no prompt by itself
  const [mic, camera] = await Promise.all([
    granted("microphone"),
    granted("camera"),
  ]);
  micAllowed.value = mic;
  cameraAllowed.value = camera;
  if (!isOpen()) return;
  if (mic) void startMic();
  if (camera && (voice.state.value.cameraOn || mode.value === "join")) {
    void startCamera();
  }
}

/** Stop the preview, and resume a camera paused for it. */
function cleanUp() {
  preview.stop();
  if (cameraPaused.value) {
    cameraPaused.value = false;
    void voice.setCameraPaused(false);
  }
}

/** Save what was picked here (apply it to live tracks, if any). */
async function applyStaged(): Promise<boolean> {
  let ok = true;
  for (const kind of DEVICE_KINDS) {
    const id = staged[kind];
    if (id === applied(kind)) continue;
    const device = id
      ? lists.value[kind].find((d) => d.id === id) ?? null
      : null;
    if (id && !device) continue;
    if (!(await voice.setDevice(kind, device))) ok = false;
  }
  return ok;
}

async function apply() {
  applying.value = true;
  applyProblem.value = "";
  try {
    if (!(await applyStaged())) {
      applyProblem.value =
        "Couldn't switch to every device: the ones before are still in use.";
    }
  } finally {
    applying.value = false;
  }
}

/** First join: save, then join voice as chosen. */
async function finish(choice: "on" | "muted" | "skip") {
  if (settled) return;
  settled = true;
  // stop the preview first: on iOS it would hold the microphone
  cleanUp();
  if (choice !== "skip") await applyStaged();
  if (ui.modals.mediaSetup) ui.modals.mediaSetup = false;
  await voice.finishSetup(choice);
}

/** The Close button: back to App Settings, where the setup was opened. */
function closeToSettings() {
  settled = true;
  ui.openSettings("chat");
}

/** Closed any other way (the X, Escape): as Skip before the first join. */
function dismiss() {
  if (mode.value === "join") void finish("skip");
  else ui.modals.mediaSetup = false;
}

watch(
  () => ui.modals.mediaSetup,
  (show, was) => {
    if (show && !was) void open();
    else if (!show && was) {
      cleanUp();
      if (mode.value === "join" && !settled) {
        settled = true;
        void voice.finishSetup("skip");
      }
    }
  },
  { immediate: true },
);

// left the game while it was waiting to join: nothing to join any more
watch(
  () => voice.setupNeeded.value,
  (needed, was) => {
    if (was && !needed && mode.value === "join" && ui.modals.mediaSetup) {
      settled = true;
      ui.modals.mediaSetup = false;
    }
  },
);

onBeforeUnmount(() => {
  cleanUp();
  devices.stop();
});
</script>

<style lang="scss">
@use "../settings/rows.scss";
</style>

<style scoped lang="scss">
h3 {
  margin: 0 40px 10px;
}

.body {
  display: flex;
  flex-direction: column;
  width: min(640px, 85vw);
  max-height: calc(80vh - 60px);
  text-align: left;
}

// the footer's buttons stay in view
.scroll {
  min-height: 0;
  overflow-y: auto;
  padding: 0 2px;
}

.private {
  margin: 0 8px 6px;
  opacity: 0.85;
  svg {
    margin-right: 4px;
  }
}

.notice,
.problem {
  margin: 4px 8px;
  padding: 4px 8px;
  border-radius: 4px;
  font-size: 90%;
}
.notice {
  background: rgba(108, 60, 201, 0.35);
}
.problem {
  background: rgba(160, 20, 20, 0.45);
}

.note {
  font-size: 80%;
  opacity: 0.75;
}

.meter {
  display: inline-block;
  width: min(260px, 40vw);
  height: 10px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.15);
  overflow: hidden;
  .bar {
    display: block;
    height: 100%;
    background: linear-gradient(to right, #3fbf5f, #e0a93a 80%, #e04a3a);
    transition: width 60ms linear;
  }
}

.camera {
  display: flex;
  justify-content: center;
  margin: 6px 8px;
  .preview {
    width: min(320px, 70vw);
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 8px;
    background: black;
    // as your own camera tile: a mirror
    transform: scaleX(-1);
  }
}

.action,
.footer button {
  padding: 4px 14px;
  border: 0;
  border-radius: 9px;
  background: linear-gradient(to bottom, #3a3a3a 0%, #111 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.2),
    0 1px 3px #000;
  color: white;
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
  &.primary {
    background: linear-gradient(to bottom, #7a48d8 0%, #4b2196 100%);
    &:hover:not(:disabled),
    &:focus-visible {
      color: white;
      background: linear-gradient(to bottom, #8d5cec 0%, #5a2bb0 100%);
    }
  }
}

.footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.15);
}
</style>
