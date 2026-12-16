/**
 * URLs for images that are chosen at runtime (character icons, edition logos,
 * night sheet markers). Vite resolves these globs at build time; each value is
 * the final, hashed URL of the file.
 */
const urls = (modules, prefix) =>
  Object.fromEntries(
    Object.entries(modules).map(([path, url]) => [
      path.slice(prefix.length),
      url,
    ]),
  );

const icons = urls(
  import.meta.glob("../assets/icons/**/*.webp", {
    eager: true,
    query: "?url",
    import: "default",
  }),
  "../assets/icons/",
);

const editions = urls(
  import.meta.glob("../assets/editions/*.webp", {
    eager: true,
    query: "?url",
    import: "default",
  }),
  "../assets/editions/",
);

const nightMarkers = urls(
  import.meta.glob("../assets/{dusk,dawn,minioninfo,demoninfo}.webp", {
    eager: true,
    query: "?url",
    import: "default",
  }),
  "../assets/",
);

/** @param path e.g. "official/tb/imp_e.webp" */
export const iconUrl = (path) => icons[path];

/** @param id edition id, e.g. "tb" or "custom" */
export const editionUrl = (id) => editions[`${id}.webp`];

/** @param id "dusk", "dawn", "minioninfo" or "demoninfo" */
export const nightMarkerUrl = (id) => nightMarkers[`${id}.webp`];
