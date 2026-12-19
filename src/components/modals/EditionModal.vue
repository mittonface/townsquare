<template>
  <Modal
    class="editions"
    :show="ui.modals.edition"
    @close="ui.toggleModal('edition')"
  >
    <div v-if="!isCustom">
      <h3>Select an edition:</h3>
      <ul class="editions">
        <li
          v-for="edition in editions"
          v-press
          class="edition"
          data-test="edition-option"
          :class="['edition-' + edition.id]"
          :style="{
            backgroundImage: cssUrl(editionUrl(edition.id)),
          }"
          :key="edition.id"
          @click="loadOfficial(edition)"
        >
          {{ edition.name }}
        </li>
        <li
          v-press
          class="edition edition-custom"
          data-test="edition-custom"
          @click="isCustom = true"
          :style="{
            backgroundImage: cssUrl(editionUrl('custom')),
          }"
        >
          Custom Script / Characters
        </li>
      </ul>
    </div>
    <div class="custom" v-else>
      <h3>Load custom script / characters</h3>
      To write your own custom script, you need to select the characters you
      want to play with in the official
      <a href="https://script.bloodontheclocktower.com/" target="_blank"
        >Script Tool</a
      >
      and then upload the generated JSON either directly here or provide a URL
      to a hosted file. There are also a multitude of existing popular custom
      scripts, many of which can be found at
      <a href="https://botcscripts.com/?sort=num_favs" target="_blank"
        >botcscripts.com</a
      >.<br />
      <br />
      To play with your own homebrew characters, please read
      <a :href="docsUrl" target="_blank">the documentation</a>
      on how to write a custom character JSON object.
      <b>Only load JSON files from sources that you trust!</b>
      <h3>Some popular custom scripts:</h3>
      <ul class="scripts">
        <li
          v-for="(script, index) in customs.teensyville"
          v-press
          data-test="custom-script"
          :key="index"
          @click="loadCustom(script)"
        >
          {{ script[0].name + " by " + script[0].author + " (Teensyville)" }}
        </li>
        <li
          v-for="(script, index) in customs.standard"
          v-press
          data-test="custom-script"
          :key="index + customs.teensyville.length"
          @click="loadCustom(script)"
        >
          {{ script[0].name + " by " + script[0].author }}
        </li>
      </ul>
      <input
        type="file"
        ref="upload"
        accept="application/json"
        @change="handleUpload"
      />
      <div class="button-group">
        <button
          type="button"
          class="button"
          data-test="custom-upload"
          @click="openUpload"
        >
          <font-awesome-icon icon="file-arrow-up" /> Upload JSON
        </button>
        <button
          type="button"
          class="button"
          data-test="custom-url"
          @click="promptURL"
        >
          <font-awesome-icon icon="link" /> Enter URL
        </button>
        <button
          type="button"
          class="button"
          data-test="custom-clipboard"
          @click="readFromClipboard"
        >
          <font-awesome-icon icon="clipboard" /> Use JSON from Clipboard
        </button>
        <button
          type="button"
          class="button"
          data-test="custom-back"
          @click="isCustom = false"
        >
          <font-awesome-icon icon="arrow-rotate-left" /> Back
        </button>
      </div>
    </div>
  </Modal>
</template>

<script>
import cssUrl from "../../utils/cssUrl";
import customsJSON from "../../customs.json";
import editionJSON from "../../../engine/reference/editions.json";
import { editionUrl } from "../../utils/assets";
import { sendOrToast, splitScript, useGame } from "../../game";
import { useUiStore } from "../../stores/ui";
import { CUSTOM_CHARACTER_DOCS_URL } from "../../utils/links.ts";
import { press } from "../../utils/press.ts";
import Modal from "./Modal.vue";

const message = (error) =>
  error instanceof Error ? error.message : String(error);

export default {
  components: {
    Modal,
  },
  directives: { press },
  setup() {
    const game = useGame();
    return {
      ui: useUiStore(),
      docsUrl: CUSTOM_CHARACTER_DOCS_URL,
      send: (command) => sendOrToast(game, command),
    };
  },
  data: function () {
    return {
      // each script: its _meta entry, then character ids
      customs:
        /** @type {Record<"teensyville" | "standard", [{ name: string; author: string }, ...string[]][]>} */ (
          customsJSON
        ),
      editions: editionJSON,
      isCustom: false,
    };
  },
  methods: {
    cssUrl,
    editionUrl,
    uploadInput() {
      return /** @type {HTMLInputElement} */ (this.$refs.upload);
    },
    openUpload() {
      this.uploadInput().click();
    },
    handleUpload() {
      const input = this.uploadInput();
      const file = input.files?.[0];
      if (file && file.size) {
        const reader = new FileReader();
        reader.addEventListener("load", () => {
          try {
            const roles = JSON.parse(String(reader.result));
            this.loadCustom(roles);
          } catch (e) {
            console.log(e);
            this.$dialog.alert("Error reading custom script: " + message(e));
          }
          input.value = "";
        });
        reader.readAsText(file);
      }
    },
    async promptURL() {
      const url = await this.$dialog.prompt(
        "Enter URL to a custom-script.json file",
      );
      if (url) {
        this.handleURL(url);
      }
    },
    async handleURL(url) {
      try {
        // network errors (offline, CORS, bad URL) reject here
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(
            `the server responded with ${res.status} ${res.statusText}`.trim(),
          );
        }
        const script = await res.json();
        await this.loadCustom(script);
      } catch (e) {
        console.log(e);
        this.$dialog.alert("Error loading custom script: " + message(e));
      }
    },
    async readFromClipboard() {
      try {
        const text = await navigator.clipboard.readText();
        const roles = JSON.parse(text);
        await this.loadCustom(roles);
      } catch (e) {
        console.log(e);
        this.$dialog.alert("Error reading custom script: " + message(e));
      }
    },
    async loadOfficial(edition) {
      // setEdition also clears the Fabled and Loric in play
      if (await this.send({ type: "setEdition", editionId: edition.id })) {
        this.close();
      }
    },
    /** Hand the script to the engine, which cleans and validates it. */
    async loadCustom(raw) {
      const script = splitScript(raw);
      if (!script) {
        this.$dialog.alert("Error reading custom script: it isn't a list");
        return;
      }
      if (!script.roles.length) return;
      if (await this.send({ type: "loadScript", ...script })) {
        this.isCustom = false;
        this.close();
      }
    },
    /** Close the modal once a script is chosen (as setEdition used to). */
    close() {
      if (this.ui.modals.edition) this.ui.toggleModal("edition");
    },
  },
};
</script>

<style scoped lang="scss">
ul.editions .edition {
  font-family: PiratesBay, sans-serif;
  letter-spacing: 1px;
  text-align: center;
  padding-top: 20%;
  background-position: center center;
  background-size: 80% auto;
  background-repeat: no-repeat;
  width: 45%;
  margin: 5px;
  font-size: 120%;
  text-shadow:
    -1px -1px 0 #000,
    1px -1px 0 #000,
    -1px 1px 0 #000,
    1px 1px 0 #000,
    0 0 5px rgba(0, 0, 0, 0.75);
  cursor: pointer;
  &:hover,
  &:focus-visible {
    color: red;
  }
}

ul.editions .edition:focus-visible,
.custom .scripts li:focus-visible {
  outline: 2px solid #008cf7;
  outline-offset: 2px;
}

.custom {
  text-align: center;
  input[type="file"] {
    display: none;
  }
  .scripts {
    list-style-type: disc;
    font-size: 120%;
    cursor: pointer;
    display: block;
    width: 50%;
    text-align: left;
    margin: 10px auto;
    li:hover,
    li:focus-visible {
      color: red;
    }
  }
}
</style>
