<template>
  <div class="intro">
    <img :src="logoUrl" alt="" class="logo" />
    <div>
      Welcome to the (unofficial)
      <b>Virtual Town Square and Grimoire</b> for Blood on the Clocktower!
      Please add more players through the
      <button
        type="button"
        class="button"
        data-test="intro-menu"
        @click="ui.toggleMenu()"
      >
        <font-awesome-icon icon="gear" /> Menu
      </button>
      on the top right or by pressing <b>[A]</b>.<br />
      <div class="footer">
        This project is free and open source and can be found on
        <a href="https://github.com/nicholas-eden/townsquare" target="_blank"
          >GitHub</a
        >. It is not affiliated with The Pandemonium Institute. "Blood on the
        Clocktower" is a trademark of Steven Medway and The Pandemonium
        Institute.
      </div>
    </div>
    <img src="../assets/community-created-content.webp" alt="" class="ccc" />
    <a
      class="redirect"
      v-if="language === 'zh-CN'"
      href="https://clocktower.gstonegames.com"
    >
      <img src="../assets/gstone.webp" class="gstone" alt="" />
      你想使用中文版魔典吗？
    </a>
  </div>
</template>

<script lang="ts">
import { defineComponent } from "vue";
import { useUiStore } from "../stores/ui";

export default defineComponent({
  setup() {
    return { ui: useUiStore() };
  },
  data() {
    return {
      language: window.navigator.language,
      // files in public/ are served from the base path (see vite.config.mjs)
      logoUrl: `${import.meta.env.BASE_URL}static/apple-icon.png`,
    };
  },
});
</script>

<style scoped lang="scss">
.intro {
  text-align: center;
  width: 50%;
  font-size: 120%;
  position: absolute;
  padding: 10px;
  background: rgba(0, 0, 0, 0.5);
  border: 3px solid black;
  border-radius: 10px;
  z-index: 3;
  display: flex;
  justify-content: center;
  a {
    color: white;
  }
  // App.vue's .button look, on a real button
  .button {
    font: inherit;
    font-weight: bold;
    line-height: 170%;
    &:focus-visible {
      outline: 2px solid #008cf7;
      outline-offset: 2px;
    }
  }
  a.redirect {
    display: block;
    text-decoration: none;
    position: absolute;
    top: 100%;
    margin-top: 2vh;
    padding: 10px;
    background: rgba(0, 0, 0, 0.5);
    border: 3px solid black;
    border-radius: 10px;

    &:hover {
      color: red;
    }
    img {
      width: 120px;
      display: block;
      margin: auto auto 1vh;
    }
  }

  img.logo {
    position: absolute;
    bottom: 100%;
    width: 25vh;
    margin-bottom: 2vh;
    max-width: 192px;
    border-radius: 50%;
    box-shadow: 0 0 10px black;
    border: 3px solid black;
  }

  img.ccc {
    position: absolute;
    top: 100%;
    width: 25vh;
    margin-top: 2vh;
    max-width: 192px;
    filter: drop-shadow(0 0 10px black);
  }

  .footer {
    font-size: 60%;
    opacity: 0.75;
  }
}
</style>
