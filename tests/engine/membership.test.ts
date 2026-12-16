import { describe, it, expect } from "vitest";
import { apply } from "../../engine/index.ts";
import { as, must, seatedGame, SYSTEM } from "./fixtures.ts";

describe("member names", () => {
  it("lets the host apply an account's new name, even mid-game", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    s = must(s, SYSTEM, { type: "setMemberName", member: "p1", name: "  Al " });
    expect(s.members.p1.name).toBe("Al");
    expect(s.public.seatsById.s1.label).toBe("");
  });

  it("refuses empty names and unknown members", () => {
    const s = seatedGame();
    const rename = (member: string, name: string) =>
      apply(s, SYSTEM, { type: "setMemberName", member, name }).ok;
    expect(rename("p1", "   ")).toBe(false);
    expect(rename("zz", "x")).toBe(false);
  });

  it("lets nobody in the game rename anyone, themselves included", () => {
    const s = seatedGame();
    for (const who of ["st", "p1", "p2", "spec"]) {
      for (const member of ["p1", who]) {
        const r = apply(s, as(who), {
          type: "setMemberName",
          member,
          name: "x",
        });
        expect(r.ok, `${who} renames ${member}`).toBe(false);
      }
    }
    expect(
      apply(s, as("p1"), { type: "setMyName", name: "x" } as never).ok,
    ).toBe(false);
  });
});
