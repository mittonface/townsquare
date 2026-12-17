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

        <section class="your-data" data-test="your-data">
          <h4>Your data</h4>
          <p class="note">
            Download everything we hold about you: your account, where you're
            signed in and the games you played.
          </p>
          <div class="button-group">
            <button
              type="button"
              class="button townsfolk"
              :disabled="busy"
              data-test="download-data"
              @click="downloadData"
            >
              Download my data
            </button>
            <button
              type="button"
              class="button demon"
              :disabled="busy"
              data-test="delete-account"
              @click="deleteAccount"
            >
              Delete account
            </button>
          </div>
        </section>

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
      <SignInForm v-else :reason="account.signInReason" />
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal";
import SignInForm from "../SignInForm.vue";
import { describeError } from "../../account/api.ts";
import { useSession } from "../../game/session.ts";
import { useAccountStore } from "../../stores/account.ts";

/** What "Download my data" saves the export as. */
export const EXPORT_FILENAME = "townsquare-account-data.json";

const DELETE_WARNING =
  "Delete your account? This can't be undone.\n\n" +
  "You'll be signed out everywhere and leave your live games. Games you " +
  'played are kept for the other players, as "Deleted player".\n\n' +
  "Type your email and enter your password to confirm.";

/** Have the browser save `data` as a JSON file. */
function saveJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // give the download a moment to start before the URL goes
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default {
  components: { Modal, SignInForm },
  setup() {
    return { account: useAccountStore() };
  },
  data() {
    return {
      displayName: "",
      currentPassword: "",
      newPassword: "",
      error: "",
      busy: false,
    };
  },
  computed: {
    open() {
      // the landing page shows the form itself (`inline`)
      return this.account.signInReason !== null && !this.account.signInInline;
    },
  },
  watch: {
    open(open) {
      if (open) this.reset();
    },
  },
  methods: {
    reset() {
      this.currentPassword = "";
      this.newPassword = "";
      this.error = "";
      this.displayName = this.account.account?.displayName ?? "";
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
    downloadData() {
      return this.run(
        async () => saveJson(await this.account.exportData(), EXPORT_FILENAME),
        "other",
        () => this.$dialog.toast("Your data was downloaded."),
      );
    },
    async deleteAccount() {
      this.error = "";
      const answer = await this.$dialog.form(
        DELETE_WARNING,
        [
          {
            name: "email",
            label: "Your email",
            type: "email",
            expect: this.account.account.email,
          },
          {
            name: "password",
            label: "Your password",
            type: "password",
            autocomplete: "current-password",
          },
        ],
        { ok: "Delete my account", danger: true },
      );
      if (!answer) return;
      // a live game says so itself when it ends ("account_deleted")
      const live = useSession().state.value.mode === "remote";
      return this.run(
        () => this.account.deleteAccount(answer.password),
        "delete",
        () => {
          this.account.cancelSignIn();
          if (!live) {
            this.$dialog.toast("Your account was deleted. You're signed out.");
          }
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

  .your-data {
    margin-bottom: 15px;
    h4 {
      margin: 0 0 5px;
    }
    .button-group {
      gap: 10px;
      flex-wrap: wrap;
    }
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
