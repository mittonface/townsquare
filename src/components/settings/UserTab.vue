<template>
  <!-- User (#309): who you are signed in as. The account form itself (name,
       password, avatar, your data) is still its own window. -->
  <div v-if="account.account" class="profile" data-test="settings-profile">
    <div class="avatar">
      <AvatarImage
        :avatar="account.account.avatar"
        :name="account.account.displayName"
        alt="Your avatar"
      />
    </div>
    <div class="who">
      <strong>{{ account.account.displayName }}</strong>
      <span class="email">{{ account.account.email }}</span>
    </div>
  </div>
  <ul class="rows">
    <li v-if="account.account" class="setting-row">
      <button
        type="button"
        class="item"
        data-test="account-menu"
        @click="openAccount"
      >
        <span class="label">
          Signed in as <em>{{ account.account.displayName }}</em>
        </span>
        <span class="pill" aria-hidden="true">
          <font-awesome-icon icon="user" />
        </span>
      </button>
    </li>
    <ActionRow
      v-else-if="account.available"
      label="Sign In / Register"
      icon="user"
      test-id="sign-in-menu"
      @run="openAccount"
    />
  </ul>
  <p v-if="!account.account && !account.available" class="empty">
    Accounts aren't available right now.
  </p>
</template>

<script setup lang="ts">
import { useAccountStore } from "../../stores/account.ts";
import { useUiStore } from "../../stores/ui";
import AvatarImage from "../AvatarImage.vue";
import ActionRow from "./ActionRow.vue";

const account = useAccountStore();
const ui = useUiStore();

/** The account form, in place of Settings (one modal at a time). */
function openAccount() {
  ui.toggleModal();
  account.openAccount();
}
</script>

<style scoped lang="scss">
.profile {
  display: flex;
  align-items: center;
  gap: 16px;
  margin: 4px 8px 12px;
}

.avatar {
  width: 96px;
  height: 96px;
  flex: none;
  border-radius: 12px;
  overflow: hidden;
}

.who {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  strong {
    font-size: 130%;
    overflow-wrap: anywhere;
  }
  .email {
    opacity: 0.7;
    overflow-wrap: anywhere;
  }
}
</style>
