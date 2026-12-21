<template>
  <div class="landing" data-test="landing" @keyup.stop="">
    <img :src="logoUrl" alt="" class="logo" />
    <div class="card">
      <h2>Virtual Town Square and Grimoire</h2>
      <p class="tagline">
        The (unofficial) town square and grimoire for Blood on the Clocktower
      </p>

      <p v-if="!account.loaded" class="note" data-test="landing-loading">
        Loading...
      </p>

      <!-- opened from a reset email's link (#331): a new password first -->
      <div v-else-if="account.resetToken" data-test="account">
        <ResetPasswordForm />
      </div>

      <!-- signed out: only sign in or register -->
      <div v-else-if="!account.account" data-test="account">
        <SignInForm :reason="account.signInReason" />
      </div>

      <!-- signed in: join a game or host one -->
      <div v-else class="signed-in" data-test="landing-signed-in">
        <p class="who">
          Signed in as <strong>{{ account.account.displayName }}</strong>
        </p>
        <VerifyEmailNudge />
        <form class="join" data-test="join-form" @submit.prevent="join">
          <label for="landing-session">Join a live game</label>
          <div class="row">
            <input
              id="landing-session"
              v-model="sessionInput"
              class="input"
              type="text"
              placeholder="Session id or link"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              data-test="join-input"
            />
            <button
              type="submit"
              class="button townsfolk"
              :disabled="busy || !sessionInput.trim()"
              data-test="join-submit"
            >
              Join
            </button>
          </div>
        </form>
        <p class="or">or</p>
        <button
          type="button"
          class="button demon host"
          :disabled="busy"
          data-test="host-button"
          @click="host"
        >
          Host a new game
        </button>
        <button
          v-if="account.sandboxAllowed"
          type="button"
          class="button sandbox"
          :disabled="busy"
          data-test="host-sandbox-button"
          title="A game for testing, with bots you drive (only for allow-listed accounts; kept out of game history)"
          @click="hostSandbox"
        >
          Host a sandbox game
        </button>
        <p v-if="error" class="error" role="alert" data-test="landing-error">
          {{ error }}
        </p>
        <p class="links">
          <a href="#" data-test="landing-account" @click.prevent="openAccount"
            >Your account</a
          >
        </p>
      </div>

      <div class="footer">
        This project is free and open source and can be found on
        <a :href="sourceUrl" target="_blank">GitHub</a>. It is not affiliated
        with The Pandemonium Institute. "Blood on the Clocktower" is a trademark
        of Steven Medway and The Pandemonium Institute.
      </div>
    </div>
    <img src="../assets/community-created-content.webp" alt="" class="ccc" />
  </div>
</template>

<script>
import { hostFromLanding, joinFromLanding, landing } from "../game/landing.ts";
import { useSession } from "../game/session.ts";
import { useAccountStore } from "../stores/account.ts";
import { SOURCE_URL } from "../utils/links";
import { generateSessionId } from "../utils/sessionId";
import SignInForm from "./SignInForm.vue";
import ResetPasswordForm from "./ResetPasswordForm.vue";
import VerifyEmailNudge from "./VerifyEmailNudge.vue";

/**
 * What the app opens on (when no live game is open): sign in or register,
 * then join a live game by id or link, or host a new one.
 */
export default {
  components: { ResetPasswordForm, SignInForm, VerifyEmailNudge },
  setup() {
    return {
      account: useAccountStore(),
      landing,
      session: useSession(),
      sourceUrl: SOURCE_URL,
    };
  },
  data() {
    return {
      sessionInput: "",
      // files in public/ are served from the base path (see vite.config.mjs)
      logoUrl: `${import.meta.env.BASE_URL}static/apple-icon.png`,
    };
  },
  computed: {
    busy() {
      return this.landing.busy;
    },
    error() {
      return this.landing.error;
    },
  },
  watch: {
    sessionInput() {
      this.landing.error = null;
    },
  },
  beforeUnmount() {
    this.landing.error = null;
  },
  methods: {
    join() {
      return joinFromLanding(this.sessionInput);
    },
    host() {
      return this.startHosting(false);
    },
    /** A sandbox game with bots (#248), for an allow-listed account. */
    hostSandbox() {
      return this.startHosting(true);
    },
    async startHosting(sandbox) {
      this.landing.error = null;
      const id = await this.$dialog.prompt(
        sandbox
          ? "Enter a channel number / name for your sandbox game"
          : "Enter a channel number / name for your session",
        generateSessionId(),
      );
      if (!id) return;
      if (!(await hostFromLanding(id, sandbox ? { sandbox } : undefined))) {
        return;
      }
      const link = this.session.shareUrl();
      // the storyteller shares this link; a refused clipboard is no matter
      if (link) navigator.clipboard?.writeText(link).catch(() => {});
    },
    openAccount() {
      this.account.openAccount();
    },
  },
};
</script>

<style scoped lang="scss">
.landing {
  position: absolute;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  z-index: 3;
  overflow-y: auto;
  padding: 20px 16px;

  .logo {
    width: 25vh;
    max-width: 150px;
    margin-bottom: 2vh;
    border-radius: 50%;
    box-shadow: 0 0 10px black;
    border: 3px solid black;
  }

  .card {
    text-align: center;
    padding: 10px 24px;
    background: rgba(0, 0, 0, 0.5);
    border: 3px solid black;
    border-radius: 10px;
    max-width: 100%;
    width: 440px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .tagline {
    margin: 4px 0 10px;
    font-size: 80%;
    opacity: 0.8;
  }

  a {
    color: white;
    &:hover {
      color: red;
    }
  }

  .note {
    margin: 10px 0;
    opacity: 0.8;
  }

  .signed-in {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .who {
    margin: 0 0 10px;
    font-size: 85%;
    opacity: 0.8;
  }

  .join {
    width: 100%;
    text-align: left;
    label {
      display: block;
      margin-bottom: 3px;
    }
    .row {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .input {
      flex: 1;
      min-width: 0;
    }
  }

  .input {
    font: inherit;
    font-size: 100%;
    padding: 5px 10px;
    border-radius: 10px;
    border: 1px solid #9c9c9c;
    background: rgba(255, 255, 255, 0.1);
    color: white;
    user-select: text;
    &:focus {
      outline: 2px solid #008cf7;
    }
  }

  .button {
    font: inherit;
    font-weight: bold;
    padding: 0 20px;
    min-width: 100px;
    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
    }
    &.host {
      min-width: 220px;
    }
    // for allow-listed accounts only (#248): a quieter, dashed outline
    &.sandbox {
      display: block;
      margin: 10px auto 0;
      min-width: 220px;
      background: transparent;
      border: 2px dashed rgba(255, 255, 255, 0.55);
      color: #fff;
    }
  }

  .or {
    margin: 8px 0 4px;
    opacity: 0.6;
  }

  .error {
    color: #ff6b6b;
    margin: 10px 0 0;
  }

  .links {
    margin: 12px 0 0;
    font-size: 80%;
  }

  .footer {
    margin-top: 12px;
    font-size: 60%;
    opacity: 0.75;
  }

  img.ccc {
    width: 25vh;
    margin-top: 2vh;
    max-width: 192px;
    filter: drop-shadow(0 0 10px black);
  }
}
</style>
