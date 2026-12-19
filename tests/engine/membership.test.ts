import { describe, it, expect } from "vitest";
import { apply, checkInvariants } from "../../engine/index.ts";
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

describe("member avatars (#150)", () => {
  const fox = {
    src: "/static/avatars/fox.svg",
    still: "/static/avatars/fox.svg",
  };
  const upload = {
    src: `/avatars/${"ab".repeat(16)}.webp`,
    still: `/avatars/${"ab".repeat(16)}-still.webp`,
  };

  it("takes an avatar when the host adds a member, or none", () => {
    let s = seatedGame();
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "p9", kind: "player", name: "Nine", avatar: fox },
    });
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "p8", kind: "player", name: "Eight", avatar: null },
    });
    expect(s.members.p9.avatar).toEqual(fox);
    expect("avatar" in s.members.p8).toBe(false);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("lets the host change and remove an avatar, even mid-game at night", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    s = must(s, SYSTEM, {
      type: "setMemberAvatar",
      member: "p1",
      avatar: upload,
    });
    expect(s.members.p1.avatar).toEqual(upload);
    s = must(s, SYSTEM, { type: "setMemberAvatar", member: "p1", avatar: fox });
    expect(s.members.p1.avatar).toEqual(fox);
    s = must(s, SYSTEM, {
      type: "setMemberAvatar",
      member: "p1",
      avatar: null,
    });
    expect("avatar" in s.members.p1).toBe(false);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("lets nobody in the game set anyone's avatar", () => {
    const s = seatedGame();
    for (const who of ["st", "p1", "spec"]) {
      const r = apply(s, as(who), {
        type: "setMemberAvatar",
        member: who,
        avatar: fox,
      });
      expect(r.ok, who).toBe(false);
    }
    expect(
      apply(s, SYSTEM, { type: "setMemberAvatar", member: "zz", avatar: fox })
        .ok,
    ).toBe(false);
  });
});

describe("removeMember", () => {
  const st = as("st");

  it("vacates the seat and removes their told info, notebook and requests", () => {
    let s = seatedGame();
    s = must(s, st, { type: "assignRole", seat: "s1", roleId: "imp" });
    s = must(s, st, { type: "sendCharacters" });
    s = must(s, as("p1"), {
      type: "saveNotebook",
      notebook: { roles: {}, reminders: {}, notes: "NOTE-p1" },
    });
    s = must(s, as("p2"), {
      type: "saveNotebook",
      notebook: { roles: {}, reminders: {}, notes: "NOTE-p2" },
    });
    s = must(s, st, { type: "requestPromotion", member: "p1" });
    s = must(s, st, { type: "requestPromotion", member: "p2" });
    expect(s.requests).toHaveLength(2);

    s = must(s, SYSTEM, { type: "removeMember", member: "p1" });
    expect(s.members.p1).toBeUndefined();
    expect(s.public.seatsById.s1.occupant).toBeNull();
    expect(s.public.seats).toContain("s1"); // the seat stays, empty
    expect(s.grimoire.roles.s1.roleId).toBe("imp"); // so does its character
    expect(s.told.p1).toBeUndefined();
    expect(s.notebooks.p1).toBeUndefined();
    expect(s.requests.map((r) => r.to)).toEqual(["p2"]);
    expect(s.notebooks.p2).toBeDefined();
    expect(checkInvariants(s)).toEqual([]);
    // they can't act any more, and can be added again
    expect(apply(s, as("p1"), { type: "claimSeat", seat: "s1" }).ok).toBe(
      false,
    );
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "p1", kind: "player", name: "Alice" },
    });
    expect(s.told.p1).toBeUndefined();
  });

  it("removes a storyteller's requests and keeps vote history ids", () => {
    let s = seatedGame();
    s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, st, { type: "endNomination", record: true });
    s = must(s, st, { type: "requestPromotion", member: "p3" });
    s = must(s, SYSTEM, { type: "removeMember", member: "st" });
    expect(s.requests).toEqual([]);
    expect(s.grimoire.voteHistory[0].voterMembers).toEqual(["p1"]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("refuses unknown members and anyone but the host", () => {
    const s = seatedGame();
    expect(apply(s, SYSTEM, { type: "removeMember", member: "zz" }).ok).toBe(
      false,
    );
    for (const who of ["st", "p1", "spec"]) {
      expect(
        apply(s, as(who), { type: "removeMember", member: "p2" }).ok,
        who,
      ).toBe(false);
    }
  });
});

describe("member pronouns (#307)", () => {
  it("takes pronouns when the host adds a member, trimmed; none when empty", () => {
    let s = seatedGame();
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "p9", kind: "player", name: "Nine", pronouns: " she/her " },
    });
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "p8", kind: "player", name: "Eight", pronouns: "  " },
    });
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "p7", kind: "player", name: "Seven", pronouns: null },
    });
    expect(s.members.p9.pronouns).toBe("she/her");
    expect("pronouns" in s.members.p8).toBe(false);
    expect("pronouns" in s.members.p7).toBe(false);
    expect("pronouns" in s.members.p1).toBe(false);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("lets the host change and clear pronouns, even mid-game at night", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    const set = (pronouns: string) =>
      (s = must(s, SYSTEM, {
        type: "setMemberPronouns",
        member: "spec",
        pronouns,
      }));
    set(" they/them ");
    expect(s.members.spec.pronouns).toBe("they/them");
    expect(checkInvariants(s)).toEqual([]);
    set("xe/xem");
    expect(s.members.spec.pronouns).toBe("xe/xem");
    set("");
    expect("pronouns" in s.members.spec).toBe(false);
    set("he/him");
    set("   ");
    expect("pronouns" in s.members.spec).toBe(false);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("lets nobody in the game set anyone's pronouns, themselves included", () => {
    const s = seatedGame();
    for (const who of ["st", "p1", "spec"]) {
      for (const member of ["p1", who]) {
        const r = apply(s, as(who), {
          type: "setMemberPronouns",
          member,
          pronouns: "x/y",
        });
        expect(r.ok, `${who} sets ${member}'s`).toBe(false);
      }
    }
    expect(
      apply(s, SYSTEM, {
        type: "setMemberPronouns",
        member: "zz",
        pronouns: "x",
      }).ok,
    ).toBe(false);
  });

  it("keeps a member's pronouns apart from their seat's", () => {
    let s = seatedGame();
    s = must(s, SYSTEM, {
      type: "setMemberPronouns",
      member: "p1",
      pronouns: "she/her",
    });
    expect(s.public.seatsById.s1.pronouns).toBe("");
    s = must(s, as("p1"), { type: "claimSeat", seat: null });
    expect(s.members.p1.pronouns).toBe("she/her");
  });
});
