import type { NotebookCommand } from "../../../engine/slices/notebook.ts";
import { players, type MatrixRows } from "./shared.ts";

export const rows: MatrixRows<NotebookCommand> = {
  saveNotebook: [
    {
      type: "saveNotebook",
      notebook: {
        roles: {},
        reminders: {},
        notes: "",
        alignments: { s2: 2 },
        bluffs: ["imp"],
      },
    },
    players,
  ],
};
