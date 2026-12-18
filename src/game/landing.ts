/**
 * What the landing page (src/components/Landing.vue) does: join a live game
 * by id or link, or host a new one, and say plainly when the game can't be
 * joined. The offline grimoire isn't reachable from there.
 */
import { reactive, watch } from "vue";
import { OFFLINE_TEXT } from "../account/api.ts";
import { parseSessionId, useSession, type Session } from "./session.ts";

/** What the landing page shows: a join or host in progress, and what went wrong. */
export const landing = reactive<{ busy: boolean; error: string | null }>({
  busy: false,
  error: null,
});

/**
 * Whether the app shows the landing page: whenever no live game is open (the
 * offline grimoire has no way in), and while one is being joined or hosted.
 */
export const showsLanding = (session: Session = useSession()): boolean =>
  session.state.value.mode === "local" || landing.busy;

/**
 * What to say about a live game's error code (the session state's
 * `error`): `join` when joining or hosting failed (shown on the landing
 * page), `left` when a game that was open ended (a toast). The one place
 * these are worded (#167).
 */
const SESSION_ERRORS: Record<string, { join: string; left?: string }> = {
  no_session: {
    join: "There is no live game with that id. Check it, or ask the storyteller for the link: the game may not have started, or it may have ended.",
  },
  session_ended: {
    join: "That game has ended. Its storyteller can host a new game under the same id.",
    left: "This session has ended: nobody was connected to it for a while. Host it again to play again.",
  },
  signed_out: {
    join: "You were signed out. Sign in again to join.",
    left: "You were signed out, so you left the live game.",
  },
  account_deleted: {
    join: "Your account was deleted.",
    left: "Your account was deleted, so you left the live game.",
  },
  not_storyteller: {
    join: "That game already has a storyteller. Join it as a player instead.",
  },
  invalid_session: {
    join: "That isn't a session id or link: an id is 1 to 10 letters or digits.",
  },
  accounts_unavailable: {
    join: "Live games are unavailable: this server has no accounts.",
  },
  server_offline: { join: OFFLINE_TEXT },
  session_full: {
    join: "That game has as many spectators as it can take. Try again later, or ask the storyteller to seat you as a player.",
  },
  sandbox_not_allowed: {
    join: "This account can't host sandbox games.",
  },
};

/**
 * The words for a live game's error code: why joining failed (`join`), or
 * why an open game ended (`left`, falling back to the join wording).
 */
export function sessionErrorText(
  code: string,
  when: "join" | "left" = "join",
): string {
  const text = SESSION_ERRORS[code];
  if (!text) {
    return when === "join"
      ? `Couldn't join (${code}).`
      : `You left the live game (${code}).`;
  }
  return (when === "left" && text.left) || text.join;
}

const NOT_A_SESSION = sessionErrorText("invalid_session");

/**
 * After joining (or resuming a link): a game that doesn't exist (anymore)
 * ends up back on the landing page with the reason, instead of waiting
 * for a storyteller who isn't coming. Returns whether we're in the game.
 */
export async function leaveIfUnjoinable(
  session: Session = useSession(),
): Promise<boolean> {
  const { mode, connected, error } = session.state.value;
  if (mode === "remote" && !connected && error === "no_session") {
    await session.leave();
    landing.error = sessionErrorText("no_session");
    return false;
  }
  if (mode === "local") {
    // a fatal error ended the game before it opened: said here only
    // (watchSessionNotices toasts only for a game that was open)
    if (error) landing.error = sessionErrorText(error);
    return false;
  }
  return true;
}

/**
 * Join the game in the page's share link (main.js): `resume` signs in if
 * needed and joins. The landing page stays up (busy) until the game is
 * joined or has failed, so an empty grimoire doesn't flash while the first
 * attempt fails, and a failure is said once, here.
 */
export async function resumeFromLink(
  resume: () => Promise<void>,
  session: Session = useSession(),
): Promise<boolean> {
  if (!session.pendingFromUrl()) return false;
  landing.error = null;
  landing.busy = true;
  try {
    await resume();
    return await leaveIfUnjoinable(session);
  } finally {
    landing.busy = false;
  }
}

/**
 * The app's notices about live games (App.vue), one per problem (#167):
 * a toast when a game that was open ends with an error, or when the server
 * goes offline during one. While the landing page shows, it says what went
 * wrong itself (`landing.error`, or the sign-in form's offline note), so
 * nothing is toasted then.
 */
export function watchSessionNotices({
  toast,
  offline,
  session = useSession(),
}: {
  toast: (message: string, options: { type: "info" | "error" }) => unknown;
  offline: () => boolean;
  session?: Session;
}): () => void {
  const stopError = watch(
    () => [session.state.value.error, showsLanding(session)] as const,
    ([error, onLanding], [oldError, wasOnLanding]) => {
      // only a game that was open and has now closed
      if (error && error !== oldError && !wasOnLanding && onLanding) {
        toast(sessionErrorText(error, "left"), { type: "error" });
      }
    },
  );
  const stopOffline = watch(offline, (now, was) => {
    if (now && !was && !showsLanding(session)) {
      toast(OFFLINE_TEXT, { type: "info" });
    }
  });
  return () => {
    stopError();
    stopOffline();
  };
}

/** Join the game in `input`: a session id, "#id" or a link someone pasted. */
export async function joinFromLanding(input: string): Promise<void> {
  landing.error = null;
  const id = parseSessionId(input);
  if (!id) {
    landing.error = NOT_A_SESSION;
    return;
  }
  const session = useSession();
  landing.busy = true;
  try {
    await session.join(id);
    await leaveIfUnjoinable(session);
  } catch (error) {
    landing.error = error instanceof Error ? error.message : String(error);
  } finally {
    landing.busy = false;
  }
}

/**
 * Host a new game under `input` (an id the storyteller chose); `sandbox`
 * (#248): as a sandbox game with bots, for an allow-listed account.
 */
export async function hostFromLanding(
  input: string,
  { sandbox = false }: { sandbox?: boolean } = {},
): Promise<boolean> {
  landing.error = null;
  const id = parseSessionId(input);
  if (!id) {
    landing.error = NOT_A_SESSION;
    return false;
  }
  const session = useSession();
  landing.busy = true;
  try {
    await (sandbox ? session.host(id, { sandbox }) : session.host(id));
    return await leaveIfUnjoinable(session);
  } catch (error) {
    landing.error = error instanceof Error ? error.message : String(error);
    return false;
  } finally {
    landing.busy = false;
  }
}
