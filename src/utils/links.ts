/**
 * Where this instance's "source" links point. GPL hygiene: each deployment
 * links to its own source. Set VITE_SOURCE_URL at build time to override.
 */
export const SOURCE_URL: string =
  import.meta.env.VITE_SOURCE_URL || "https://github.com/mittonface/townsquare";

/** The community link (the cog menu's App tab); set VITE_COMMUNITY_URL to override. */
export const COMMUNITY_URL: string =
  import.meta.env.VITE_COMMUNITY_URL || "https://discord.gg/botc";

/** Documentation for writing custom characters. */
export const CUSTOM_CHARACTER_DOCS_URL = `${SOURCE_URL}#custom-character-support`;

/** Licence notices for bundled third-party code (public/THIRD_PARTY_NOTICES.txt). */
export const NOTICES_URL = "/THIRD_PARTY_NOTICES.txt";
