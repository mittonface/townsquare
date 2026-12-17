<template>
  <div class="places" data-test="places">
    <!-- invites waiting for your answer -->
    <section
      v-for="invite in invites"
      :key="invite.id"
      class="pending"
      data-test="chat-invite"
    >
      <p>
        <strong>{{ nameOf(invite.from) }}</strong> invites you to a private
        chat<template v-if="inviteMembers(invite)">
          with {{ inviteMembers(invite) }}</template
        >.
      </p>
      <div class="button-group">
        <button
          type="button"
          class="button townsfolk"
          data-test="chat-invite-accept"
          :disabled="busy"
          @click="respondToInvite(invite, true)"
        >
          Accept
        </button>
        <button
          type="button"
          class="button"
          data-test="chat-invite-decline"
          :disabled="busy"
          @click="respondToInvite(invite, false)"
        >
          Decline
        </button>
      </div>
    </section>

    <!-- join requests to your chat: any one member answers -->
    <section
      v-for="request in requests"
      :key="request.id"
      class="pending"
      data-test="join-request"
    >
      <p>
        <strong>{{ nameOf(request.from) }}</strong> asks to join your chat.
      </p>
      <div class="button-group">
        <button
          type="button"
          class="button townsfolk"
          data-test="join-request-approve"
          :disabled="busy"
          @click="respondToJoinRequest(request, true)"
        >
          Let in
        </button>
        <button
          type="button"
          class="button"
          data-test="join-request-deny"
          :disabled="busy"
          @click="respondToJoinRequest(request, false)"
        >
          Deny
        </button>
      </div>
    </section>

    <!-- picking people for a new chat, or to invite to yours -->
    <section v-if="picker" class="picker" data-test="chat-picker">
      <p>
        {{
          picker.conversation
            ? "Invite to your chat:"
            : "Start a private chat with:"
        }}
        <small>pick below, or click seats</small>
      </p>
      <ul>
        <li v-for="m in candidates" :key="m.id">
          <label :data-test="'pick-' + m.name">
            <input
              type="checkbox"
              :checked="picker.selected.includes(m.id)"
              @change="togglePick(m.id)"
            />
            {{ m.name
            }}<small v-if="m.kind === 'storyteller'"> (storyteller)</small>
          </label>
        </li>
        <li v-if="!candidates.length"><small>Nobody to invite.</small></li>
      </ul>
      <div class="button-group">
        <button
          type="button"
          class="button townsfolk"
          :class="{ disabled: !picker.selected.length }"
          data-test="chat-picker-confirm"
          :disabled="busy"
          @click="confirmPick"
        >
          {{ picker.conversation ? "Invite" : "Start chat" }}
          <template v-if="picker.selected.length">
            ({{ picker.selected.length }})</template
          >
        </button>
        <button
          type="button"
          class="button"
          data-test="chat-picker-cancel"
          @click="ui.chatPicker = null"
        >
          Cancel
        </button>
      </div>
    </section>

    <ul class="place-list">
      <li
        v-for="place in placeList"
        :key="place.id ?? 'square'"
        class="place"
        :class="{ mine: place.isMine, square: place.id === null }"
        :data-test="place.id === null ? 'place-square' : 'place-chat'"
        :data-place="place.id ?? 'square'"
        :aria-current="place.isMine ? 'location' : undefined"
      >
        <h4>
          <font-awesome-icon
            :icon="place.id === null ? 'users' : 'comment-dots'"
          />
          {{ place.name }}
          <small v-if="place.isMine" class="here">you're here</small>
        </h4>
        <ul class="members">
          <li
            v-for="m in place.members"
            :key="m.id"
            :class="{ me: m.id === view.me?.id, storyteller: isST(m) }"
          >
            {{ m.name || "Unnamed" }}
            <small v-if="isST(m)">(storyteller)</small>
            <small v-if="m.id === view.me?.id">(you)</small>
          </li>
          <li v-if="!place.members.length" class="empty">
            <small>nobody</small>
          </li>
          <li
            v-for="m in place.invited"
            :key="'invited-' + m.id"
            class="invited"
          >
            {{ m.name }} <small>(invited)</small>
          </li>
          <!-- spectators: only storytellers (and the spectator) see them -->
          <li
            v-for="m in place.spectators"
            :key="'spec-' + m.id"
            class="spectator"
            data-test="place-spectator"
          >
            <font-awesome-icon icon="headphones" />
            {{ m.name }}
            <small>{{
              m.id === view.me?.id ? "(you, listening)" : "(spectator)"
            }}</small>
          </li>
        </ul>

        <div class="actions">
          <template v-if="place.id === null">
            <button
              v-if="!place.isMine"
              type="button"
              class="button"
              data-test="chat-leave"
              :disabled="busy"
              @click="leave"
            >
              <font-awesome-icon icon="sign-out-alt" /> Back to the square
            </button>
          </template>
          <template v-else-if="place.isMine">
            <button
              v-if="canInviteMore && !picker"
              type="button"
              class="button"
              data-test="chat-invite-more"
              :disabled="busy"
              @click="startPicking(place.id)"
            >
              <font-awesome-icon icon="user-plus" /> Invite
            </button>
          </template>
          <template v-else>
            <button
              v-if="canEnter(place.id)"
              type="button"
              class="button"
              data-test="chat-enter"
              :disabled="busy"
              @click="enter(place.id)"
            >
              <font-awesome-icon icon="door-open" />
              {{ view.me?.kind === "spectator" ? "Listen in" : "Enter" }}
            </button>
            <small v-else-if="invitedTo(place.id)"
              >You're invited (above)</small
            >
            <button
              v-else-if="myRequest(place.id)"
              type="button"
              class="button disabled"
              data-test="chat-requested"
              disabled
            >
              Asked to join
            </button>
            <button
              v-else-if="canRequest(place.id)"
              type="button"
              class="button"
              data-test="chat-request"
              :disabled="busy"
              @click="requestToJoin(place.id)"
            >
              <font-awesome-icon icon="door-open" /> Ask to join
            </button>
          </template>
        </div>
      </li>
    </ul>

    <div class="footer">
      <button
        v-if="canStart && !picker"
        type="button"
        class="button townsfolk"
        data-test="chat-start"
        :disabled="busy"
        @click="startPicking(null)"
      >
        <font-awesome-icon icon="comment-dots" /> Start private chat
      </button>
      <p v-else-if="isNight && view.me?.kind === 'player'" class="hint">
        <small
          >At night, only the storyteller starts private chats. Players' chats
          end at nightfall.</small
        >
      </p>
      <p v-if="view.me?.kind === 'spectator'" class="hint">
        <small>Spectators listen without being seen or heard.</small>
      </p>
    </div>
  </div>
</template>

<script>
// The "Voice & places" tab of the side panel (SidePanel.vue): the town
// square and every private chat with who is in it, your invites and the
// join requests to your chat, and the buttons to start, invite to, ask to
// join, enter and leave chats. Everything is an engine command
// (engine/slices/conversations.ts); the engine has the last word on what
// is allowed, the buttons only follow its rules.
import {
  canEnter,
  canInviteMore,
  canRequestToJoin,
  canStartChat,
  inviteCandidates,
  memberName,
  myInvites,
  myJoinRequest,
  nameList,
  places,
  requestsToMyChat,
  sendOrToast,
  useGame,
} from "../game";
import { useUiStore } from "../stores/ui";

export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    placeList() {
      return places(this.view);
    },
    invites() {
      return myInvites(this.view);
    },
    requests() {
      return requestsToMyChat(this.view);
    },
    picker() {
      return this.ui.chatPicker;
    },
    candidates() {
      return inviteCandidates(this.view, this.picker?.conversation ?? null);
    },
    canStart() {
      return canStartChat(this.view);
    },
    canInviteMore() {
      return canInviteMore(this.view);
    },
    isNight() {
      return this.view.public.phase.time === "night";
    },
  },
  watch: {
    // a picker for a chat that ended (or you left) is no use
    "view.conversations.byId"(byId) {
      const c = this.picker?.conversation;
      if (c && !byId[c]?.members.includes(this.view.me?.id)) {
        this.ui.chatPicker = null;
      }
    },
  },
  data() {
    return {
      // a command in flight: the buttons wait, so a double click sends once
      busy: false,
    };
  },
  methods: {
    async run(command) {
      if (this.busy) return false;
      this.busy = true;
      try {
        return await this.send(command);
      } finally {
        this.busy = false;
      }
    },
    canEnter(id) {
      return canEnter(this.view, id);
    },
    canRequest(id) {
      return canRequestToJoin(this.view, id);
    },
    myRequest(id) {
      return myJoinRequest(this.view, id);
    },
    invitedTo(id) {
      return this.invites.some((i) => i.conversation === id);
    },
    isST(m) {
      return m.kind === "storyteller";
    },
    nameOf(id) {
      return memberName(this.view, id);
    },
    /** Who is in the chat an invite is to, besides the one inviting. */
    inviteMembers(invite) {
      const c = this.view.conversations.byId[invite.conversation];
      if (!c) return "";
      return nameList(
        c.members.filter((m) => m !== invite.from).map((m) => this.nameOf(m)),
      );
    },
    startPicking(conversation) {
      this.ui.chatPicker = { conversation, selected: [] };
    },
    togglePick(id) {
      const picker = this.ui.chatPicker;
      if (!picker) return;
      picker.selected = picker.selected.includes(id)
        ? picker.selected.filter((m) => m !== id)
        : [...picker.selected, id];
    },
    async confirmPick() {
      const picker = this.ui.chatPicker;
      if (!picker) return;
      // someone picked may have left, or joined the chat, meanwhile
      const still = new Set(this.candidates.map((m) => m.id));
      const selected = picker.selected.filter((id) => still.has(id));
      picker.selected = selected;
      if (!selected.length) return;
      const ok = await this.run(
        picker.conversation
          ? {
              type: "inviteToConversation",
              conversation: picker.conversation,
              with: selected,
            }
          : { type: "startConversation", with: selected },
      );
      if (ok) this.ui.chatPicker = null;
    },
    respondToInvite(invite, accept) {
      return this.run({ type: "respondToInvite", invite: invite.id, accept });
    },
    respondToJoinRequest(request, accept) {
      return this.run({
        type: "respondToJoinRequest",
        request: request.id,
        accept,
      });
    },
    requestToJoin(conversation) {
      return this.run({ type: "requestToJoin", conversation });
    },
    enter(conversation) {
      return this.run({ type: "enterConversation", conversation });
    },
    leave() {
      return this.run({ type: "leaveConversation" });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

.button:disabled {
  color: gray;
  cursor: default;
  opacity: 0.75;
}

.places {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

p {
  margin: 0 0 4px;
}

.pending,
.picker {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 8px;
  padding: 6px 8px;

  .button-group {
    justify-content: flex-start;
  }
}

.picker ul {
  max-height: 30vh;
  overflow-y: auto;
  label {
    cursor: pointer;
    display: block;
  }
}

.place {
  border-left: 3px solid transparent;
  padding: 4px 0 4px 8px;
  border-radius: 4px;

  &.mine {
    border-left-color: $townsfolk;
    background: rgba(31, 101, 255, 0.15);
  }

  h4 {
    text-align: left;
    font-family: inherit;
    font-weight: bold;
    letter-spacing: 0;
    .here {
      font-weight: normal;
      color: $townsfolk;
      margin-left: 4px;
    }
  }
}

.members {
  margin: 2px 0 2px 4px;
  li {
    line-height: 1.4;
  }
  .me {
    font-weight: bold;
  }
  .storyteller {
    color: #ddd;
  }
  .invited,
  .empty {
    opacity: 0.6;
    font-style: italic;
  }
  .spectator {
    opacity: 0.75;
    font-style: italic;
  }
}

.actions,
.footer {
  .button {
    margin: 4px 0;
    padding: 0 6px;
    font-size: 90%;
  }
}

.hint {
  opacity: 0.8;
}
</style>
