import fc from "fast-check";
import type { EndgameCommand } from "../../../engine/slices/endgame.ts";
import type { Weighted } from "./shared.ts";

export const arbitraries: Weighted<EndgameCommand>[] = [
  { arbitrary: fc.constant({ type: "revealGrimoire" as const }), weight: 2 },
  { arbitrary: fc.constant({ type: "resetGame" as const }), weight: 1 },
];
