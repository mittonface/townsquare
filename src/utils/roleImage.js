import { iconUrl } from "./assets";

/**
 * The image URL for a character token.
 *
 * @param role a role definition (official or custom; see engine RoleDefinition)
 * @param alignmentIndex 0 = default, 1 = good, 2 = evil
 * @param prefs the viewer's art preferences: `isImageOptIn` (show custom
 *   script artwork) and `isArtUnofficial` (use the unofficial icon set)
 */
export function getImage(
  role,
  alignmentIndex = 0,
  { isImageOptIn = false, isArtUnofficial = false } = {},
) {
  if (role.image && isImageOptIn) {
    if (Array.isArray(role.image)) {
      return role.image[alignmentIndex] || role.image[0];
    }
    return role.image;
  }

  const useUnofficialArt =
    ["good", "evil"].includes(role.imageAlt) || isArtUnofficial;
  const alignment = ["fabled", "loric"].includes(role.team)
    ? ""
    : ["townsfolk", "outsider"].includes(role.team)
      ? alignmentIndex === 0
        ? "_g"
        : "_e"
      : ["minion", "demon"].includes(role.team)
        ? alignmentIndex === 0
          ? "_e"
          : "_g"
        : alignmentIndex === 1
          ? "_g"
          : alignmentIndex === 2
            ? "_e"
            : "";
  return iconUrl(
    (useUnofficialArt
      ? "unofficial/" +
        (alignmentIndex > 0 ? "Alternate/" : "") +
        (role.imageAlt || role.id) +
        (role.team === "traveller" ? alignment : "")
      : "official/" +
        (role.imageAlt ? "generic" : role.edition) +
        "/" +
        (role.imageAlt || role.id) +
        alignment) + ".webp",
  );
}
