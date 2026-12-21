<template>
  <div class="reset-password" data-test="reset-password">
    <h3>Choose a new password</h3>
    <p class="note">
      Setting it signs your account out on every device. Then sign in with the
      new password.
    </p>
    <form data-test="reset-form" @submit.prevent="submit">
      <label>
        New password
        <input
          ref="password"
          v-model="password"
          class="input"
          type="password"
          autocomplete="new-password"
          required
          data-test="new-password"
        />
      </label>
      <label>
        New password again
        <input
          v-model="again"
          class="input"
          type="password"
          autocomplete="new-password"
          required
          data-test="new-password-again"
        />
      </label>
      <p class="note">At least 8 characters.</p>
      <p v-if="error" class="error" role="alert" data-test="reset-error">
        {{ error }}
      </p>
      <button
        type="submit"
        class="button townsfolk"
        :disabled="busy"
        data-test="reset-submit"
      >
        Set password
      </button>
    </form>
    <p class="switch">
      <a href="#" data-test="reset-cancel" @click.prevent="cancel"
        >Back to sign in</a
      >
    </p>
  </div>
</template>

<script>
import { describeError } from "../account/api.ts";
import { useAccountStore } from "../stores/account.ts";

/**
 * Set a new password from a reset email's link (#331): the landing page
 * shows it while the page's reset token (`account.resetToken`) is unused.
 */
export default {
  setup() {
    return { account: useAccountStore() };
  },
  data() {
    return { password: "", again: "", error: "", busy: false };
  },
  mounted() {
    this.$nextTick(() =>
      /** @type {HTMLInputElement | undefined} */ (
        this.$refs.password
      )?.focus(),
    );
  },
  methods: {
    async submit() {
      this.error = "";
      if (this.password !== this.again) {
        this.error = "The two passwords don't match.";
        return;
      }
      this.busy = true;
      try {
        await this.account.confirmPasswordReset(this.password);
        this.password = "";
        this.again = "";
        this.$dialog.toast(
          "Your password is changed. Sign in with the new one.",
        );
      } catch (error) {
        this.error = describeError(error, "reset");
      } finally {
        this.busy = false;
      }
    },
    cancel() {
      this.account.resetToken = null;
    },
  },
};
</script>

<style scoped lang="scss">
.reset-password {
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
