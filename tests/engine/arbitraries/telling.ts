import fc from "fast-check";
import type { TellingCommand } from "../../../engine/slices/telling.ts";
import type { Weighted } from "./shared.ts";

export const arbitraries: Weighted<TellingCommand>[] = [
  { arbitrary: fc.constant({ type: "sendCharacters" as const }), weight: 2 },
];
