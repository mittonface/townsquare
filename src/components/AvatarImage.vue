<template>
  <picture
    v-if="avatar"
    class="avatar-image"
    data-test="avatar-image"
    :data-src="avatar.src"
  >
    <!-- the first frame for people who prefer reduced motion -->
    <source :srcset="avatar.still" media="(prefers-reduced-motion: reduce)" />
    <img :src="avatar.src" :alt="alt" draggable="false" decoding="async" />
  </picture>
  <div
    v-else
    class="avatar-image avatar-default"
    data-test="avatar-default"
    :aria-label="alt || undefined"
    :role="alt ? 'img' : undefined"
  >
    <span aria-hidden="true">{{ initial }}</span>
  </div>
</template>

<script>
// A member's or account's avatar (#150): the image, or with none the
// neutral default, their initial on a plain card. It fills its container
// (a square seat card, the storyteller's camera tile, the account window).
//
// `avatar` is `{ src, still }` (engine/avatars.ts): a member's `avatar` in
// a game view, or the account's. Animated avatars play, except for viewers
// who prefer reduced motion, who get `still` (the first frame) through
// <picture>'s media query, with no script.
export default {
  props: {
    /** `{ src, still }`, or null/undefined for the default. */
    avatar: { type: [Object, null], default: null },
    /** Whose avatar: its initial is the default, and the alt text. */
    name: { type: String, default: "" },
    /** The image's alt text; empty when a label next to it names them. */
    alt: { type: String, default: "" },
  },
  computed: {
    initial() {
      const first = [...this.name.trim()][0];
      return first ? first.toLocaleUpperCase() : "?";
    },
  },
};
</script>

<style scoped lang="scss">
.avatar-image {
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.avatar-default {
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at 50% 35%, #2a3150, #11152a);
  color: #e8d5a3;
  font-family: "Papyrus", serif;
  font-weight: bold;
  // scales with the card
  container-type: size;

  span {
    font-size: 55cqmin;
    line-height: 1;
  }
}
</style>
