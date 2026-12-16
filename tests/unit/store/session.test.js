import { describe, it, expect } from "vitest";
import { createTestStore } from "../../helpers/store";

const player = (name, extra = {}) => ({
  name,
  isDead: false,
  role: { team: "townsfolk" },
  ...extra,
});

const lockedPlayers = () => [
  player("A"),
  player("B"),
  player("C", { isDead: true }),
  player("D"),
];

describe("session mutations", () => {
  describe("setSessionId", () => {
    it.each([
      ["MySession", "mysession"],
      ["my session-1!", "mysession1"],
      ["abcdefghijklmnop", "abcdefghij"],
      ["", ""],
    ])("sanitises %j to %j", (input, expected) => {
      const store = createTestStore();
      store.commit("session/setSessionId", input);
      expect(store.state.session.sessionId).toBe(expected);
    });
  });

  describe("nomination", () => {
    it("sets nomination state", () => {
      const store = createTestStore();
      store.commit("session/nomination", {
        nomination: [0, 1],
        votes: [1],
        votingSpeed: 2000,
        lockedVote: 2,
        isVoteInProgress: true,
      });
      const s = store.state.session;
      expect(s.nomination).toEqual([0, 1]);
      expect(s.votes).toEqual([1]);
      expect(s.votingSpeed).toBe(2000);
      expect(s.lockedVote).toBe(2);
      expect(s.isVoteInProgress).toBe(true);
    });

    it("resets everything when committed without a payload, keeping the speed", () => {
      const store = createTestStore();
      store.commit("session/nomination", {
        nomination: [0, 1],
        votes: [1],
        votingSpeed: 2000,
        lockedVote: 2,
        isVoteInProgress: true,
      });
      store.commit("session/nomination");
      const s = store.state.session;
      expect(s.nomination).toBe(false);
      expect(s.votes).toEqual([]);
      expect(s.lockedVote).toBe(0);
      expect(s.isVoteInProgress).toBe(false);
      expect(s.votingSpeed).toBe(2000);
    });
  });

  describe.each(["vote", "voteSync"])("%s", (type) => {
    const nominate = (store) =>
      store.commit("session/nomination", { nomination: [0, 1], votes: [0, 0] });

    it("toggles the vote when no value is given", () => {
      const store = createTestStore();
      nominate(store);
      store.commit(`session/${type}`, [0]);
      expect(store.state.session.votes[0]).toBe(1);
      store.commit(`session/${type}`, [0]);
      expect(store.state.session.votes[0]).toBe(0);
    });

    it("sets an explicit value, including 2 for two-vote players", () => {
      const store = createTestStore();
      nominate(store);
      store.commit(`session/${type}`, [1, 2]);
      expect(store.state.session.votes[1]).toBe(2);
      store.commit(`session/${type}`, [1, 0]);
      expect(store.state.session.votes[1]).toBe(0);
    });

    it("is ignored when there is no nomination", () => {
      const store = createTestStore();
      store.commit(`session/${type}`, [0, 1]);
      expect(store.state.session.votes).toEqual([]);
    });
  });

  describe("lockVote", () => {
    it("increments when called without a value", () => {
      const store = createTestStore();
      store.commit("session/lockVote");
      store.commit("session/lockVote");
      expect(store.state.session.lockedVote).toBe(2);
    });

    it("sets an explicit value, including 0", () => {
      const store = createTestStore();
      store.commit("session/lockVote", 5);
      expect(store.state.session.lockedVote).toBe(5);
      store.commit("session/lockVote", 0);
      expect(store.state.session.lockedVote).toBe(0);
    });
  });

  describe("addHistory", () => {
    const finishedVote = (store, nomination, votes, players) => {
      store.commit("session/nomination", {
        nomination,
        votes,
        lockedVote: players.length + 1,
      });
      store.commit("session/addHistory", players);
    };

    it("records a completed execution vote", () => {
      const store = createTestStore();
      const players = lockedPlayers();
      finishedVote(store, [0, 1], [1, 0, 0, 1], players);
      const [entry] = store.state.session.voteHistory;
      expect(entry.nominator).toBe("A");
      expect(entry.nominee).toBe("B");
      expect(entry.type).toBe("Execution");
      expect(entry.votes).toEqual(["A", "D"]);
      expect(entry.timestamp).toBeInstanceOf(Date);
    });

    it("counts one name per vote for two-vote players", () => {
      const store = createTestStore();
      finishedVote(store, [0, 1], [2, 0, 0, 1], lockedPlayers());
      expect(store.state.session.voteHistory[0].votes).toEqual(["A", "A", "D"]);
    });

    it("computes the execution majority from living players only", () => {
      const store = createTestStore();
      finishedVote(store, [0, 1], [0, 0, 0, 0], lockedPlayers());
      // 3 alive -> ceil(3 / 2)
      expect(store.state.session.voteHistory[0].majority).toBe(2);
    });

    it("records a traveller nominee as an Exile with majority of all players", () => {
      const store = createTestStore();
      const players = lockedPlayers();
      players[1].role = { team: "traveller" };
      finishedVote(store, [0, 1], [0, 0, 0, 0], players);
      const entry = store.state.session.voteHistory[0];
      expect(entry.type).toBe("Exile");
      // 4 players incl. dead -> ceil(4 / 2)
      expect(entry.majority).toBe(2);
    });

    it("exile majority rounds up using the full player count", () => {
      const store = createTestStore();
      const players = [
        player("A"),
        player("T", { role: { team: "traveller" } }),
        player("C", { isDead: true }),
        player("D", { isDead: true }),
        player("E", { isDead: true }),
      ];
      finishedVote(store, [0, 1], [0, 0, 0, 0, 0], players);
      expect(store.state.session.voteHistory[0].majority).toBe(3);
    });

    it("ignores votes that have not been fully locked", () => {
      const store = createTestStore();
      store.commit("session/nomination", {
        nomination: [0, 1],
        votes: [1, 1, 1, 1],
        lockedVote: 4,
      });
      store.commit("session/addHistory", lockedPlayers());
      expect(store.state.session.voteHistory).toEqual([]);
    });

    it("ignores calls without a nomination", () => {
      const store = createTestStore();
      store.commit("session/addHistory", lockedPlayers());
      expect(store.state.session.voteHistory).toEqual([]);
    });

    it("does not record for spectators when vote history is not allowed", () => {
      const store = createTestStore();
      store.commit("session/setSpectator", true);
      store.commit("session/setVoteHistoryAllowed", false);
      finishedVote(store, [0, 1], [1, 0, 0, 0], lockedPlayers());
      expect(store.state.session.voteHistory).toEqual([]);
    });

    it("still records for spectators when vote history is allowed", () => {
      const store = createTestStore();
      store.commit("session/setSpectator", true);
      finishedVote(store, [0, 1], [1, 0, 0, 0], lockedPlayers());
      expect(store.state.session.voteHistory).toHaveLength(1);
    });

    it("still records for the host when history is disallowed", () => {
      const store = createTestStore();
      store.commit("session/setVoteHistoryAllowed", false);
      finishedVote(store, [0, 1], [1, 0, 0, 0], lockedPlayers());
      expect(store.state.session.voteHistory).toHaveLength(1);
    });
  });

  describe("clearVoteHistory", () => {
    it("empties the history", () => {
      const store = createTestStore();
      store.state.session.voteHistory.push({ nominee: "x" });
      store.commit("session/clearVoteHistory");
      expect(store.state.session.voteHistory).toEqual([]);
    });
  });
});
