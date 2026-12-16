import { actorId, type Slice } from "../core.ts";
import { memberOf } from "../state.ts";
import type { Notebook } from "../types.ts";

/** A player's own grimoire. */
export type NotebookCommand = { type: "saveNotebook"; notebook: Notebook };

export const notebookSlice: Slice<NotebookCommand> = {
  saveNotebook: {
    allowed: (state, actor) => memberOf(state, actor)?.kind === "player",
    apply({ draft, actor, command: { notebook } }) {
      draft.notebooks[actorId(actor)] = notebook;
    },
  },
};
