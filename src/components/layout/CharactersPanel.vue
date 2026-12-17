<template>
  <div class="characters-panel" data-test="characters-panel">
    <section
      v-for="group in groups"
      :key="group.team"
      class="team"
      :class="group.team"
      :data-team="group.team"
    >
      <h3>{{ group.title }}</h3>
      <ul>
        <li
          v-for="role in group.roles"
          :key="role.id"
          class="row"
          :class="group.team"
          data-test="character-row"
          :data-role="role.id"
        >
          <span
            class="icon"
            :style="{ backgroundImage: cssUrl(getImage(role, 0, ui)) }"
          ></span>
          <span class="text">
            <span class="name">{{ role.name }}</span>
            <span v-if="expanded" class="ability" data-test="character-ability">
              {{ role.ability }}
            </span>
          </span>
        </li>
      </ul>
    </section>
  </div>
</template>

<script>
// The CHARACTERS tab (#148): the script's characters by team, compact (icon
// and name) or expanded (with their abilities).
import cssUrl from "../../utils/cssUrl";
import { getImage } from "../../utils/roleImage";
import { scriptRoles, useGame } from "../../game";
import { useUiStore } from "../../stores/ui";

const TEAMS = [
  ["townsfolk", "Townsfolk"],
  ["outsider", "Outsiders"],
  ["minion", "Minions"],
  ["demon", "Demons"],
  ["traveller", "Travellers"],
];

export default {
  props: {
    expanded: { type: Boolean, default: false },
  },
  setup() {
    return { view: useGame().view, ui: useUiStore() };
  },
  computed: {
    groups() {
      const roles = scriptRoles(this.view);
      return TEAMS.map(([team, title]) => ({
        team,
        title,
        roles: roles.filter((role) => role.team === team),
      })).filter((group) => group.roles.length);
    },
  },
  methods: { cssUrl, getImage },
};
</script>

<style scoped lang="scss">
@import "./parchment.scss";
</style>
