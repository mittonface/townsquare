<template>
  <!-- General (#309): how the app looks and sounds in this browser. -->
  <ul class="rows">
    <!-- the seat cards (camera feeds) and the tokens, each scaled on its
         own (#279): this browser only -->
    <SliderRow
      v-if="seated"
      label="Camera Size"
      test-id="camera-size"
      :value="ui.cameraSize"
      :min="CAMERA_SIZE.min"
      :max="CAMERA_SIZE.max"
      :step="CAMERA_SIZE.step"
      down-label="Smaller cameras"
      up-label="Larger cameras"
      @set="ui.setCameraSize"
    />
    <SliderRow
      v-if="seated"
      label="Token Size"
      test-id="token-size"
      :value="ui.tokenSize"
      :min="TOKEN_SIZE.min"
      :max="TOKEN_SIZE.max"
      :step="TOKEN_SIZE.step"
      down-label="Smaller tokens"
      up-label="Larger tokens"
      @set="ui.setTokenSize"
    />
    <SettingRow v-if="seated" label="Zoom" data-test="zoom">
      <button
        type="button"
        class="icon"
        data-test="zoom-out"
        aria-label="Zoom out"
        title="Zoom out"
        @click="ui.setZoom(ui.zoom - 1)"
      >
        <font-awesome-icon icon="magnifying-glass-minus" />
      </button>
      <button
        type="button"
        class="icon"
        data-test="zoom-in"
        aria-label="Zoom in"
        title="Zoom in"
        @click="ui.setZoom(ui.zoom + 1)"
      >
        <font-awesome-icon icon="magnifying-glass-plus" />
      </button>
      <span class="readout">{{ Math.round(100 + ui.zoom * 10) }}%</span>
    </SettingRow>
    <ActionRow label="Background Image" icon="image" @run="setBackground" />
    <ToggleRow
      label="Show Animations"
      :on="!ui.isStatic"
      @toggle="ui.toggleStatic()"
    />
    <ToggleRow
      v-if="isCustomScript"
      label="Show Custom Images"
      :on="ui.isImageOptIn"
      @toggle="imageOptIn"
    />
    <ToggleRow
      label="Use Unofficial Art"
      :on="ui.isArtUnofficial"
      @toggle="ui.toggleUnofficial()"
    />
    <ToggleRow
      label="Sound Effects"
      test-id="sound-effects"
      :on="!ui.isMuted"
      @toggle="ui.toggleMuted()"
    />
    <ActionRow
      label="Reset Panel Layout"
      icon="arrow-rotate-left"
      test-id="reset-layout"
      @run="layout.reset()"
    />
  </ul>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useGame } from "../../game";
import { CAMERA_SIZE, TOKEN_SIZE, useUiStore } from "../../stores/ui";
import { useLayoutStore } from "../../stores/layout";
import { dialog } from "../../utils/dialog.ts";
import ActionRow from "./ActionRow.vue";
import SettingRow from "./SettingRow.vue";
import SliderRow from "./SliderRow.vue";
import ToggleRow from "./ToggleRow.vue";

const { view } = useGame();
const ui = useUiStore();
const layout = useLayoutStore();

const seated = computed(() => view.value.public.seats.length > 0);
const isCustomScript = computed(
  () => view.value.public.script.edition.id === "custom",
);

async function setBackground() {
  const background = await dialog.prompt("Enter custom background URL");
  if (background || background === "") ui.setBackground(background);
}

async function imageOptIn() {
  const popup =
    "Are you sure you want to allow custom images? A malicious script file author might track your IP address this way.";
  if (ui.isImageOptIn || (await dialog.confirm(popup))) {
    ui.toggleImageOptIn();
  }
}
</script>
