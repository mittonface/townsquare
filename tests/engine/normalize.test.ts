import { describe, it, expect } from "vitest";
import {
  apply,
  checkInvariants,
  normalizeState,
  view,
} from "../../engine/index.ts";
import type { GameState } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

/** A state as an engine from before conversations (and endGame) saved it. */
function oldState(): GameState {
  let s = must(seatedGame(), as("st"), {
    type: "assignRole",
    seat: "s1",
    roleId: "imp",
  });
  s = must(s, as("st"), { type: "setPhase", time: "night" });
  type Loose = Record<string, unknown>;
  const old = structuredClone(s);
  const top = old as unknown as Loose;
  delete top.conversations;
  delete top.spectatorLocations;
  delete top.gameNumber;
  const pub = old.public as unknown as Loose;
  delete pub.result;
  delete pub.claimsOpen;
  delete pub.storytellerNotice;
  delete pub.ghostVotesRestored;
  for (const seat of Object.values(old.public.seatsById)) {
    delete (seat as unknown as Loose).label;
  }
  return old;
}

describe("normalizeState", () => {
  it("fills in the fields added since a state was saved", () => {
    const state = normalizeState(oldState());
    expect(checkInvariants(state)).toEqual([]);
    expect(state.conversations).toEqual({
      byId: {},
      invites: [],
      joinRequests: [],
    });
    expect(state.spectatorLocations).toEqual({});
    expect(state.gameNumber).toBe(1);
    expect(state.public.result).toBeNull();
    expect(state.public.claimsOpen).toBe(false);
    expect(state.public.storytellerNotice).toBeNull();
    expect(state.public.ghostVotesRestored).toBeNull();
    expect(state.public.seatsById.s1.label).toBe("");
    // and keeps everything else
    expect(state.grimoire.roles.s1.roleId).toBe("imp");
    expect(state.public.phase).toEqual({ time: "night", number: 1 });
  });

  it("gives a state that renders views and accepts startConversation", () => {
    const state = normalizeState(oldState());
    for (const viewer of ["st", "p1", "spec"]) {
      expect(view(state, viewer).conversations.byId).toEqual({});
    }
    const result = apply(state, as("st"), {
      type: "startConversation",
      with: ["p1"],
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(checkInvariants(result.state)).toEqual([]);
  });

  it("leaves a current state as it is, and never mutates its input", () => {
    const current = must(seatedGame(), as("p1"), {
      type: "startConversation",
      with: ["p2"],
    });
    const before = structuredClone(current);
    expect(normalizeState(current)).toEqual(current);
    expect(current).toEqual(before);
    const old = oldState();
    const copy = structuredClone(old);
    normalizeState(old);
    expect(old).toEqual(copy);
  });

  it("drops the pronouns typed for an occupied seat, keeps an empty one's (#307)", () => {
    let s = must(seatedGame(), as("st"), {
      type: "setPronouns",
      seat: "s4",
      pronouns: "they/them",
    });
    // as an engine from before #307 let the occupant type them
    s = structuredClone(s);
    s.public.seatsById.s1.pronouns = "she/her";
    const state = normalizeState(s);
    expect(state.public.seatsById.s1.pronouns).toBe("");
    expect(state.public.seatsById.s4.pronouns).toBe("they/them");
    expect(checkInvariants(state)).toEqual([]);
  });
});
