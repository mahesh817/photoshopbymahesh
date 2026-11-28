/**
 * Undo/redo history using the command pattern. Each command transforms an
 * edit stack and knows how to undo itself (it captures the prior stack as its
 * memento, which keeps undo exact even for non-invertible operations like
 * presets or AI suggestions). The list is persisted per photo in IndexedDB.
 */
import { cloneStack, type EditStack } from "@shared/editSchema";

export interface Command {
  readonly label: string;
  /** true when the change came from an AI feature (shown with an "AI" tag) */
  readonly ai: boolean;
  execute(current: EditStack): EditStack;
  undo(): EditStack;
}

/** Replace the stack with a new value (covers slider edits, presets, AI accept, paste). */
export class SetStackCommand implements Command {
  private before: EditStack | null = null;
  constructor(
    readonly label: string,
    private readonly after: EditStack,
    readonly ai = false
  ) {}
  execute(current: EditStack): EditStack {
    this.before = cloneStack(current);
    return cloneStack(this.after);
  }
  undo(): EditStack {
    if (!this.before) throw new Error("undo before execute");
    return cloneStack(this.before);
  }
  get result(): EditStack {
    return this.after;
  }
}

export interface HistoryEntry {
  label: string;
  ai: boolean;
  at: number;
  /** stack AFTER this entry was applied */
  stack: EditStack;
}

export const MAX_HISTORY = 300;

export class History {
  entries: HistoryEntry[];
  index: number;

  constructor(initial: EditStack, entries?: HistoryEntry[], index?: number) {
    this.entries = entries && entries.length ? entries : [{ label: "Original", ai: false, at: Date.now(), stack: cloneStack(initial) }];
    this.index = index !== undefined ? Math.min(Math.max(0, index), this.entries.length - 1) : this.entries.length - 1;
  }

  get current(): EditStack {
    return this.entries[this.index].stack;
  }
  get canUndo(): boolean {
    return this.index > 0;
  }
  get canRedo(): boolean {
    return this.index < this.entries.length - 1;
  }

  /** Run a command, truncating any redo branch. Returns the new stack. */
  run(cmd: Command): EditStack {
    const next = cmd.execute(this.current);
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push({ label: cmd.label, ai: cmd.ai, at: Date.now(), stack: next });
    if (this.entries.length > MAX_HISTORY) {
      // keep the original as entry 0
      this.entries.splice(1, this.entries.length - MAX_HISTORY);
    }
    this.index = this.entries.length - 1;
    return next;
  }

  undo(): EditStack | null {
    if (!this.canUndo) return null;
    this.index--;
    return this.current;
  }

  redo(): EditStack | null {
    if (!this.canRedo) return null;
    this.index++;
    return this.current;
  }

  jumpTo(i: number): EditStack {
    this.index = Math.min(Math.max(0, i), this.entries.length - 1);
    return this.current;
  }
}
