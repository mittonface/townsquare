/**
 * URLs for images that are chosen at runtime (character icons, edition logos,
 * night sheet markers). Vite resolves these globs at build time; each value is
 * the final, hashed URL of the file.
 */
const urls = (
  modules: Record<string, string>,
  prefix: string,
): Record<string, string> =>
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

const warned = new Set<string>();
// Webpack's require() threw on a missing file; a glob lookup just misses, so
// say which file is missing instead of rendering url(undefined) silently.
const lookup = (
  table: Record<string, string>,
  key: string,
  kind: string,
): string | undefined => {
  const url = table[key];
  if (url === undefined && !warned.has(kind + key)) {
    warned.add(kind + key);
    console.warn(`Missing ${kind} image: ${key}`);
  }
  return url;
};

/** @param path e.g. "official/tb/imp_e.webp" */
export const iconUrl = (path: string) => lookup(icons, path, "icon");

/** @param id edition id, e.g. "tb" or "custom" */
export const editionUrl = (id: string) =>
  lookup(editions, `${id}.webp`, "edition");

/** @param id "dusk", "dawn", "minioninfo" or "demoninfo" */
export const nightMarkerUrl = (id: string) =>
  lookup(nightMarkers, `${id}.webp`, "night sheet");
