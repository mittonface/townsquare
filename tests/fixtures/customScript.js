/**
 * A homebrew script in the JSON format the edition modal accepts.
 * Returned fresh on every call because setCustomRoles mutates its input.
 */
export const customScript = () => [
  {
    id: "_meta",
    name: "Homebrew Test",
    author: "Test Author",
    firstNight: ["dusk", "Custom_Seer", "poisoner", "washerwoman", "dawn"],
    otherNight: ["dusk", "poisoner", "Custom_Seer", "imp", "dawn"],
  },
  "washerwoman",
  { id: "poisoner" },
  { id: "imp" },
  {
    id: "Custom_Seer",
    name: "Custom Seer",
    team: "townsfolk",
    ability: "Each night, you learn something.",
    firstNight: 5,
    otherNight: -10,
    firstNightReminder: "Wake the Custom Seer.",
    otherNightReminder: "Wake the Custom Seer again.",
    reminders: ["Seen"],
    remindersGlobal: ["Global"],
    setup: true,
    image: "https://example.com/seer.png",
    jinxes: [{ id: "imp", reason: "The Imp cannot see the Custom Seer." }],
    special: [{ name: "grimoire", type: "signal", value: "bluff" }],
    flavor: "Sees all, tells little.",
  },
  {
    id: "wanderer",
    name: "Wanderer",
    team: "traveler",
    ability: "You wander.",
  },
  {
    id: "custom_fable",
    name: "Custom Fable",
    team: "fabled",
    ability: "Something fabulous happens.",
    firstNight: 2,
  },
];

/**
 * Mirror of EditionModal.parseRoles: split off _meta, clean night order ids,
 * then commit setNpcs / setCustomRoles / setEdition like the host does.
 */
export const loadScript = (store, script) => {
  let roles = script.map((role) =>
    typeof role === "string" ? { id: role } : role,
  );
  const metaIndex = roles.findIndex(({ id }) => id === "_meta");
  let meta = {};
  if (metaIndex > -1) {
    meta = roles.splice(metaIndex, 1).pop();
  }
  const clean = store.getters.clean;
  if (meta.firstNight) meta.firstNight = meta.firstNight.map(clean);
  if (meta.otherNight) meta.otherNight = meta.otherNight.map(clean);
  store.commit("setNpcs", []);
  store.commit("setCustomRoles", roles);
  store.commit("setEdition", Object.assign({}, meta, { id: "custom" }));
};

/** Seat one player per role id (looked up in roles, otherNpcs, or official). */
export const seatPlayers = (store, roles) => {
  roles.forEach((role, index) => {
    store.commit("players/add", `p${index}`);
    const player = store.state.players.players[index];
    store.commit("players/update", { player, property: "role", value: role });
  });
};
