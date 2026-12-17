// @vitest-environment node
// Process-level handlers for errors nothing else caught (#154).
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { installCrashHandlers } = require("../../server/crashHandlers.js");

function setup() {
  const proc = new EventEmitter();
  const logger = { error: vi.fn() };
  const exit = vi.fn();
  const remove = installCrashHandlers({ logger, proc, exit });
  return { proc, logger, exit, remove };
}

describe("installCrashHandlers", () => {
  it("logs an uncaught exception with its stack, then exits with 1", () => {
    const { proc, logger, exit } = setup();
    const error = new TypeError("boom");
    proc.emit("uncaughtException", error);
    expect(logger.error).toHaveBeenCalledWith("uncaught exception", {
      error: { name: "TypeError", message: "boom", stack: error.stack },
    });
    expect(exit).toHaveBeenCalledWith(1);
    // logged before the exit
    expect(logger.error.mock.invocationCallOrder[0]).toBeLessThan(
      exit.mock.invocationCallOrder[0],
    );
  });

  it("exits even if logging throws", () => {
    const { proc, logger, exit } = setup();
    logger.error.mockImplementation(() => {
      throw new Error("stdout closed");
    });
    expect(() => proc.emit("uncaughtException", new Error("x"))).toThrow(
      "stdout closed",
    );
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("logs an unhandled rejection and keeps running", () => {
    const { proc, logger, exit } = setup();
    proc.emit("unhandledRejection", "not an error");
    expect(logger.error).toHaveBeenCalledWith("unhandled rejection", {
      error: { message: "not an error" },
    });
    expect(exit).not.toHaveBeenCalled();
  });

  it("can be removed", () => {
    const { proc, remove } = setup();
    remove();
    expect(proc.listenerCount("uncaughtException")).toBe(0);
    expect(proc.listenerCount("unhandledRejection")).toBe(0);
  });
});
