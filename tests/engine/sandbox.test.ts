// The bot sandbox (#248): bots are players the host adds to sandbox games
// only; a sandbox is decided when the game is created and never changes.
import { describe, expect, it } from "vitest";
import {
  apply,
  checkInvariants,
  createGame,
  normalizeState,
  view,
  type GameState,
} from "../../engine/index.ts";
import { as, must, seatedGame, SYSTEM } from "./fixtures.ts";

const bot = (id: string) => ({
  type: "addMember" as const,
  member: { id, kind: "player" as const, name: id, bot: true as const },
});

function sandboxGame(): GameState {
  let s = createGame("tb", { sandbox: true });
  s = must(s, SYSTEM, {
    type: "addMember",
    member: { id: "st", kind: "storyteller", name: "Storyteller" },
  });
  return must(s, as("st"), { type: "addSeats", count: 3 });
}

describe("sandbox games (#248)", () => {
  it("are normal games unless the host creates one as a sandbox", () => {
    expect(createGame().public.sandbox).toBe(false);
    expect(createGame("tb", { sandbox: true }).public.sandbox).toBe(true);
  });

  it("loads games saved before sandboxes as normal games", () => {
    const old = createGame() as unknown as { public: Record<string, unknown> };
    delete old.public.sandbox;
    expect(normalizeState(old as unknown as GameState).public.sandbox).toBe(
      false,
    );
  });

  it("refuses bots in a normal game", () => {
    const r = apply(seatedGame(), SYSTEM, bot("bot-1"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/sandbox/);
  });

  it("lets nobody but the host add a bot, even in a sandbox", () => {
    const s = sandboxGame();
    for (const who of ["st", "nobody"]) {
      expect(apply(s, as(who), bot("bot-1")).ok, who).toBe(false);
    }
    expect(apply(s, SYSTEM, bot("bot-1")).ok).toBe(true);
  });

  it("makes bots players", () => {
    const r = apply(sandboxGame(), SYSTEM, {
      type: "addMember",
      member: { id: "bot-st", kind: "storyteller", name: "x", bot: true },
    });
    expect(r.ok).toBe(false);
  });

  it("keeps the sandbox through a new game", () => {
    let s = must(sandboxGame(), SYSTEM, bot("bot-1"));
    s = must(s, as("st"), { type: "resetGame" });
    expect(s.public.sandbox).toBe(true);
    expect(s.members["bot-1"].bot).toBe(true);
  });

  it("lets bots play through the same commands as any player", () => {
    let s = sandboxGame();
    s = must(s, SYSTEM, bot("bot-1"));
    s = must(s, SYSTEM, bot("bot-2"));
    const [s1, s2] = s.public.seats;
    s = must(s, as("bot-1"), { type: "claimSeat", seat: s1 });
    s = must(s, as("bot-2"), { type: "claimSeat", seat: s2 });
    s = must(s, as("st"), { type: "nominate", nominator: s1, nominee: s2 });
    s = must(s, as("bot-1"), { type: "vote", seat: s1, value: 1 });
    // a bot is held to a player's rules: not another seat's vote, no grimoire
    expect(apply(s, as("bot-1"), { type: "vote", seat: s2, value: 1 }).ok).toBe(
      false,
    );
    expect(
      apply(s, as("bot-1"), { type: "setDead", seat: s2, isDead: true }).ok,
    ).toBe(false);
    expect(view(s, "bot-1").grimoire).toBeNull();
    expect(view(s, "bot-1").me?.bot).toBe(true);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("finds a bot outside a sandbox a broken state", () => {
    const s = must(sandboxGame(), SYSTEM, bot("bot-1"));
    const broken = structuredClone(s);
    broken.public.sandbox = false;
    expect(checkInvariants(broken)).toContain("bot bot-1 outside a sandbox");
  });
});
