/**
 * What the landing page (src/components/Landing.vue) does: join a live game
 * by id or link, or host a new one, and say plainly when the game can't be
 * joined. The offline grimoire isn't reachable from there.
 */
import { reactive } from "vue";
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

/** What to say when a join fails, by the error code the server gave. */
const JOIN_ERRORS: Record<string, string> = {
  no_session:
    "There is no live game with that id. Check it, or ask the storyteller for the link: the game may not have started, or it may have ended.",
  session_ended: "That game has ended.",
  signed_out: "You were signed out. Sign in again to join.",
  account_deleted: "Your account was deleted.",
  not_storyteller:
    "That game already has a storyteller. Join it as a player instead.",
  accounts_unavailable:
    "Live games are unavailable: this server has no accounts.",
  server_offline: "Live games are offline right now. Try again in a bit.",
};

const NOT_A_SESSION =
  "That isn't a session id or link: an id is 1 to 10 letters or digits.";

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
    landing.error = JOIN_ERRORS.no_session;
    return false;
  }
  if (mode === "local") {
    // a fatal error ended the game (App.vue also toasts the ones it knows)
    if (error) {
      landing.error = JOIN_ERRORS[error] ?? `Couldn't join (${error}).`;
    }
    return false;
  }
  return true;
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

/** Host a new game under `input` (an id the storyteller chose). */
export async function hostFromLanding(input: string): Promise<boolean> {
  landing.error = null;
  const id = parseSessionId(input);
  if (!id) {
    landing.error = NOT_A_SESSION;
    return false;
  }
  const session = useSession();
  landing.busy = true;
  try {
    await session.host(id);
    return await leaveIfUnjoinable(session);
  } catch (error) {
    landing.error = error instanceof Error ? error.message : String(error);
    return false;
  } finally {
    landing.busy = false;
  }
}
