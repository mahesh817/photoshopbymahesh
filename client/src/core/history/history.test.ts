import { describe, expect, it } from "vitest";
import { defaultEditStack } from "@shared/editSchema";
import { History, MAX_HISTORY, SetStackCommand } from "./history";

function command(exposure: number, label = `Exposure ${exposure}`): SetStackCommand {
  const stack = defaultEditStack();
  stack.basic.exposure = exposure;
  return new SetStackCommand(label, stack);
}

describe("History", () => {
  it("runs, undoes, redoes, and jumps to entries", () => {
    const history = new History(defaultEditStack());
    history.run(command(1));
    history.run(command(2));
    expect(history.current.basic.exposure).toBe(2);
    expect(history.undo()?.basic.exposure).toBe(1);
    expect(history.redo()?.basic.exposure).toBe(2);
    expect(history.jumpTo(0).basic.exposure).toBe(0);
    expect(history.canRedo).toBe(true);
  });

  it("keeps the original and truncates old entries at MAX_HISTORY", () => {
    const history = new History(defaultEditStack());
    for (let i = 1; i <= MAX_HISTORY + 5; i++) history.run(command(i));
    expect(history.entries).toHaveLength(MAX_HISTORY);
    expect(history.entries[0]?.label).toBe("Original");
    expect(history.current.basic.exposure).toBe(5 + MAX_HISTORY);
  });

  it("discards the redo branch after a new command", () => {
    const history = new History(defaultEditStack());
    history.run(command(1));
    history.run(command(2));
    history.undo();
    expect(history.canRedo).toBe(true);
    history.run(command(3));
    expect(history.canRedo).toBe(false);
    expect(history.entries.map(entry => entry.stack.basic.exposure)).toEqual([0, 1, 3]);
  });
});
