// The pick vote (#355, #358) over /v2: its 10 to 1 countdown runs on the
// server (tickPick as `system`), and everyone sees the picks live.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seatedGame, startV2Server } from "./helpers";

let srv;
let timers;
beforeEach(async () => {
  timers = manualTimers();
  srv = await startV2Server({ timers });
});
afterEach(() => srv.stop());

describe("the server-side pick countdown", () => {
  it("counts down to 0 and locks the picks with nobody sending ticks", async () => {
    const { st, a, b, spec, seats } = await seatedGame(srv, "picks");
    await st.must({ type: "startPick", kind: "boomdandy" });
    await a.must({ type: "pick", seat: seats[0], target: seats[1] });
    const picked = await b.must({
      type: "pick",
      seat: seats[1],
      target: seats[1],
    });
    // public and live: the spectator sees both picks
    const seen = await spec.viewAt(picked.version);
    expect(seen.public.pick.picks).toEqual({
      [seats[0]]: seats[1],
      [seats[1]]: seats[1],
    });

    for (let n = 9; n >= 0; n--) {
      expect(timers.waiting(1000)).toBe(1);
      timers.fire(1000);
      await spec.viewWhere((v) => v.public.pick?.remaining === n);
    }
    expect(timers.waiting(1000)).toBe(0);
    const locked = await a.command({
      type: "pick",
      seat: seats[0],
      target: seats[0],
    });
    expect(locked.ok).toBe(false);
  });

  it("closing it stops the clock", async () => {
    const { st, seats } = await seatedGame(srv, "picks");
    await st.must({
      type: "startPick",
      kind: "fiddler",
      contenders: [seats[0], seats[1]],
    });
    expect(timers.waiting(1000)).toBe(1);
    const closed = await st.must({ type: "endPick" });
    expect(closed.public.pick).toBeNull();
    expect(timers.waiting(1000)).toBe(0);
  });
});

/** A timers stand-in whose callbacks the test fires by hand. */
function manualTimers() {
  const pending = new Map();
  let next = 1;
  return {
    setTimeout(fn, ms) {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    waiting(ms) {
      return [...pending.values()].filter((t) => t.ms === ms).length;
    },
    fire(ms) {
      for (const [id, t] of [...pending]) {
        if (t.ms !== ms) continue;
        pending.delete(id);
        t.fn();
      }
    },
  };
}
