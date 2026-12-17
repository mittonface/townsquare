<template>
  <ul class="info">
    <li
      class="edition"
      :class="['edition-' + edition.id]"
      :style="{
        backgroundImage: cssUrl(
          edition.logo && ui.isImageOptIn
            ? edition.logo
            : editionUrl(edition.id),
        ),
      }"
    ></li>
    <li
      v-if="view.public.result"
      class="result"
      :class="view.public.result.winner"
      data-test="game-result"
    >
      {{ view.public.result.winner === "good" ? "Good" : "Evil" }} wins
    </li>
    <li v-if="!stats.setup">Please add more players!</li>
    <li>
      <span class="meta" v-if="!(edition.isOfficial || edition.hideTitle)">
        {{ edition.name }}
        {{ edition.author ? "by " + edition.author : "" }}
      </span>
      <span>
        {{ stats.seats }} <font-awesome-icon class="players" icon="users" />
      </span>
      <span>
        {{ stats.alive }}
        <font-awesome-icon class="alive" icon="heart-pulse" />
      </span>
      <span>
        {{ stats.votes }}
        <font-awesome-icon class="votes" icon="check-to-slot" />
      </span>
    </li>
    <li v-if="stats.setup">
      <span>
        {{ stats.setup.townsfolk }}
        <font-awesome-icon class="townsfolk" icon="user-group" />
      </span>
      <span>
        {{ stats.setup.outsider }}
        <font-awesome-icon
          class="outsider"
          :icon="stats.setup.outsider > 1 ? 'user-group' : 'user'"
        />
      </span>
      <span>
        {{ stats.setup.minion }}
        <font-awesome-icon
          class="minion"
          :icon="stats.setup.minion > 1 ? 'user-group' : 'user'"
        />
      </span>
      <span>
        {{ stats.setup.demon }}
        <font-awesome-icon
          class="demon"
          :icon="stats.setup.demon > 1 ? 'user-group' : 'user'"
        />
      </span>
      <span v-if="stats.travellers">
        {{ stats.travellers }}
        <font-awesome-icon
          class="traveller"
          :icon="stats.travellers > 1 ? 'user-group' : 'user'"
        />
      </span>
      <span v-if="view.public.phase.time === 'night'">
        Night phase
        <font-awesome-icon :icon="['fas', 'cloud-moon']" />
      </span>
    </li>
  </ul>
</template>

<script>
import cssUrl from "../utils/cssUrl";
import { editionUrl } from "../utils/assets";
import { townStats, useGame } from "../game";
import { useUiStore } from "../stores/ui";

export default {
  setup() {
    return { view: useGame().view, ui: useUiStore() };
  },
  computed: {
    stats() {
      return townStats(this.view);
    },
    edition() {
      return this.view.public.script.edition;
    },
  },
  methods: {
    cssUrl,
    editionUrl,
  },
};
</script>

<style lang="scss" scoped>
@import "../vars.scss";

.info {
  position: absolute;
  display: flex;
  width: 20%;
  height: 20%;
  padding: 50px 0 0;
  align-items: center;
  align-content: center;
  justify-content: center;
  flex-wrap: wrap;
  background: url("../assets/demon-head.webp") center center no-repeat;
  background-size: auto 100%;

  @media (orientation: portrait) {
    width: 30%;
    background-size: contain;
  }
  li.result {
    font-size: 150%;
    &.good {
      color: $townsfolk;
    }
    &.evil {
      color: $demon;
    }
  }
  li {
    font-weight: bold;
    width: 100%;
    filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.7));
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    text-shadow:
      0 2px 1px black,
      0 -2px 1px black,
      2px 0 1px black,
      -2px 0 1px black;

    span {
      white-space: nowrap;
    }

    .meta {
      text-align: center;
      flex-basis: 100%;
      font-family: PiratesBay, sans-serif;
      font-weight: normal;
    }

    svg {
      margin-right: 10px;
    }

    .players {
      color: #00f700;
    }
    .alive {
      color: #ff4a50;
    }
    .votes {
      color: #fff;
    }
    .townsfolk {
      color: $townsfolk;
    }
    .outsider {
      color: $outsider;
    }
    .minion {
      color: $minion;
    }
    .demon {
      color: $demon;
    }
    .traveller {
      color: $traveller;
    }
  }

  li.edition {
    width: 220px;
    height: 200px;
    max-width: 100%;
    max-height: 100%;
    background-position: 0 center;
    background-repeat: no-repeat;
    background-size: 100% auto;
    position: absolute;
    top: -25%;
  }
}
</style>
