import { RefusedError, type MachineClient } from "@crowbar/client-runtime";
import type { Thread } from "@crowbar/contracts";

const UNCONFIRMED = "Could not confirm this. Check the thread before you try again.";
const SAME_TITLE = "The title is the same. The Model may have failed or chosen the same words.";

type Problem = { readonly text: string; readonly tone: "error" | "info" };

/** Finishing and titling, and what went wrong with the last thing asked of each thread. */
export function createThreadTasks(
  machine: Pick<MachineClient, "request" | "getState" | "subscribe">,
) {
  let problems: ReadonlyMap<string, Problem> = new Map();
  /** Threads whose new title is awaited. `begun` once the thread has shown that it is written. */
  const titles = new Map<string, { readonly was: string; begun: boolean }>();
  const listeners = new Set<() => void>();
  const find = (id: string) => machine.getState().snapshot.threads.find((t) => t.id === id);

  function say(id: string, text: string | null, tone: Problem["tone"] = "error") {
    if (text === null && !problems.has(id)) return;
    const next = new Map(problems);
    if (text === null) next.delete(id);
    else next.set(id, { text, tone });
    problems = next;
    for (const listener of listeners) listener();
  }
  const reason = (error: unknown) => (error instanceof RefusedError ? error.message : UNCONFIRMED);

  machine.subscribe(() => {
    for (const [id, title] of titles) {
      const thread = find(id);
      if (thread?.title !== title.was) titles.delete(id);
      else if (thread.details?.titling) title.begun = true;
      else if (title.begun) {
        titles.delete(id);
        say(id, SAME_TITLE, "info");
      }
    }
  });

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    problems: () => problems,
    say,

    /** `thread` as the person saw it, because Lever takes this only for the turns they knew of. */
    async finish({ id, history, details }: Thread) {
      if (!history || !details) return false;
      const finished = !details.finished;
      try {
        await machine.request({ type: "finish", thread: id, turns: history.turns, finished });
      } catch (error) {
        if (find(id)?.details?.finished !== finished) {
          say(id, reason(error));
          return false;
        }
      }
      return true;
    },

    async retitle({ id, title }: Pick<Thread, "id" | "title">) {
      const asked = { was: title, begun: false };
      titles.set(id, asked);
      try {
        await machine.request({ type: "regenerate_title", thread: id });
      } catch (error) {
        // Once it is written, the thread itself tells how that ends.
        if (titles.get(id) !== asked || asked.begun) return;
        titles.delete(id);
        say(id, reason(error));
      }
    },
  };
}
