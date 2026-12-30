import type { Thread, Turn } from "@crowbar/contracts";

/** The message the harness offers next, while it still fits and nothing else asks for the person. */
export function offeredSuggestion({
  thread,
  latest,
  ready,
  drafted,
}: {
  readonly thread: Thread;
  readonly latest: Pick<Turn, "turn" | "state"> | undefined;
  /** A message could go out now. */
  readonly ready: boolean;
  /** Text, a file or a quote waits in the composer, or a message is on its way. */
  readonly drafted: boolean;
}): string | undefined {
  const suggestion = thread.details?.suggestion;
  if (!suggestion?.text.trim() || !ready || drafted) return undefined;
  if (latest?.turn !== suggestion.turn || latest.state !== "done") return undefined;
  if (thread.working || thread.archived) return undefined;
  if (thread.pending.length || thread.desktop_waiting.length) return undefined;
  return suggestion.text;
}
