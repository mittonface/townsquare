// The server's background jobs (#156): the heartbeat, the auth-session
// check, the hourly sweep, the session sweep and the voice sweep, each run
// every so often by one scheduler instead of hand-guarded intervals.
//
// A job never overlaps itself: the next run is scheduled when one finishes
// (and a run asked for meanwhile is the running one). A failure is logged
// and the job keeps its schedule. Timers are unref'd, so they never keep the
// process alive. close() stops every job; idle() resolves once the runs in
// progress have finished (shutdown waits for it before closing the
// database).

/**
 * @param {object} options
 * @param {{error: Function}} options.logger
 * @param {() => number} [options.now] the clock for durations
 * @param {{setTimeout: Function, clearTimeout: Function}} [options.timers]
 * @param {(name: string, ms: number, ok: boolean) => void} [options.observe]
 *   told how long each run took and whether it succeeded (metrics)
 */
function createScheduler({
  logger,
  now = Date.now,
  timers = { setTimeout, clearTimeout },
  observe = () => {},
}) {
  /** name -> { name, ms, fn, timer, running } */
  const jobs = new Map();
  let closed = false;

  function arm(job, delay) {
    if (closed) return;
    job.timer = timers.setTimeout(() => {
      job.timer = null;
      run(job).then(() => arm(job, job.ms));
    }, delay);
    job.timer?.unref?.();
  }

  /** One run of `job`, or the one in progress. Never rejects. */
  function run(job) {
    if (job.running) return job.running;
    const started = now();
    job.running = (async () => {
      let ok = true;
      try {
        await job.fn();
      } catch (error) {
        ok = false;
        logger.error("background job failed", { job: job.name, error });
      }
      try {
        observe(job.name, now() - started, ok);
      } catch {
        // metrics never stop a job
      }
    })().finally(() => {
      job.running = null;
    });
    return job.running;
  }

  return {
    /**
     * Run `fn` every `ms`, first after `initialDelay` (default `ms`). `fn`
     * may be async; its next run waits for it.
     */
    every(name, ms, fn, { initialDelay = ms } = {}) {
      if (jobs.has(name)) throw new Error(`job "${name}" already scheduled`);
      const job = { name, ms, fn, timer: null, running: null };
      jobs.set(name, job);
      arm(job, initialDelay);
    },

    /** Run job `name` now (or join its run in progress). */
    run(name) {
      const job = jobs.get(name);
      if (!job) throw new Error(`no job "${name}"`);
      return run(job);
    },

    /** Stop every job. Runs in progress finish (see idle). */
    close() {
      closed = true;
      for (const job of jobs.values()) {
        if (job.timer !== null) timers.clearTimeout(job.timer);
        job.timer = null;
      }
    },

    /** Resolves once no job is running. */
    async idle() {
      await Promise.all(
        [...jobs.values()].map((job) => job.running).filter(Boolean),
      );
    },
  };
}

module.exports = { createScheduler };
