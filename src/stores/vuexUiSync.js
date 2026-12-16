/**
 * TEMPORARY, for the component migration (docs/design/ui-engine-migration.md):
 * keeps the UI fields still read from Vuex (`state.grimoire.zoom`,
 * `state.modals.*`, ...) in step with the Pinia UI store, both ways, so
 * converted and unconverted components agree on which modal is open, the
 * zoom level and so on. The Pinia store is the source of truth.
 *
 * Delete this file, its call in main.js and the `syncUi` mutation once no
 * component reads those fields from Vuex.
 */

export const UI_FIELDS = [
  "zoom",
  "background",
  "isPublic",
  "isMenuOpen",
  "isNightOrder",
  "isMuted",
  "isStatic",
  "isArtUnofficial",
  "isImageOptIn",
  "isMockAssignmentsAllowed",
];

// Vuex mutations that change one of those fields
const UI_MUTATIONS = new Set([
  "setZoom",
  "setBackground",
  "toggleGrimoire",
  "toggleMenu",
  "toggleNightOrder",
  "toggleMuted",
  "toggleStatic",
  "toggleUnofficial",
  "toggleImageOptIn",
  "toggleMockAssignments",
  "toggleModal",
  "setEdition", // closes the edition modal
]);

/**
 * @param store the Vuex store (needs the `syncUi` mutation)
 * @param ui the Pinia UI store
 * @returns a function that stops syncing
 */
export function syncUiWithVuex(store, ui) {
  const snapshot = () => ({
    ...Object.fromEntries(UI_FIELDS.map((key) => [key, ui[key]])),
    modals: { ...ui.modals },
  });
  store.commit("syncUi", snapshot());

  const stopPinia = ui.$subscribe(() => store.commit("syncUi", snapshot()), {
    flush: "sync",
  });
  const stopVuex = store.subscribe(({ type }, { grimoire, modals }) => {
    if (!UI_MUTATIONS.has(type)) return;
    ui.$patch((s) => {
      for (const key of UI_FIELDS) {
        if (s[key] !== grimoire[key]) s[key] = grimoire[key];
      }
      for (const name of Object.keys(s.modals)) {
        if (s.modals[name] !== modals[name]) s.modals[name] = modals[name];
      }
    });
  });
  return () => {
    stopPinia();
    stopVuex();
  };
}
