import { describe, it, expect } from "vitest";
import { apply } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

describe("member names", () => {
  it("lets members set their own name while self-naming is on", () => {
    let s = seatedGame();
    s = must(s, as("p1"), { type: "setMyName", name: "  Ally " });
    expect(s.members.p1.name).toBe("Ally");
    expect(s.public.seatsById.s1.label).toBe("");
  });

  it("refuses empty names", () => {
    const s = seatedGame();
    expect(apply(s, as("p1"), { type: "setMyName", name: "   " }).ok).toBe(
      false,
    );
  });

  it("stops self-naming when the setting is off, but not the storyteller", () => {
    let s = must(seatedGame(), as("st"), {
      type: "setSetting",
      key: "allowSelfNaming",
      value: false,
    });
    expect(apply(s, as("p1"), { type: "setMyName", name: "x" }).ok).toBe(false);
    s = must(s, as("st"), { type: "setMyName", name: "Narrator" });
    expect(s.members.st.name).toBe("Narrator");
  });

  it("lets only a storyteller rename another member", () => {
    let s = seatedGame();
    expect(
      apply(s, as("p2"), { type: "setMemberName", member: "p1", name: "x" }).ok,
    ).toBe(false);
    s = must(s, as("st"), { type: "setMemberName", member: "p1", name: "Al" });
    expect(s.members.p1.name).toBe("Al");
    expect(
      apply(s, as("st"), { type: "setMemberName", member: "zz", name: "x" }).ok,
    ).toBe(false);
  });
});
