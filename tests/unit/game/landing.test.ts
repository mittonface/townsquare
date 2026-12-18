import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { OFFLINE_TEXT } from "@/account/api.ts";
import {
  hostFromLanding,
  joinFromLanding,
  landing,
  leaveIfUnjoinable,
  resumeFromLink,
  sessionErrorText,
  showsLanding,
  watchSessionNotices,
} from "@/game/landing.ts";
import type { Session, SessionState } from "@/game/session.ts";

const app = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/game/session.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/game/session.ts")>()),
  useSession: () => app.session,
}));

const state = (over: Partial<SessionState> = {}): SessionState => ({
  mode: "local",
  sessionId: null,
  role: null,
  connected: false,
  reconnecting: false,
  ping: null,
  clockOffset: 0,
  error: null,
  voice: false,
  viewingAs: null,
  ...over,
});

/** A session whose join/host leave `next` behind. */
function fakeSession(next: SessionState) {
  const current = ref(state());
  const session = {
    state: current,
    join: vi.fn(async () => {
      current.value = next;
    }),
    host: vi.fn(async () => {
      current.value = next;
    }),
    leave: vi.fn(async () => {
      current.value = state();
    }),
  };
  return session as unknown as Session & typeof session;
}

const remote = (over: Partial<SessionState> = {}) =>
  state({ mode: "remote", sessionId: "abc", ...over });

beforeEach(() => {
  landing.busy = false;
  landing.error = null;
});

describe("showsLanding", () => {
  it("shows with no live game, and while joining one", () => {
    const session = fakeSession(remote());
    expect(showsLanding(session)).toBe(true);
    session.state.value = remote({ connected: true });
    expect(showsLanding(session)).toBe(false);
    landing.busy = true;
    expect(showsLanding(session)).toBe(true);
  });
});

describe("leaveIfUnjoinable", () => {
  it("leaves a game nobody is hosting, saying so", async () => {
    const session = fakeSession(remote());
    session.state.value = remote({ reconnecting: true, error: "no_session" });
    expect(await leaveIfUnjoinable(session)).toBe(false);
    expect(session.leave).toHaveBeenCalled();
    expect(landing.error).toContain("no live game");
  });

  it("explains any other fatal error generically", async () => {
    const session = fakeSession(remote());
    session.state.value = state({ error: "something_new" });
    expect(await leaveIfUnjoinable(session)).toBe(false);
    expect(landing.error).toContain("something_new");
  });

  it("stays in a connected game", async () => {
    const session = fakeSession(remote());
    session.state.value = remote({ connected: true });
    expect(await leaveIfUnjoinable(session)).toBe(true);
    expect(landing.error).toBeNull();
  });
});

describe("joining and hosting from the landing page", () => {
  const withSession = async (session: unknown) => {
    app.session = session;
  };

  it("joins by a bare id, an #id or a pasted link", async () => {
    const session = fakeSession(remote({ connected: true }));
    await withSession(session);
    for (const input of [
      "ABC123",
      "#abc123",
      " https://x.test/play/#abc123 ",
    ]) {
      await joinFromLanding(input);
      expect(session.join).toHaveBeenLastCalledWith("abc123");
    }
    expect(landing.error).toBeNull();
    expect(landing.busy).toBe(false);
  });

  it("refuses something that isn't an id, without asking the server", async () => {
    const session = fakeSession(remote({ connected: true }));
    await withSession(session);
    await joinFromLanding("not a session!");
    expect(session.join).not.toHaveBeenCalled();
    expect(landing.error).toContain("isn't a session id");
  });

  it("explains a game that isn't there", async () => {
    const session = fakeSession(
      remote({ reconnecting: true, error: "no_session" }),
    );
    await withSession(session);
    await joinFromLanding("nobody");
    expect(landing.error).toContain("no live game");
    expect(session.leave).toHaveBeenCalled();
  });

  it("hosts, and reports whether it worked", async () => {
    const ok = fakeSession(remote({ connected: true, role: "storyteller" }));
    await withSession(ok);
    expect(await hostFromLanding("mygame")).toBe(true);
    expect(ok.host).toHaveBeenCalledWith("mygame");

    const bad = fakeSession(state({ error: "not_storyteller" }));
    await withSession(bad);
    expect(await hostFromLanding("mygame")).toBe(false);
    expect(landing.error).toContain("already has a storyteller");
  });
});

// #167: one problem, one message. The landing page explains failures to
// join; a toast is only for a game that was open and ended.
describe("one message per problem (#167)", () => {
  const flush = () => nextTick();

  function notices(session: Session, offline = ref(false)) {
    const toast = vi.fn();
    const stop = watchSessionNotices({
      toast,
      offline: () => offline.value,
      session,
    });
    return { toast, offline, stop };
  }

  it("words each error in one place, for joining and for leaving", () => {
    expect(sessionErrorText("server_offline")).toBe(OFFLINE_TEXT);
    expect(sessionErrorText("server_offline", "left")).toBe(OFFLINE_TEXT);
    expect(sessionErrorText("session_ended")).toBe(
      "That game has ended. Its storyteller can host a new game under the same id.",
    );
    expect(sessionErrorText("session_ended", "left")).toContain(
      "nobody was connected",
    );
    expect(sessionErrorText("something_new")).toContain("something_new");
    expect(sessionErrorText("session_full")).toContain("spectators");
  });

  it("toasts once when an open game ends, and not while on the landing page", async () => {
    const session = fakeSession(remote());
    session.state.value = remote({ connected: true });
    const { toast, stop } = notices(session);
    // reconnecting after a restart isn't the end of the game
    session.state.value = remote({ reconnecting: true, error: "no_session" });
    await flush();
    expect(toast).not.toHaveBeenCalled();
    session.state.value = state({ error: "session_ended" });
    await flush();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(
      sessionErrorText("session_ended", "left"),
      { type: "error" },
    );
    // already on the landing page: a sign-out there toasts nothing
    session.state.value = state({ error: "signed_out" });
    await flush();
    expect(toast).toHaveBeenCalledTimes(1);
    stop();
  });

  it("toasts nothing when joining fails: the landing page says it", async () => {
    const session = fakeSession(state({ error: "not_storyteller" }));
    const { toast, stop } = notices(session);
    app.session = session;
    expect(await hostFromLanding("mygame")).toBe(false);
    await flush();
    expect(toast).not.toHaveBeenCalled();
    expect(landing.error).toContain("already has a storyteller");
    stop();
  });

  it("says the server is offline in a toast only during a game", async () => {
    const session = fakeSession(remote());
    const { toast, offline, stop } = notices(session);
    offline.value = true;
    await flush();
    expect(toast).not.toHaveBeenCalled();
    offline.value = false;
    session.state.value = remote({ connected: true });
    await flush();
    offline.value = true;
    await flush();
    expect(toast).toHaveBeenCalledWith(OFFLINE_TEXT, { type: "info" });
    stop();
  });

  it("keeps the landing page up while a share link is joined, and says a failure once", async () => {
    const session = fakeSession(remote());
    const shown: boolean[] = [];
    const { toast, stop } = notices(session);
    session.pendingFromUrl = () => ({ sessionId: "abc", role: "player" });
    // the server answers the link with a fatal error
    const resume = async () => {
      session.state.value = remote();
      shown.push(showsLanding(session));
      await flush();
      session.state.value = state({ error: "session_ended" });
      shown.push(showsLanding(session));
    };
    expect(await resumeFromLink(resume, session)).toBe(false);
    await flush();
    expect(shown).toEqual([true, true]);
    expect(landing.busy).toBe(false);
    expect(landing.error).toBe(
      "That game has ended. Its storyteller can host a new game under the same id.",
    );
    expect(toast).not.toHaveBeenCalled();
    stop();
  });

  it("does nothing without a share link", async () => {
    const session = fakeSession(remote());
    session.pendingFromUrl = () => null;
    const resume = vi.fn(async () => {});
    expect(await resumeFromLink(resume, session)).toBe(false);
    expect(resume).not.toHaveBeenCalled();
  });
});
