import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import Vote from "@/components/Vote.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

const nominated = (state = seatedGame()) => {
  const [s1, s2] = state.public.seats;
  return must(state, as("st"), {
    type: "nominate",
    nominator: s1,
    nominee: s2,
  });
};

const button = (wrapper, text) =>
  wrapper.findAll(".button").find((b) => b.text() === text);

const click = async (wrapper, text) => {
  const b = button(wrapper, text);
  expect(b, `button "${text}"`).toBeTruthy();
  await b.trigger("click");
  await nextTick();
};

const nomination = (client) => client.view.value.public.nomination;

describe("Vote (storyteller)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("names the nominator and nominee and the majority", () => {
    const { wrapper } = mountWithGame(Vote, { state: nominated() });
    const text = wrapper.text();
    expect(text).toContain("nominated");
    expect(text).toContain("0 votes");
    // 4 seats, nothing dead: majority 2
    expect(text).toContain("majority is 2");
    expect(wrapper.find(".nominator").exists()).toBe(true);
  });

  it("runs a vote from start to history without timers of its own", async () => {
    const state = nominated();
    const { wrapper, client } = mountWithGame(Vote, { state });
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    await click(wrapper, "Start");
    expect(nomination(client)).toMatchObject({
      inProgress: true,
      lockedUpTo: 1,
    });

    // the storyteller sets some ballots while it runs
    const [s1, s2, s3] = state.public.seats;
    await client.send({ type: "vote", seat: s1, value: 1 });
    await client.send({ type: "vote", seat: s2, value: 1 });
    await client.send({ type: "vote", seat: s3, value: 1 });

    // 4 seats: ticks lock seats 2, 3, 4 and then past the end
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(nomination(client)).toMatchObject({
      inProgress: false,
      lockedUpTo: 5,
    });
    expect(wrapper.text()).toContain("Restart");
    expect(setIntervalSpy).not.toHaveBeenCalled();

    await click(wrapper, "Close");
    expect(nomination(client)).toBeNull();
    const [record] = client.view.value.grimoire.voteHistory;
    expect(record).toMatchObject({
      nominatorName: "Alice",
      nomineeName: "Bob",
      kind: "execution",
    });
    expect(record.count).toBe(3);
    // the host stamps the end of the vote
    expect(record.at).toBe(Date.now());
  });

  it("closes a vote that didn't run to the end without recording it", async () => {
    const { wrapper, client } = mountWithGame(Vote, { state: nominated() });
    expect(button(wrapper, "Close")).toBeTruthy();
    await click(wrapper, "Close");
    expect(nomination(client)).toBeNull();
    expect(client.view.value.grimoire.voteHistory).toEqual([]);
  });

  it("counts down 4 seconds before locking the first seat", async () => {
    const { wrapper, client } = mountWithGame(Vote, { state: nominated() });
    await click(wrapper, "Countdown");
    expect(nomination(client)).toMatchObject({
      inProgress: true,
      countingDown: true,
      lockedUpTo: 0,
    });
    await nextTick();
    expect(wrapper.find(".countdown").exists()).toBe(true);

    await vi.advanceTimersByTimeAsync(3999);
    expect(nomination(client).lockedUpTo).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(nomination(client)).toMatchObject({
      countingDown: false,
      lockedUpTo: 1,
    });
    await nextTick();
    expect(wrapper.find(".countdown").exists()).toBe(false);
  });

  it("pauses and resumes", async () => {
    const { wrapper, client } = mountWithGame(Vote, { state: nominated() });
    await click(wrapper, "Start");
    await vi.advanceTimersByTimeAsync(1000);
    expect(nomination(client).lockedUpTo).toBe(2);

    await click(wrapper, "Pause");
    expect(nomination(client).paused).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(nomination(client).lockedUpTo).toBe(2);
    expect(button(wrapper, "Resume")).toBeTruthy();

    await click(wrapper, "Resume");
    expect(nomination(client).paused).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(nomination(client).lockedUpTo).toBe(3);
  });

  it("resets (stops) the vote", async () => {
    const { wrapper, client } = mountWithGame(Vote, { state: nominated() });
    await click(wrapper, "Start");
    await vi.advanceTimersByTimeAsync(1000);
    await click(wrapper, "Reset");
    expect(nomination(client)).toMatchObject({
      inProgress: false,
      lockedUpTo: 0,
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(nomination(client).lockedUpTo).toBe(0);
    expect(button(wrapper, "Start")).toBeTruthy();
  });

  it("changes the voting speed within 0.5s to 4s", async () => {
    const { wrapper, client } = mountWithGame(Vote, { state: nominated() });
    const [minus, plus] = wrapper.findAll(".buttons button");
    await plus.trigger("click");
    expect(nomination(client).speedMs).toBe(1100);
    for (let i = 0; i < 20; i++) await minus.trigger("click");
    expect(nomination(client).speedMs).toBe(500);
    expect(wrapper.text()).toContain("0.5s");
  });

  it("marks and clears the nominee for execution", async () => {
    const state = nominated();
    const { wrapper, client } = mountWithGame(Vote, { state });
    await click(wrapper, "Mark");
    expect(client.view.value.public.markedSeat).toBe(state.public.seats[1]);
    await nextTick();
    expect(button(wrapper, "Mark").classes()).toContain("disabled");
    await click(wrapper, "Clear mark");
    expect(client.view.value.public.markedSeat).toBeNull();
  });

  it("warns about unoccupied seats", () => {
    const { wrapper } = mountWithGame(Vote, { state: nominated() });
    expect(wrapper.text()).toContain("Some seats are unoccupied");
  });

  it("swaps Start for Pause and Reset while the clock runs", async () => {
    const { wrapper, client } = mountWithGame(Vote, { state: nominated() });
    await click(wrapper, "Start");
    expect(button(wrapper, "Start")).toBeUndefined();
    expect(button(wrapper, "Pause")).toBeTruthy();
    expect(button(wrapper, "Reset")).toBeTruthy();
    expect(nomination(client).inProgress).toBe(true);
  });
});

describe("Vote (player)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const playerVote = async (props = {}) => {
    const state = nominated();
    const mounted = mountWithGame(Vote, { state, me: "p1", ...props });
    // the storyteller starts the vote through the same engine
    mounted.client.act(as("st"), { type: "startVote", countdown: false });
    await nextTick();
    return { ...mounted, seats: state.public.seats };
  };

  it("casts the player's own ballot with the buttons", async () => {
    const { wrapper, client, seats } = await playerVote();
    expect(button(wrapper, "Start")).toBeUndefined();
    await click(wrapper, "Hand UP");
    expect(client.view.value.ballots.votes[seats[0]]).toBe(1);
    expect(button(wrapper, "Hand UP").classes()).toContain("disabled");
    await click(wrapper, "Hand DOWN");
    expect(client.view.value.ballots.votes[seats[0]]).toBe(0);
  });

  /** The 0 | 1 | 2 control's button for `n` votes (#351). */
  const count = (wrapper, n) => wrapper.find(`[data-test="vote-count-${n}"]`);

  it("offers a 0 | 1 | 2 choice, not Hand UP, to a seat with two votes (#351)", async () => {
    const state = must(nominated(), as("st"), {
      type: "setSetting",
      key: "twoVotesEnabled",
      value: true,
    });
    const [s1] = state.public.seats;
    const two = must(state, as("st"), {
      type: "setTwoVotes",
      seat: s1,
      hasTwoVotes: true,
    });
    const { wrapper, client } = mountWithGame(Vote, { state: two, me: "p1" });
    client.act(as("st"), { type: "startVote", countdown: false });
    await nextTick();
    expect(button(wrapper, "Hand UP")).toBeUndefined();
    expect(button(wrapper, "x2")).toBeUndefined();
    expect(count(wrapper, 0).attributes("aria-checked")).toBe("true");
    await count(wrapper, 2).trigger("click");
    await nextTick();
    expect(client.view.value.ballots.votes[s1]).toBe(2);
    expect(count(wrapper, 2).attributes("aria-checked")).toBe("true");
    expect(count(wrapper, 0).attributes("aria-checked")).toBe("false");
    await count(wrapper, 1).trigger("click");
    await nextTick();
    expect(client.view.value.ballots.votes[s1]).toBe(1);
    await count(wrapper, 0).trigger("click");
    await nextTick();
    expect(client.view.value.ballots.votes[s1]).toBe(0);
    expect(wrapper.text()).toContain("[Space] steps 0 → 1 → 2");
  });

  it("offers 2 votes to the Ug hat's wearer (#359)", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "addNpc",
      roleId: "godofug",
    });
    const [s1] = state.public.seats;
    state = must(state, as("st"), { type: "setUgHat", seat: s1 });
    // Voting Twice off again: the hat's vote is its own
    state = must(state, as("st"), {
      type: "setSetting",
      key: "twoVotesEnabled",
      value: false,
    });
    const { wrapper, client } = mountWithGame(Vote, {
      state: nominated(state),
      me: "p1",
    });
    client.act(as("st"), { type: "startVote", countdown: false });
    await nextTick();
    await count(wrapper, 2).trigger("click");
    await nextTick();
    expect(client.view.value.ballots.votes[s1]).toBe(2);
  });

  it("offers 2 votes to a dead Banshee killed by the Demon, without the ghost vote warning (#351)", async () => {
    const [s1] = seatedGame().public.seats;
    const state = must(seatedGame(), as("st"), {
      type: "setBansheeKilled",
      seat: s1,
      killed: true,
      announce: true,
    });
    const { wrapper, client } = mountWithGame(Vote, {
      state: nominated(state),
      me: "p1",
    });
    client.act(as("st"), { type: "startVote", countdown: false });
    await nextTick();
    expect(wrapper.find('[data-test="ghost-vote"]').exists()).toBe(false);
    await count(wrapper, 2).trigger("click");
    await nextTick();
    expect(client.view.value.ballots.votes[s1]).toBe(2);
  });

  it("offers no 0 | 1 | 2 choice to a seat with one vote", async () => {
    const { wrapper } = mountWithGame(Vote, { state: nominated(), me: "p1" });
    expect(wrapper.find('[data-test="vote-count"]').exists()).toBe(false);
    expect(button(wrapper, "Hand UP")).toBeTruthy();
  });

  it("votes with the arrow keys through vote(boolean)", async () => {
    const { wrapper, client, seats } = await playerVote();
    await wrapper.vm.vote(true);
    expect(client.view.value.ballots.votes[seats[0]]).toBe(1);
    await wrapper.vm.vote(false);
    expect(client.view.value.ballots.votes[seats[0]]).toBe(0);
  });

  it("can't vote once the clock has locked the player's seat", async () => {
    const { wrapper, client, seats } = await playerVote();
    // the vote starts at the nominee and runs round the table: three ticks
    // later p1's seat (the last one) is locked
    await vi.advanceTimersByTimeAsync(3000);
    expect(nomination(client).lockedUpTo).toBe(4);
    await nextTick();
    expect(wrapper.text()).not.toContain("Hand UP");
    expect(await wrapper.vm.vote(true)).toBe(false);
    expect(client.view.value.ballots.votes[seats[0]]).toBeUndefined();
  });

  it("hides the vote buttons from a ghost with no vote left", async () => {
    const state = nominated();
    const [s1] = state.public.seats;
    const ghost = must(
      must(state, as("st"), { type: "setDead", seat: s1, isDead: true }),
      as("st"),
      { type: "setGhostVoteUsed", seat: s1, used: true },
    );
    const { wrapper } = mountWithGame(Vote, { state: ghost, me: "p1" });
    expect(wrapper.text()).not.toContain("Hand UP");
  });

  it("warns a ghost that voting uses their ghost vote, and spends it when recorded (#361)", async () => {
    const state = nominated();
    const [s1] = state.public.seats;
    const dead = must(state, as("st"), {
      type: "setDead",
      seat: s1,
      isDead: true,
    });
    const { wrapper, client } = mountWithGame(Vote, { state: dead, me: "p1" });
    expect(wrapper.find("[data-test=ghost-vote]").text()).toBe(
      "This uses your ghost vote",
    );
    await click(wrapper, "Hand UP");
    client.act(as("st"), { type: "endNomination", record: true });
    await nextTick();
    expect(client.view.value.public.seatsById[s1].ghostVoteUsed).toBe(true);
  });

  it("doesn't warn the living, or a ghost voting on an exile", () => {
    const alive = mountWithGame(Vote, { state: nominated(), me: "p1" });
    expect(alive.wrapper.text()).toContain("Hand UP");
    expect(alive.wrapper.find("[data-test=ghost-vote]").exists()).toBe(false);
    let state = seatedGame();
    const [s1, s2] = state.public.seats;
    state = must(state, as("st"), { type: "setDead", seat: s1, isDead: true });
    state = must(state, as("st"), {
      type: "assignRole",
      seat: s2,
      roleId: "bureaucrat",
    });
    const exile = mountWithGame(Vote, { state: nominated(state), me: "p1" });
    expect(exile.wrapper.text()).toContain("Hand UP");
    expect(exile.wrapper.find("[data-test=ghost-vote]").exists()).toBe(false);
  });

  it("asks a spectator-like viewer without a seat to claim one", () => {
    const { wrapper } = mountWithGame(Vote, { state: nominated(), me: "spec" });
    expect(wrapper.text()).toContain("Please claim a seat to vote.");
    expect(wrapper.text()).not.toContain("Countdown");
  });

  it("asks a player whose seat is disconnected to reclaim it", () => {
    const state = nominated();
    const gone = must(
      state,
      { kind: "system" },
      {
        type: "setConnected",
        member: "p1",
        connected: false,
      },
    );
    const { wrapper } = mountWithGame(Vote, { state: gone, me: "p1" });
    expect(wrapper.text()).toContain("Please reclaim your seat to vote.");
  });

  it("shows only the player's own ballot in a secret vote", async () => {
    const base = must(nominated(), as("st"), {
      type: "setSetting",
      key: "secretVote",
      value: true,
    });
    const [s1, s2] = base.public.seats;
    const { wrapper, client } = mountWithGame(Vote, { state: base, me: "p1" });
    client.act(as("st"), { type: "startVote", countdown: false });
    client.act(as("st"), { type: "vote", seat: s2, value: 1 });
    await nextTick();
    // another seat's ballot isn't visible, and the count is hidden mid-vote
    expect(client.view.value.ballots.votes[s2]).toBeUndefined();
    expect(wrapper.text()).toContain("The vote is secret");

    await click(wrapper, "Hand UP");
    expect(client.view.value.ballots.votes).toEqual({ [s1]: 1 });
  });

  it("shows players no count of a secret vote, even before it starts (#356)", () => {
    const base = must(nominated(), as("st"), {
      type: "setSetting",
      key: "secretVote",
      value: true,
    });
    const { wrapper } = mountWithGame(Vote, { state: base, me: "p1" });
    expect(wrapper.text()).not.toContain("in favor");
    expect(wrapper.text()).toContain("The vote is secret");
    // the storyteller sees it
    expect(mountWithGame(Vote, { state: base }).wrapper.text()).toContain(
      "in favor",
    );
  });
});

describe("Vote: the block (#297)", () => {
  const st = (state, command) => must(state, as("st"), command);

  /** A recorded nomination of `nominee` by Alice, with `yes` voting 1. */
  const recorded = (state, nominee, yes) => {
    state = st(state, { type: "nominate", nominator: "s1", nominee });
    for (const seat of yes) state = st(state, { type: "vote", seat, value: 1 });
    return st(state, { type: "endNomination", record: true });
  };

  /** Runs the open nomination's clock past every seat. */
  const finish = (state) => {
    state = st(state, { type: "startVote", countdown: false });
    for (let i = 0; i < 5; i++) {
      state = must(state, { kind: "system" }, { type: "tickVote" });
    }
    return state;
  };

  const text = (wrapper, test) => {
    const el = wrapper.find(`[data-test="${test}"]`);
    return el.exists() ? el.text().replace(/\s+/g, " ") : null;
  };
  const lines = (wrapper) => ({
    needs: text(wrapper, "vote-block-needs"),
    status: text(wrapper, "vote-block-status"),
    outcome: text(wrapper, "vote-block-outcome"),
  });

  for (const me of ["st", "p1", "spec"]) {
    it(`needs the majority of the living with nobody on the block (${me})`, () => {
      const { wrapper } = mountWithGame(Vote, { state: nominated(), me });
      // 4 alive: 2
      expect(lines(wrapper)).toEqual({
        needs: "2 votes to execute",
        status: "Nobody on the block",
        outcome: null,
      });
    });

    it(`names who is on the block, and what ties and beats them (${me})`, () => {
      let state = recorded(seatedGame(), "s2", ["s1", "s2", "s3"]);
      state = st(state, { type: "nominate", nominator: "s1", nominee: "s3" });
      const { wrapper } = mountWithGame(Vote, { state, me });
      expect(lines(wrapper)).toEqual({
        needs: "3 votes to tie, 4 to execute",
        status: "On the block: Bob (3)",
        outcome: null,
      });
      // the gold numbers
      expect(wrapper.findAll(".headline em.gold").map((e) => e.text())).toEqual(
        ["3", "4"],
      );
    });
  }

  it("shows a tie, with nobody on the block", () => {
    let state = recorded(seatedGame(), "s2", ["s1", "s2"]);
    state = recorded(state, "s3", ["s1", "s2"]);
    state = st(state, { type: "nominate", nominator: "s1", nominee: "s4" });
    const { wrapper } = mountWithGame(Vote, { state, me: "p1" });
    expect(lines(wrapper)).toMatchObject({
      needs: "2 votes to tie, 3 to execute",
      status: "Tied at 2: nobody on the block",
    });
  });

  it("shows the outcome once every seat is locked, to storytellers and players", () => {
    const base = recorded(seatedGame(), "s2", ["s1", "s2"]);
    const outcome = (yes, me = "st") => {
      let state = st(base, {
        type: "nominate",
        nominator: "s1",
        nominee: "s3",
      });
      for (const seat of yes) {
        state = st(state, { type: "vote", seat, value: 1 });
      }
      return lines(mountWithGame(Vote, { state: finish(state), me }).wrapper)
        .outcome;
    };
    expect(outcome(["s1"])).toBe("Result: Not enough: Bob stays on the block");
    expect(outcome(["s1", "s2"])).toBe(
      "Result: Tied at 2: nobody on the block",
    );
    expect(outcome(["s1", "s2", "s3"])).toBe(
      "Result: Cara goes on the block (3)",
    );
    expect(outcome(["s1", "s2", "s3"], "p1")).toBe(
      "Result: Cara goes on the block (3)",
    );
  });

  it("keeps a secret vote's total, and so the block, from players", () => {
    let state = st(seatedGame(), {
      type: "setSetting",
      key: "secretVote",
      value: true,
    });
    state = recorded(state, "s2", ["s1", "s2", "s3"]);
    state = st(state, { type: "nominate", nominator: "s1", nominee: "s3" });
    state = st(state, { type: "vote", seat: "s1", value: 1 });
    state = finish(state);
    const player = mountWithGame(Vote, { state, me: "p1" }).wrapper;
    expect(lines(player)).toEqual({
      needs: null,
      status: "Today's votes are secret",
      outcome: null,
    });
    // the storyteller sees it all
    const storyteller = mountWithGame(Vote, { state }).wrapper;
    expect(lines(storyteller)).toEqual({
      needs: "3 votes to tie, 4 to execute",
      status: "On the block: Bob (3)",
      outcome: "Result: Not enough: Bob stays on the block",
    });
  });

  it("shows players no thresholds or block at all while the Organ Grinder's rule is on (#356)", () => {
    // an open vote earlier today put Bob on the block
    let state = recorded(seatedGame(), "s2", ["s1", "s2", "s3"]);
    state = st(state, {
      type: "assignRole",
      seat: "s4",
      roleId: "organgrinder",
    });
    state = st(state, { type: "nominate", nominator: "s1", nominee: "s3" });
    for (const me of ["p1", "spec"]) {
      const { wrapper } = mountWithGame(Vote, { state, me });
      expect(lines(wrapper)).toEqual({
        needs: null,
        status: "Today's votes are secret",
        outcome: null,
      });
      expect(wrapper.text()).not.toContain("majority is");
      expect(wrapper.find('[data-test="vote-secret-note"]').exists()).toBe(
        false,
      );
    }
    // the storyteller sees it all, and that it's secret to players
    const storyteller = mountWithGame(Vote, { state }).wrapper;
    expect(lines(storyteller)).toMatchObject({
      needs: "3 votes to tie, 4 to execute",
      status: "On the block: Bob (3)",
    });
    expect(storyteller.text()).toContain("majority is 2");
    expect(storyteller.find('[data-test="vote-secret-note"]').exists()).toBe(
      true,
    );
    // switched off: back to the open panel
    const off = st(state, {
      type: "setCharacterRule",
      rule: "organGrinder",
      on: false,
    });
    expect(
      lines(mountWithGame(Vote, { state: off, me: "p1" }).wrapper).status,
    ).toBe("On the block: Bob (3)");
  });

  it("starts over on a new day", () => {
    let state = recorded(seatedGame(), "s2", ["s1", "s2", "s3"]);
    state = st(state, { type: "setPhase", time: "night" });
    state = st(state, { type: "setPhase", time: "day" });
    state = st(state, { type: "nominate", nominator: "s1", nominee: "s3" });
    const { wrapper } = mountWithGame(Vote, { state });
    expect(lines(wrapper).status).toBe("Nobody on the block");
  });
});

describe("Vote: the Voudon's rules (#350)", () => {
  const st = (state, command) => must(state, as("st"), command);

  /** seatedGame with the Voudon on p3's seat s3, and s2 dead. */
  const voudon = () => {
    const state = st(seatedGame(), {
      type: "assignRole",
      seat: "s3",
      roleId: "voudon",
    });
    return st(state, { type: "setDead", seat: "s2", isDead: true });
  };
  const nominate = (state, nominee) =>
    st(state, { type: "nominate", nominator: "s1", nominee });
  const text = (wrapper, test) => {
    const el = wrapper.find(`[data-test="${test}"]`);
    return el.exists() ? el.text().replace(/\s+/g, " ") : null;
  };

  it("tells everyone only the dead and the Voudon vote, with no majority", () => {
    const state = nominate(voudon(), "s4");
    for (const me of ["st", "p1", "spec"]) {
      const { wrapper } = mountWithGame(Vote, { state, me });
      expect(text(wrapper, "vote-rule-notice")).toBe(
        "Voudon: only the dead and the Voudon vote; no majority needed",
      );
      expect(wrapper.text()).toContain("(no majority needed)");
      expect(wrapper.text()).not.toContain("majority is");
      expect(text(wrapper, "vote-block-needs")).toBe("1 vote to execute");
    }
  });

  it("shows a living player who isn't the Voudon they can't vote", () => {
    const state = nominate(voudon(), "s4");
    const { wrapper } = mountWithGame(Vote, { state, me: "p1" });
    expect(wrapper.text()).not.toContain("Hand UP");
    expect(text(wrapper, "vote-barred")).toBe(
      "Only the dead and the Voudon vote.",
    );
  });

  it("lets the Voudon and the dead vote, without a ghost vote warning", () => {
    const state = nominate(voudon(), "s4");
    for (const me of ["p2", "p3"]) {
      const { wrapper } = mountWithGame(Vote, { state, me });
      expect(wrapper.text()).toContain("Hand UP");
      expect(wrapper.find("[data-test=ghost-vote]").exists()).toBe(false);
      expect(wrapper.find("[data-test=vote-barred]").exists()).toBe(false);
    }
  });

  it("leaves an exile as usual", () => {
    // the Voudon is a Traveller: nominating it is an exile
    const state = nominate(voudon(), "s3");
    const { wrapper } = mountWithGame(Vote, { state, me: "p1" });
    expect(wrapper.text()).toContain("Hand UP");
    expect(wrapper.find("[data-test=vote-rule-notice]").exists()).toBe(false);
    expect(wrapper.text()).toContain("majority is 2");
  });

  it("needs only to beat or tie today's leader", () => {
    let state = nominate(voudon(), "s4");
    state = st(state, { type: "vote", seat: "s2", value: 1 });
    state = st(state, { type: "endNomination", record: true });
    state = nominate(state, "s1");
    const { wrapper } = mountWithGame(Vote, { state });
    expect(text(wrapper, "vote-block-needs")).toBe(
      "1 vote to tie, 2 to execute",
    );
    expect(text(wrapper, "vote-block-status")).toBe("On the block: Dan (1)");
  });
});
