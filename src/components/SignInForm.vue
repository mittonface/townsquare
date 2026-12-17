<template>
  <div class="sign-in">
    <h3>{{ mode === "register" ? "Create an account" : "Sign in" }}</h3>
    <p class="note" data-test="account-reason">{{ reasonText }}</p>
    <p v-if="!account.available" class="error" role="alert">
      Live games aren't available on this server (it has no accounts database).
    </p>
    <p
      v-else-if="account.offline"
      class="error"
      role="alert"
      data-test="offline"
    >
      {{ offlineText }}
    </p>
    <form v-else @submit.prevent="submit" data-test="sign-in-form">
      <label>
        Email
        <input
          ref="email"
          v-model="email"
          class="input"
          type="email"
          autocomplete="email"
          required
          data-test="email"
        />
      </label>
      <label>
        Password
        <input
          v-model="password"
          class="input"
          type="password"
          :autocomplete="
            mode === 'register' ? 'new-password' : 'current-password'
          "
          required
          data-test="password"
        />
      </label>
      <label v-if="mode === 'register'">
        Display name
        <input
          v-model="displayName"
          class="input"
          type="text"
          maxlength="40"
          autocomplete="nickname"
          required
          data-test="display-name"
        />
      </label>
      <p v-if="mode === 'register'" class="note">
        At least 8 characters. Your display name is what other players see.
      </p>
      <p v-if="error" class="error" role="alert" data-test="account-error">
        {{ error }}
      </p>
      <button
        type="submit"
        class="button townsfolk"
        :disabled="busy"
        data-test="account-submit"
      >
        {{ mode === "register" ? "Create account" : "Sign in" }}
      </button>
    </form>
    <p v-if="account.available" class="switch">
      <template v-if="mode === 'register'">
        Already have an account?
        <a href="#" data-test="to-sign-in" @click.prevent="switchTo('signIn')"
          >Sign in</a
        >
      </template>
      <template v-else>
        New here?
        <a
          href="#"
          data-test="to-register"
          @click.prevent="switchTo('register')"
          >Create an account</a
        >
      </template>
    </p>
  </div>
</template>

<script>
import { describeError, OFFLINE_TEXT } from "../account/api.ts";
import { useAccountStore } from "../stores/account.ts";

const REASONS = {
  host: "Sign in to host a live game.",
  join: "Sign in to join the live game. Your display name is what the other players see.",
  account: "You need an account to host or join live games.",
};

/**
 * The sign in / create an account form, in the landing page and in the
 * account window.
 */
export default {
  props: {
    /** What happens once signed in: "host", "join" or "account" (none: "account"). */
    reason: { type: [String, null], default: null },
  },
  setup() {
    return { account: useAccountStore() };
  },
  data() {
    return {
      mode: "signIn",
      email: "",
      password: "",
      displayName: "",
      error: "",
      busy: false,
    };
  },
  computed: {
    offlineText: () => OFFLINE_TEXT,
    reasonText() {
      return REASONS[this.reason] ?? REASONS.account;
    },
  },
  mounted() {
    this.$nextTick(() =>
      /** @type {HTMLInputElement | undefined} */ (this.$refs.email)?.focus(),
    );
  },
  methods: {
    switchTo(mode) {
      this.mode = mode;
      this.error = "";
    },
    async submit() {
      const email = this.email.trim();
      const register = this.mode === "register";
      this.busy = true;
      this.error = "";
      try {
        if (register) {
          await this.account.register({
            email,
            password: this.password,
            displayName: this.displayName,
          });
        } else {
          await this.account.login({ email, password: this.password });
        }
        this.password = "";
        const name = this.account.account?.displayName ?? email;
        this.$dialog.toast(`Signed in as ${name}`);
      } catch (error) {
        this.error = describeError(error, register ? "register" : "login");
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>

<style scoped lang="scss">
.sign-in {
  width: 340px;
  max-width: 100%;
  text-align: left;
  padding: 10px 0;

  h3 {
    margin: 0 0 10px;
    text-align: center;
  }

  form {
    display: flex;
    flex-direction: column;
    margin-bottom: 15px;
  }

  label {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-bottom: 8px;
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
    min-width: 140px;
    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
    }
  }

  .note {
    margin: 0 0 8px;
    font-size: 85%;
    opacity: 0.8;
  }

  .error {
    color: #ff6b6b;
    margin: 0 0 10px;
  }

  .switch {
    text-align: center;
    margin: 0;
    a {
      color: white;
      &:hover {
        color: red;
      }
    }
  }
}
</style>
