import type { Queued, Turn, Work } from "@crowbar/contracts";

export type WaitingMessage = { readonly turn: string; readonly item: Queued };
export type RunningCommand = {
  readonly turn: string;
  readonly work: Work;
  /** The title of the subagent that runs it. */
  readonly subagent?: string;
};

/** Commands that run on beside the turn, which can be over by now. */
export function backgroundCommands({ turn, rows }: Pick<Turn, "turn" | "rows">): RunningCommand[] {
  return rows.flatMap((row): RunningCommand[] => {
    if (row.type === "work") return row.work.background ? [{ turn, work: row.work }] : [];
    if (row.type !== "subagent") return [];
    return row.items.flatMap((item) =>
      item.type === "work" && item.work.background
        ? [{ turn, work: item.work, subagent: row.title }]
        : [],
    );
  });
}

export function backgroundCount(
  thread: string,
  turns: readonly Pick<Turn, "thread" | "turn" | "rows">[],
) {
  return turns
    .filter((turn) => turn.thread === thread)
    .reduce((count, turn) => count + backgroundCommands(turn).length, 0);
}

/** `uncertain` and `dropped` ones stay with their turn, because nothing more happens to them. */
const ahead: ReadonlySet<Queued["state"]> = new Set(["queued", "steering", "confirming", "going"]);

/** Gives the same lists again until one changes, because every streamed token replaces the turns. */
export function activityReader(thread: string) {
  let last: {
    readonly messages: readonly WaitingMessage[];
    readonly commands: readonly RunningCommand[];
  } = { messages: [], commands: [] };
  return (turns: readonly Turn[]) => {
    const own = turns.filter((turn) => turn.thread === thread);
    const messages = own.flatMap(({ turn, queued }) =>
      queued.filter(({ state }) => ahead.has(state)).map((item) => ({ turn, item })),
    );
    const commands = own.flatMap(backgroundCommands);
    const same =
      messages.length === last.messages.length &&
      commands.length === last.commands.length &&
      messages.every(({ item }, i) => item === last.messages[i]!.item) &&
      commands.every(({ work }, i) => work === last.commands[i]!.work);
    if (!same) last = { messages, commands };
    return last;
  };
}
