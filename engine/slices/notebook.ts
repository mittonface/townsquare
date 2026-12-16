import {
  actorId,
  alignment,
  command,
  MAX_REMINDERS,
  MAX_SEATS,
  validId,
  type Slice,
} from "../core.ts";
import { memberOf } from "../state.ts";
import type { Notebook } from "../types.ts";
import {
  array,
  object,
  optional,
  record,
  refine,
  string,
  union,
} from "../validate.ts";
import { reminder } from "./grimoire.ts";

/** A notebook's size limit: ciphertext length, or plain notebook as JSON. */
export const MAX_NOTEBOOK = 64 * 1024;
export const MAX_NOTES = 10_000;
/** A notebook's "other characters" slots, like the grimoire's bluffs. */
export const MAX_NOTEBOOK_BLUFFS = 3;

const notebook = union(
  object({ encrypted: string({ max: MAX_NOTEBOOK }) }),
  refine(
    object({
      roles: record(validId, validId, { maxKeys: MAX_SEATS }),
      reminders: record(validId, array(reminder, { max: MAX_REMINDERS }), {
        maxKeys: MAX_SEATS,
      }),
      notes: string({ max: MAX_NOTES }),
      alignments: optional(record(validId, alignment, { maxKeys: MAX_SEATS })),
      bluffs: optional(array(validId, { max: MAX_NOTEBOOK_BLUFFS })),
    }),
    (plain) =>
      JSON.stringify(plain).length > MAX_NOTEBOOK
        ? `must be at most ${MAX_NOTEBOOK} characters as JSON`
        : undefined,
  ),
);

/** A player's own grimoire. */
export type NotebookCommand = { type: "saveNotebook"; notebook: Notebook };

export const notebookSlice: Slice<NotebookCommand> = {
  saveNotebook: {
    validate: command("saveNotebook", { notebook }),
    allowed: (state, actor) => memberOf(state, actor)?.kind === "player",
    apply({ draft, actor, command: { notebook } }) {
      draft.notebooks[actorId(actor)] = notebook;
    },
  },
};
