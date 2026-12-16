<template>
  <Modal class="account" :show="open" @close="close">
    <div class="account-panel" data-test="account" @keyup.stop="">
      <!-- signed in: settings -->
      <template v-if="account.signedIn">
        <h3>Your account</h3>
        <p class="note">
          Signed in as <strong>{{ account.account.displayName }}</strong>
          <small>({{ account.account.email }})</small>
        </p>

        <form @submit.prevent="saveName" data-test="name-form">
          <label>
            Display name
            <input
              v-model="displayName"
              class="input"
              type="text"
              maxlength="40"
              autocomplete="nickname"
              data-test="display-name"
            />
          </label>
          <p class="note">Everyone in your live games sees this name.</p>
          <button
            type="submit"
            class="button townsfolk"
            :disabled="busy"
            data-test="save-name"
          >
            Save name
          </button>
        </form>

        <form @submit.prevent="savePassword" data-test="password-form">
          <label>
            Current password
            <input
              v-model="currentPassword"
              class="input"
              type="password"
              autocomplete="current-password"
              data-test="current-password"
            />
          </label>
          <label>
            New password
            <input
              v-model="newPassword"
              class="input"
              type="password"
              autocomplete="new-password"
              minlength="8"
              data-test="new-password"
            />
          </label>
          <p class="note">Changing it signs you out on your other devices.</p>
          <button
            type="submit"
            class="button townsfolk"
            :disabled="busy || !currentPassword || !newPassword"
            data-test="save-password"
          >
            Change password
          </button>
        </form>

        <p v-if="error" class="error" role="alert" data-test="account-error">
          {{ error }}
        </p>
        <div class="button-group">
          <button
            type="button"
            class="button demon"
            :disabled="busy"
            data-test="sign-out"
            @click="signOut"
          >
            Sign out
          </button>
        </div>
      </template>

      <!-- signed out: sign in or register -->
      <template v-else>
        <h3>{{ mode === "register" ? "Create an account" : "Sign in" }}</h3>
        <p class="note" data-test="account-reason">{{ reasonText }}</p>
        <p v-if="!account.available" class="error" role="alert">
          Live games aren't available on this server (it has no accounts
          database). The offline grimoire still works.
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
            <a
              href="#"
              data-test="to-sign-in"
              @click.prevent="switchTo('signIn')"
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
      </template>
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal";
import { describeError } from "../../account/api.ts";
import { useSession } from "../../game/session.ts";
import { useAccountStore } from "../../stores/account.ts";

const REASONS = {
  host: "Sign in to host a live game. The offline grimoire works without an account.",
  join: "Sign in to join the live game. Your display name is what the other players see.",
  account:
    "You need an account to host or join live games. The offline grimoire works without one.",
};

export default {
  components: { Modal },
  setup() {
    return { account: useAccountStore() };
  },
  data() {
    return {
      mode: "signIn",
      email: "",
      password: "",
      displayName: "",
      currentPassword: "",
      newPassword: "",
      error: "",
      busy: false,
    };
  },
  computed: {
    open() {
      return this.account.signInReason !== null;
    },
    reasonText() {
      return REASONS[this.account.signInReason] ?? REASONS.account;
    },
  },
  watch: {
    open(open) {
      if (!open) return;
      this.reset();
      this.$nextTick(() => this.$refs.email?.focus());
    },
  },
  methods: {
    reset() {
      this.mode = "signIn";
      this.password = "";
      this.currentPassword = "";
      this.newPassword = "";
      this.error = "";
      this.displayName = this.account.account?.displayName ?? "";
    },
    switchTo(mode) {
      this.mode = mode;
      this.error = "";
    },
    close() {
      if (this.account.signedIn) this.account.closeAccount();
      else this.account.cancelSignIn();
    },
    async run(action, context, done) {
      this.busy = true;
      this.error = "";
      try {
        await action();
        done?.();
      } catch (error) {
        this.error = describeError(error, context);
      } finally {
        this.busy = false;
      }
    },
    submit() {
      const email = this.email.trim();
      if (this.mode === "register") {
        return this.run(
          () =>
            this.account.register({
              email,
              password: this.password,
              displayName: this.displayName,
            }),
          "register",
          () => this.signedIn(),
        );
      }
      return this.run(
        () => this.account.login({ email, password: this.password }),
        "login",
        () => this.signedIn(),
      );
    },
    signedIn() {
      this.password = "";
      this.$dialog.toast(`Signed in as ${this.account.account.displayName}`);
    },
    saveName() {
      return this.run(
        () => this.account.setDisplayName(this.displayName),
        "other",
        () => {
          this.displayName = this.account.account.displayName;
          this.$dialog.toast("Display name saved");
        },
      );
    },
    savePassword() {
      return this.run(
        () =>
          this.account.changePassword({
            currentPassword: this.currentPassword,
            newPassword: this.newPassword,
          }),
        "password",
        () => {
          this.currentPassword = "";
          this.newPassword = "";
          this.$dialog.toast(
            "Password changed. Your other devices were signed out.",
          );
        },
      );
    },
    signOut() {
      // a live game says so itself when it ends ("signed_out")
      const live = useSession().state.value.mode === "remote";
      return this.run(
        () => this.account.logout(),
        "other",
        () => {
          this.account.cancelSignIn();
          if (!live) this.$dialog.toast("Signed out");
        },
      );
    },
  },
};
</script>

<style scoped lang="scss">
.account-panel {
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
