<template>
  <!-- One piece of a night wake's message or answer (#389): an info card
       (a coloured text card with an icon of our own), a quick reply, a
       number, a player, a character or custom text. -->
  <span
    class="wake-chip"
    :class="[`kind-${chip.kind}`, card ? `tone-${card.tone}` : '']"
    data-test="wake-chip"
    :data-kind="chip.kind"
    :data-value="value"
  >
    <img
      v-if="card?.image"
      class="art"
      :src="card.image === 'demon' ? demonInfo : minionInfo"
      alt=""
    />
    <font-awesome-icon v-else-if="icon" :icon="icon" class="icon" />
    <span
      v-else-if="roleImage"
      class="role-icon"
      :style="{ backgroundImage: cssUrl(roleImage) }"
    ></span>
    <span class="text">{{ text }}</span>
  </span>
</template>

<script>
import demonInfo from "../assets/demoninfo.webp";
import minionInfo from "../assets/minioninfo.webp";
import cssUrl from "../utils/cssUrl";
import { getImage } from "../utils/roleImage";
import { chipText, infoCard, roleById, useGame, WAKE_REPLIES } from "../game";
import { useUiStore } from "../stores/ui";

/** The icon for each kind of chip that has one icon. */
const KIND_ICONS = {
  number: "hashtag",
  seat: "user",
  character: "masks-theater",
  text: "comment-dots",
};

export default {
  props: {
    /** A WakeChip (as stored) or a WakeChipInput (being written). */
    chip: {
      type: /** @type {import("vue").PropType<import("../../engine/index.ts").WakeChip | import("../../engine/index.ts").WakeChipInput>} */ (
        Object
      ),
      required: true,
    },
  },
  setup() {
    const game = useGame();
    return { view: game.view, ui: useUiStore(), demonInfo, minionInfo };
  },
  computed: {
    card() {
      return this.chip.kind === "card" ? infoCard(this.chip.card) : null;
    },
    text() {
      return chipText(this.view, this.chip);
    },
    /** What tests read: the reply, number, seat, role, text or card. */
    value() {
      const c = this.chip;
      switch (c.kind) {
        case "reply":
          return c.reply;
        case "number":
          return String(c.value);
        case "seat":
          return c.seat;
        case "character":
          return c.role;
        case "card":
          return c.card;
        default:
          return c.text;
      }
    },
    icon() {
      const chip = this.chip;
      if (chip.kind === "card") return infoCard(chip.card).icon;
      if (chip.kind === "reply") {
        return WAKE_REPLIES.find((r) => r.reply === chip.reply)?.icon;
      }
      if (chip.kind === "character" && this.roleImage) return null;
      return KIND_ICONS[chip.kind];
    },
    roleImage() {
      if (this.chip.kind !== "character") return null;
      const role = roleById(this.view, this.chip.role);
      return role ? getImage(role, 0, this.ui) : null;
    },
  },
  methods: { cssUrl },
};
</script>

<style scoped lang="scss">
.wake-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35em;
  padding: 0.2em 0.6em;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.5);
  background: rgba(0, 0, 0, 0.45);
  color: white;
  line-height: 1.2;
  max-width: 100%;

  .text {
    overflow-wrap: anywhere;
  }

  .icon {
    flex: none;
  }

  // the night sheet's red and orange art, on a pale disc so it reads on red
  .art {
    flex: none;
    width: 1.3em;
    height: 1.3em;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.85);
    object-fit: contain;
  }

  .role-icon {
    flex: none;
    width: 1.6em;
    height: 1.6em;
    margin: -0.25em 0;
    background: center / contain no-repeat;
  }
}

.kind-text .text {
  font-style: italic;
  white-space: pre-wrap;
}

// info cards: our own colours, wording and icon (never the official art)
.kind-card {
  border-color: rgba(255, 255, 255, 0.75);
  font-variant: small-caps;
  letter-spacing: 0.02em;
  box-shadow: inset 0 0 12px rgba(0, 0, 0, 0.45);
}

.tone-ember {
  background: linear-gradient(160deg, #8a3d17, #4a1d0a);
}
.tone-sea {
  background: linear-gradient(160deg, #1e5aa8, #0c2852);
}
.tone-blood {
  background: linear-gradient(160deg, #a5141c, #4d070b);
}
.tone-violet {
  background: linear-gradient(160deg, #6b2f9c, #30124a);
}
.tone-moss {
  background: linear-gradient(160deg, #3d7a2b, #183811);
}
</style>
