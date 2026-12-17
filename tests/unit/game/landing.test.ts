import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import {
  hostFromLanding,
  joinFromLanding,
  landing,
  leaveIfUnjoinable,
  showsLanding,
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
  error: null,
  playerCount: 0,
  voice: false,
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
