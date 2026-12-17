import { iconUrl } from "./assets.ts";

/**
 * What getImage reads: a role definition (engine RoleDefinition) or a
 * reminder token (src/game/helpers.ts ReminderToken).
 */
export interface RoleImageSource {
  id?: string;
  team?: string;
  edition?: string;
  image?: string | string[];
  imageAlt?: string;
}

/**
 * The image URL for a character token.
 *
 * @param role a role definition (official or custom) or a reminder token
 * @param alignmentIndex 0 = default, 1 = good, 2 = evil
 * @param prefs the viewer's art preferences: `isImageOptIn` (show custom
 *   script artwork) and `isArtUnofficial` (use the unofficial icon set)
 */
export function getImage(
  role: RoleImageSource,
  alignmentIndex = 0,
  {
    isImageOptIn = false,
    isArtUnofficial = false,
  }: { isImageOptIn?: boolean; isArtUnofficial?: boolean } = {},
): string | undefined {
  if (role.image && isImageOptIn) {
    if (Array.isArray(role.image)) {
      return role.image[alignmentIndex] || role.image[0];
    }
    return role.image;
  }

  const team = role.team ?? "";
  const useUnofficialArt =
    role.imageAlt === "good" || role.imageAlt === "evil" || isArtUnofficial;
  const alignment = ["fabled", "loric"].includes(team)
    ? ""
    : ["townsfolk", "outsider"].includes(team)
      ? alignmentIndex === 0
        ? "_g"
        : "_e"
      : ["minion", "demon"].includes(team)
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
