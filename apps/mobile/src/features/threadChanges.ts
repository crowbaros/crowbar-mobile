import { RefusedError, type MachineClient } from "@crowbar/client-runtime";
import { canOperate } from "./choiceStore";
import { CHOOSE_ACCESS, choiceRequest, inUseAlready, type Choice } from "./modelChoice";

/** How long the thread may take to show a change the host agreed to, before this asks for a fresh one. */
const SHOWN_WITHIN = 5000;

export type ThreadChange =
  | {
      readonly status: "changing";
      /** `agreed` is the host's answer. While `checking` nobody knows whether the change was made. */
      readonly step: "asked" | "agreed" | "checking";
      readonly choice: Choice;
      /** The copy that is on its way was asked for earlier, so it may be older than the change. */
      readonly outdated?: true;
    }
  | { readonly status: "failed"; readonly choice: Choice }
  | { readonly status: "sending" };

/**
 * What is on its way to each thread, so no screen sends a message under access that is still changing
 * or changes access under a message. Only a refusal, an event or a fresh copy of the thread ends a
 * change, never time or an old copy. A failed one stays until the next action or until it shows.
 */
export function createThreadChanges(
  machine: Pick<MachineClient, "request" | "refresh" | "getState" | "subscribe" | "threadTurns">,
) {
  const changes = new Map<string, ThreadChange>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();

  function set(id: string, change: ThreadChange | null) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (change) changes.set(id, change);
    else changes.delete(id);
    for (const listener of listeners) listener();
  }

  const find = (id: string) => machine.getState().snapshot.threads.find((t) => t.id === id);

  function shows(id: string, choice: Choice) {
    const thread = find(id);
    return thread !== undefined && inUseAlready(thread, choice);
  }

  function runningTurn(id: string) {
    const { ids, byId } = machine.threadTurns(id);
    const latest = byId.get(ids.at(-1) ?? "");
    return latest?.state === "running" ? latest.turn : undefined;
  }

  function settle() {
    if (!changes.size) return;
    const { sync, transport } = machine.getState();
    for (const [id, change] of changes) {
      const thread = find(id);
      if (transport === "revoked" || !thread || thread.archived) set(id, null);
      else if (change.status === "sending") continue;
      else if (change.status === "changing" && (change.step === "asked" || change.outdated))
        continue;
      else if (change.status === "failed" || change.step === "agreed") {
        if (inUseAlready(thread, change.choice)) set(id, null);
      } else if (sync === "live") {
        const { choice } = change;
        set(id, inUseAlready(thread, choice) ? null : { status: "failed", choice });
      }
    }
  }
  machine.subscribe(settle);

  /** Once it has asked, the machine is not live until its copy is fresh, so `settle` waits for that. */
  function check(id: string, choice: Choice) {
    const outdated: ThreadChange = { status: "changing", step: "checking", choice, outdated: true };
    set(id, outdated);
    const ask = () => {
      if (changes.get(id) !== outdated) return;
      void machine.refresh();
      set(id, { status: "changing", step: "checking", choice });
      settle();
    };
    const { sync, transport } = machine.getState();
    // Without a connection, any copy will be asked for on the next one, and so after this.
    if (sync === "live" || transport !== "online") ask();
    else void machine.refresh().then(ask);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: (id: string) => changes.get(id),

    /** What the thread would take at this moment, whatever was on screen when a touch began. */
    moment(id: string) {
      const change = changes.get(id);
      return {
        live: canOperate(machine.getState()),
        stopTurn: runningTurn(id),
        busy: change?.status === "sending",
        changing: change?.status === "changing",
        blocked: find(id)?.mode === CHOOSE_ACCESS,
      };
    },

    /** Asks for one change at a time, and for none the thread would refuse. */
    async choose(id: string, choice: Choice) {
      const thread = find(id);
      const { live, stopTurn, busy, changing } = this.moment(id);
      if (!live || busy || changing || stopTurn !== undefined) return;
      if (!thread || thread.archived || thread.working) return;
      // After a change that failed, nobody knows that the thread still is what it shows.
      if (!changes.has(id) && inUseAlready(thread, choice)) return;
      // To undo a change that failed, what the thread shows already proves nothing.
      const undoes = inUseAlready(thread, choice);
      const asked: ThreadChange = { status: "changing", step: "asked", choice };
      set(id, asked);
      const answer = await machine.request(choiceRequest(id, choice)).then(
        () => "agreed" as const,
        (error) => (error instanceof RefusedError ? ("refused" as const) : ("lost" as const)),
      );
      if (changes.get(id) !== asked) return;
      if (undoes) return check(id, choice);
      if (shows(id, choice)) return set(id, null);
      if (answer === "lost") return check(id, choice);
      if (answer === "refused") return set(id, { status: "failed", choice });
      set(id, { status: "changing", step: "agreed", choice });
      timers.set(
        id,
        setTimeout(() => check(id, choice), SHOWN_WITHIN),
      );
    },

    /** Holds changes off while a message is on its way. Sending answers for a change that failed. */
    async whileSending(id: string, send: () => Promise<void>) {
      const { live, busy, changing } = this.moment(id);
      if (!live || busy || changing) return;
      const sending: ThreadChange = { status: "sending" };
      set(id, sending);
      try {
        await send();
      } finally {
        if (changes.get(id) === sending) set(id, null);
      }
    },
  };
}
