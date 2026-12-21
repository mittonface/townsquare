<template>
  <div v-if="shown" class="verify-nudge" role="status" data-test="verify-nudge">
    <p>
      <template v-if="sent">
        Sent: open the link in the email to
        <strong>{{ account.account?.email }}</strong
        >. It works for 48 hours.
      </template>
      <template v-else>
        Confirm your email address,
        <strong>{{ account.account?.email }}</strong
        >, so you can reset your password if you ever forget it.
      </template>
    </p>
    <p v-if="error" class="error" role="alert" data-test="verify-error">
      {{ error }}
    </p>
    <div class="actions">
      <button
        type="button"
        class="button townsfolk"
        :disabled="busy"
        data-test="verify-resend"
        @click="resend"
      >
        {{ sent ? "Send again" : "Email me a link" }}
      </button>
      <button
        v-if="dismissible"
        type="button"
        class="dismiss"
        title="Not now"
        aria-label="Not now"
        data-test="verify-dismiss"
        @click="account.dismissVerifyNudge()"
      >
        ×
      </button>
    </div>
  </div>
</template>

<script>
import { describeError } from "../account/api.ts";
import { useAccountStore } from "../stores/account.ts";

/**
 * Asks an unverified account to confirm its email (#331), with a button to
 * mail the link again. Only when the server sends email. On the landing
 * page it can be closed for good (in this browser); in the account window
 * it stays.
 */
export default {
  props: {
    dismissible: { type: Boolean, default: true },
  },
  setup() {
    return { account: useAccountStore() };
  },
  data() {
    return { busy: false, sent: false, error: "" };
  },
  computed: {
    shown() {
      const { account } = this;
      return (
        account.emailEnabled &&
        !!account.account &&
        !account.account.verified &&
        !(this.dismissible && account.verifyNudgeDismissed)
      );
    },
  },
  methods: {
    async resend() {
      this.busy = true;
      this.error = "";
      try {
        await this.account.resendVerification();
        this.sent = true;
      } catch (error) {
        this.error = describeError(error);
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>

<style scoped lang="scss">
.verify-nudge {
  text-align: left;
  font-size: 85%;
  margin: 0 0 12px;
  padding: 8px 10px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: 10px;
  background: rgba(0, 140, 247, 0.15);

  p {
    margin: 0 0 6px;
  }

  .error {
    color: #ff6b6b;
  }

  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .button {
    font: inherit;
    font-weight: bold;
    padding: 0 14px;
    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
    }
  }

  .dismiss {
    font: inherit;
    font-size: 150%;
    line-height: 1;
    background: none;
    border: none;
    color: white;
    cursor: pointer;
    opacity: 0.8;
    &:hover {
      opacity: 1;
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
    }
  }
}
</style>
