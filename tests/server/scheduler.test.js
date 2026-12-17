// @vitest-environment node
// The server's background jobs (#156): server/scheduler.js.
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer } from "./helpers.js";

const require = createRequire(import.meta.url);
const { createScheduler } = require("../../server/scheduler.js");
const { createMemoryStore } = require("../../server/sessions.js");

/** A promise with its resolve exposed. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

describe("createScheduler", () => {
  let logger;
  let observed;
  let scheduler;
  beforeEach(() => {
    vi.useFakeTimers();
    logger = { error: vi.fn() };
    observed = [];
    let t = 0;
    scheduler = createScheduler({
      logger,
      now: () => (t += 5),
      observe: (name, ms, ok) => observed.push({ name, ms, ok }),
    });
  });
  afterEach(() => {
    scheduler.close();
    vi.useRealTimers();
  });

  it("runs a job after its initial delay, then every interval", async () => {
    const fn = vi.fn();
    scheduler.every("job", 1000, fn, { initialDelay: 10 });
    await vi.advanceTimersByTimeAsync(9);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it("waits the interval first without an initial delay", async () => {
    const fn = vi.fn();
    scheduler.every("job", 1000, fn);
    await vi.advanceTimersByTimeAsync(999);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("never overlaps a run that is still going", async () => {
    const slow = deferred();
    const fn = vi.fn(() => slow.promise);
    scheduler.every("job", 100, fn, { initialDelay: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(1);
    // a run asked for meanwhile is the running one
    const again = scheduler.run("job");
    expect(fn).toHaveBeenCalledTimes(1);
    slow.resolve();
    await again;
    await vi.advanceTimersByTimeAsync(100);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("logs a failing job and keeps running it", async () => {
    let calls = 0;
    scheduler.every(
      "flaky",
      100,
      async () => {
        calls += 1;
        if (calls === 1) throw new Error("db down");
        if (calls === 2) throw new TypeError("sync too");
      },
      { initialDelay: 0 },
    );
    await vi.advanceTimersByTimeAsync(250);
    expect(calls).toBe(3);
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith("background job failed", {
      job: "flaky",
      error: expect.any(Error),
    });
    expect(observed.map((o) => o.ok)).toEqual([false, false, true]);
    expect(observed[0]).toMatchObject({ name: "flaky", ms: 5 });
  });

  it("unrefs its timers, so they never keep the process alive", () => {
    const unref = vi.fn();
    const timers = {
      setTimeout: vi.fn(() => ({ unref })),
      clearTimeout: vi.fn(),
    };
    const own = createScheduler({ logger, timers });
    own.every("job", 100, () => {});
    expect(unref).toHaveBeenCalled();
    own.close();
    expect(timers.clearTimeout).toHaveBeenCalled();
  });

  it("close() stops every job; idle() waits for runs in progress", async () => {
    const slow = deferred();
    const fn = vi.fn(() => slow.promise);
    scheduler.every("job", 100, fn, { initialDelay: 0 });
    await vi.advanceTimersByTimeAsync(0);
    scheduler.close();
    let idle = false;
    const waiting = scheduler.idle().then(() => (idle = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(idle).toBe(false);
    slow.resolve();
    await waiting;
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("refuses the same job name twice", () => {
    scheduler.every("job", 100, () => {});
    expect(() => scheduler.every("job", 100, () => {})).toThrow(/job/);
  });
});

describe("the hourly sweep", () => {
  it("runs shortly after the server starts, not only an hour later", async () => {
    const store = createMemoryStore();
    const forgetEnded = vi.spyOn(store, "forgetEnded");
    const server = await startServer({ store, sweepInitialDelay: 20 });
    try {
      await vi.waitFor(() => expect(forgetEnded).toHaveBeenCalledTimes(1), {
        timeout: 2000,
      });
    } finally {
      await server.stop();
    }
  });
});
