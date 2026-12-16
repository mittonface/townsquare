import type { MembershipCommand } from "../../../engine/slices/membership.ts";
import type { Weighted } from "./shared.ts";

// Membership is the host's job (system actor); the fixture sets it up.
export const arbitraries: Weighted<MembershipCommand>[] = [];
