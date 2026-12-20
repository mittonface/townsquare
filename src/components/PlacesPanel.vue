<template>
  <div class="places" data-test="places">
    <header class="chats-header">
      <h3>Chats</h3>
      <button
        v-if="here !== null"
        type="button"
        class="leave"
        data-test="chat-leave"
        title="Back to the town square"
        aria-label="Back to the town square"
        :disabled="busy"
        @click="leave"
      >
        <font-awesome-icon icon="right-from-bracket" />
      </button>
    </header>
    <!-- Chat Requests: voice invites waiting for your answer, oldest first -->
    <section
      v-if="requestList.length"
      class="requests"
      data-test="chat-requests"
    >
      <h4>Chat Requests</h4>
      <ul>
        <li
          v-for="r in requestList"
          :key="r.invite.id"
          class="request-row"
          data-test="chat-request-row"
        >
          <span class="incoming" aria-hidden="true">&larr;</span>
          <span class="from" data-test="chat-request-from">{{ r.name }}</span>
          <span
            class="order"
            data-test="chat-request-order"
            :title="'Request number ' + r.order + ' received'"
            >{{ r.order }}</span
          >
          <button
            type="button"
            class="answer accept"
            data-test="chat-invite-accept"
            :title="'Accept ' + r.name + '\'s private chat'"
            :aria-label="'Accept ' + r.name + '\'s private chat'"
            :disabled="busy"
            @click="respondToInvite(r.invite, true)"
          >
            <font-awesome-icon icon="check" />
          </button>
          <button
            type="button"
            class="answer reject"
            data-test="chat-invite-decline"
            :title="'Reject ' + r.name + '\'s private chat'"
            :aria-label="'Reject ' + r.name + '\'s private chat'"
            :disabled="busy"
            @click="respondToInvite(r.invite, false)"
          >
            <font-awesome-icon icon="xmark" />
          </button>
        </li>
      </ul>
    </section>

    <p class="where" data-test="place-here">
      You're in <strong>{{ hereName }}</strong>
    </p>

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

    <!-- private chats: who is in each, your own name highlighted -->
    <ul class="chat-list">
      <li
        v-for="place in chats"
        :key="place.id"
        class="place"
        :class="{ mine: place.isMine }"
        data-test="place-chat"
        :data-place="place.id"
        :aria-current="place.isMine ? 'location' : undefined"
      >
        <p class="names" data-test="place-members">
          <template v-for="(m, i) in place.members" :key="m.id"
            ><template v-if="i">, </template
            ><span
              :class="{ me: m.id === view.me?.id, storyteller: isST(m) }"
              data-test="place-member"
              :title="isST(m) ? 'storyteller' : undefined"
              >{{ m.name || "Unnamed"
              }}<small v-if="m.pronouns" class="pronouns">
                ({{ m.pronouns }})</small
              ></span
            ></template
          >
          <span
            v-for="m in place.invited"
            :key="'invited-' + m.id"
            class="invited"
            >, {{ m.name }} (invited)</span
          >
          <!-- spectators: only storytellers (and the spectator) see them -->
          <span
            v-for="m in place.spectators"
            :key="'spec-' + m.id"
            class="spectator"
            data-test="place-spectator"
          >
            <font-awesome-icon icon="headphones" />
            {{ m.id === view.me?.id ? "you, listening" : m.name }}</span
          >
        </p>
        <!-- the Wraith in voice (#395): storytellers and the Wraith only -->
        <WraithChatNote :conversation="place.id" />
        <div class="actions">
          <template v-if="place.isMine">
            <button
              v-if="canInviteMore"
              type="button"
              class="button"
              data-test="chat-invite-more"
              data-invite-keep
              :aria-pressed="ui.isInviting"
              @click="ui.toggleInviting()"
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
      <li v-if="!chats.length" class="empty">
        <small>No private chats.</small>
      </li>
    </ul>

    <!-- public rooms: anyone walks in by day -->
    <h4 class="rooms-header">
      Public rooms
      <small v-if="isNight" class="closed">closed at night</small>
    </h4>
    <ul class="room-list">
      <li
        v-for="room in rooms"
        :key="room.id"
        class="place room"
        :class="{ mine: room.isMine }"
        data-test="place-room"
        :data-place="room.id"
        :aria-current="room.isMine ? 'location' : undefined"
      >
        <button
          type="button"
          class="room-button"
          data-test="room-enter"
          :disabled="busy || !canEnterRoom(room.id)"
          :title="roomTitle(room)"
          @click="enterRoom(room.id)"
        >
          <span class="room-name">{{ room.name }}</span>
          <span class="occupants" data-test="room-occupants">
            <small
              v-if="!room.members.length && !room.spectators.length"
              class="nobody"
              >empty</small
            >
            <template v-for="(m, i) in room.members" :key="m.id"
              ><template v-if="i">, </template
              ><span
                :class="{ me: m.id === view.me?.id, storyteller: isST(m) }"
                data-test="room-occupant"
                :data-me="m.id === view.me?.id ? 'true' : 'false'"
                >{{ m.name || "Unnamed"
                }}<small v-if="m.pronouns" class="pronouns">
                  ({{ m.pronouns }})</small
                ></span
              ></template
            >
            <span
              v-for="m in room.spectators"
              :key="'spec-' + m.id"
              class="spectator"
              data-test="place-spectator"
            >
              <font-awesome-icon icon="headphones" />
              {{ m.id === view.me?.id ? "you, listening" : m.name }}</span
            >
          </span>
        </button>
      </li>
    </ul>

    <div class="footer">
      <p
        v-for="notice in ruleNotices"
        :key="notice"
        class="hint rule-notice"
        data-test="character-rule-notice"
      >
        <small>{{ notice }}</small>
      </p>
      <button
        v-if="canStart"
        type="button"
        class="button townsfolk request"
        :class="{ active: ui.isInviting }"
        data-test="chat-start"
        data-invite-keep
        :aria-pressed="ui.isInviting"
        title="Enter"
        @click="ui.toggleInviting()"
      >
        <font-awesome-icon icon="comment-dots" /> Request Private Chat
      </button>
      <p v-if="canStart && ui.isInviting" class="hint" data-test="invite-hint">
        <small
          >Click <font-awesome-icon icon="comments" /> above a player to invite
          them. Enter or Escape stops.</small
        >
      </p>
      <p v-else-if="isNight && view.me?.kind === 'player'" class="hint">
        <small
          >At night, only the storyteller starts private chats. Players' chats
          end, and the public rooms close, at nightfall.</small
        >
      </p>
      <p v-if="view.me?.kind === 'spectator'" class="hint">
        <small>Spectators listen without being seen or heard.</small>
      </p>
    </div>
  </div>
</template>

<script>
// The Chats panel (SidePanel.vue, #125): where you are, every private chat
// with who is in it, the five public rooms with who is in them (click one
// to move there), your invites and the join requests to your chat, and the
// buttons to start, invite to, ask to join, enter and leave chats. Everything is an engine command
// (engine/slices/conversations.ts); the engine has the last word on what
// is allowed, the buttons only follow its rules.
import {
  canEnter,
  canEnterRoom,
  ruleNoticesFor,
  canInviteMore,
  canRequestToJoin,
  canStartChat,
  chatRequests,
  memberName,
  myLocation,
  myJoinRequest,
  placeName,
  places,
  requestsToMyChat,
  sendOrToast,
  useGame,
} from "../game";
import { useUiStore } from "../stores/ui";
import WraithChatNote from "./WraithChatNote.vue";

export default {
  components: { WraithChatNote },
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
    chats() {
      return this.placeList.filter((p) => p.kind === "chat");
    },
    rooms() {
      return this.placeList.filter((p) => p.kind === "room");
    },
    here() {
      return myLocation(this.view);
    },
    hereName() {
      if (this.here === null) return "the town square";
      const name = placeName(this.view, this.here);
      return this.rooms.some((r) => r.id === this.here) ? `the ${name}` : name;
    },
    requestList() {
      return chatRequests(this.view);
    },
    requests() {
      return requestsToMyChat(this.view);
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
    /** What the rules on now (#349) mean for players, without naming characters. */
    ruleNotices() {
      if (this.view.me?.kind !== "player") return [];
      return ruleNoticesFor(this.view, "chats");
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
    canEnterRoom(id) {
      return canEnterRoom(this.view, id);
    },
    roomTitle(room) {
      if (room.isMine) return "You're here";
      if (this.isNight) return "The public rooms are closed at night";
      return `Go to the ${room.name}`;
    },
    enterRoom(room) {
      return this.run({ type: "enterRoom", room });
    },
    canRequest(id) {
      return canRequestToJoin(this.view, id);
    },
    myRequest(id) {
      return myJoinRequest(this.view, id);
    },
    invitedTo(id) {
      return this.requestList.some((r) => r.invite.conversation === id);
    },
    isST(m) {
      return m.kind === "storyteller";
    },
    nameOf(id) {
      return memberName(this.view, id);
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
// a member's pronouns (#307), subdued after the name
.pronouns {
  font-size: 85%;
  opacity: 0.7;
}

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
.requests {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 8px;
  padding: 6px 8px;

  .button-group {
    justify-content: flex-start;
  }
}

.requests {
  h4 {
    margin: 0 0 4px;
    text-align: left;
    font-family: inherit;
    letter-spacing: 0;
  }
  ul {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
}

.request-row {
  display: flex;
  align-items: center;
  gap: 6px;

  .incoming {
    opacity: 0.7;
  }
  .from {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    font-weight: bold;
  }
  .order {
    min-width: 1.5em;
    text-align: center;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.2);
    font-size: 85%;
    padding: 0 4px;
  }
  .answer {
    background: none;
    border: 1px solid rgba(255, 255, 255, 0.4);
    border-radius: 4px;
    color: white;
    cursor: pointer;
    padding: 2px 6px;
    &:disabled {
      cursor: default;
      opacity: 0.5;
    }
    &.accept:hover:not(:disabled) {
      color: #4caf50;
    }
    &.reject:hover:not(:disabled) {
      color: red;
    }
  }
}

.footer .request.active {
  outline: 2px solid white;
}

.chats-header {
  display: flex;
  align-items: center;
  gap: 8px;
  h3 {
    margin: 0;
    font-size: 120%;
    letter-spacing: 0;
  }
  .leave {
    background: none;
    border: 0;
    color: white;
    cursor: pointer;
    font-size: 110%;
    padding: 2px 4px;
    &:hover:not(:disabled) {
      color: red;
    }
  }
}

.where {
  opacity: 0.85;
}

.chat-list,
.room-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  > .empty {
    opacity: 0.6;
    font-style: italic;
  }
}

.place {
  border-left: 3px solid transparent;
  padding: 2px 0 2px 8px;
  border-radius: 4px;

  &.mine {
    border-left-color: $townsfolk;
    background: rgba(31, 101, 255, 0.15);
  }
}

// your own name, wherever it is listed
.me {
  font-weight: bold;
  color: $outsider;
}
.storyteller {
  font-style: italic;
}
.invited,
.spectator {
  opacity: 0.7;
  font-style: italic;
}

.rooms-header {
  text-align: left;
  font-family: inherit;
  font-weight: bold;
  letter-spacing: 0;
  margin-top: 4px;
  .closed {
    font-weight: normal;
    opacity: 0.7;
    margin-left: 4px;
  }
}

.room {
  padding: 0;
}

.room-button {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  background: none;
  border: 0;
  color: white;
  font: inherit;
  text-align: left;
  padding: 3px 8px;
  border-radius: 4px;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.1);
  }
  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .room-name {
    font-weight: bold;
  }
  .occupants {
    font-size: 90%;
    opacity: 0.85;
    .nobody {
      opacity: 0.6;
      font-style: italic;
    }
  }
}

.mine .room-button:disabled {
  opacity: 1;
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

// a narrow panel wraps the label rather than overflowing
.footer .request {
  height: auto;
  min-height: 32px;
  max-width: 100%;
  white-space: normal;
  line-height: 1.2;
  padding: 4px 8px;
}
</style>
