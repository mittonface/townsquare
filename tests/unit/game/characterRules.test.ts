import { describe, expect, it } from "vitest";
import { view } from "../../../engine/index.ts";
import {
  activeRules,
  CHARACTER_RULE_TEXT,
  seatCharacterRule,
} from "@/game/characterRules";
import {
  canRequestToJoin,
  invitable,
  playersMayTalk,
} from "@/game/conversations";
import { hasTokenMenu, tokenMenuItems } from "@/game/townSquare";
import { as, must, seatedGame } from "../../helpers/game.ts";

/** seatedGame with the Matron (#349) on the empty seat s4. */
const withMatron = () =>
  must(seatedGame(), as("st"), {
    type: "assignRole",
    seat: "s4",
    roleId: "matron",
  });

describe("character rules in the app (#349)", () => {
  it("puts the switch on the Matron's token, for storytellers only", () => {
    const state = withMatron();
    const st = view(state, "st");
    expect(seatCharacterRule(st, "s4")).toEqual({ rule: "matron", on: true });
    expect(tokenMenuItems(st, "s4").characterRule).toBe(true);
    expect(seatCharacterRule(st, "s1")).toBeNull();
    expect(tokenMenuItems(st, "s1").characterRule).toBe(false);
    // players see the Traveller, not the switch
    const p1 = view(state, "p1");
    expect(seatCharacterRule(p1, "s4")).toBeNull();
    expect(tokenMenuItems(p1, "s4").characterRule).toBe(false);

    const off = must(state, as("st"), {
      type: "setCharacterRule",
      rule: "matron",
      on: false,
    });
    expect(seatCharacterRule(view(off, "st"), "s4")).toEqual({
      rule: "matron",
      on: false,
    });
    expect(hasTokenMenu(view(off, "st"), "s4")).toBe(true);
  });

  it("offers players only the storytellers to invite, and no join requests, while it's on", () => {
    const state = withMatron();
    const p1 = view(state, "p1");
    expect(playersMayTalk(p1)).toBe(false);
    expect(invitable(p1).map((m) => m.id)).toEqual(["st"]);
    expect(activeRules(p1)).toEqual(["matron"]);

    const off = view(
      must(state, as("st"), {
        type: "setCharacterRule",
        rule: "matron",
        on: false,
      }),
      "p1",
    );
    expect(playersMayTalk(off)).toBe(true);
    expect(activeRules(off)).toEqual([]);
    expect(invitable(off).map((m) => m.id)).toContain("p2");
  });

  it("doesn't let a player ask to join the storyteller's chat while it's on", () => {
    let state = withMatron();
    state = must(state, as("st"), { type: "startConversation", with: ["p1"] });
    const c = Object.keys(state.conversations.byId)[0];
    expect(canRequestToJoin(view(state, "p2"), c)).toBe(false);
  });

  it("tells players without naming the character", () => {
    for (const text of Object.values(CHARACTER_RULE_TEXT)) {
      for (const line of [text.notice, text.turnedOn, text.turnedOff]) {
        expect(line ?? "").not.toMatch(/matron|organ|grinder/i);
      }
    }
  });

  it("puts the Organ Grinder's switch on its token (#356), and tells nobody", () => {
    const state = must(seatedGame(), as("st"), {
      type: "assignRole",
      seat: "s4",
      roleId: "organgrinder",
    });
    const st = view(state, "st");
    expect(seatCharacterRule(st, "s4")).toEqual({
      rule: "organGrinder",
      on: true,
    });
    expect(tokenMenuItems(st, "s4").characterRule).toBe(true);
    // a hidden rule: no notice or toast, for players or storytellers
    expect(activeRules(st)).toEqual([]);
    const p1 = view(state, "p1");
    expect(seatCharacterRule(p1, "s4")).toBeNull();
    expect(activeRules(p1)).toEqual([]);
    expect(CHARACTER_RULE_TEXT.organGrinder.notice).toBeNull();

    const off = must(state, as("st"), {
      type: "setCharacterRule",
      rule: "organGrinder",
      on: false,
    });
    expect(seatCharacterRule(view(off, "st"), "s4")).toEqual({
      rule: "organGrinder",
      on: false,
    });
  });
});
