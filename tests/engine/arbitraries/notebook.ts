import type { NotebookCommand } from "../../../engine/slices/notebook.ts";
import type { Weighted } from "./shared.ts";

// Every player saves a NOTE-<id> notebook before each run (see leaks.test.ts).
export const arbitraries: Weighted<NotebookCommand>[] = [];
