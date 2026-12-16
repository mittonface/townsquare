import fc from "fast-check";
import type { MembershipCommand } from "../../../engine/slices/membership.ts";
import { memberArb, type Weighted } from "./shared.ts";

// Adding and connecting members is the host's job (the fixture sets it up),
// but renaming changes what everyone sees.
export const arbitraries: Weighted<MembershipCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setMyName" as const),
      name: fc.constantFrom("Zed", "", "  Zoe "),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setMemberName" as const),
      member: memberArb,
      name: fc.constantFrom("Zed", "", "  Zoe "),
    }),
    weight: 1,
  },
];
