import { RefusedError, type MachineClient } from "@crowbar/client-runtime";
import { canOperate } from "./choiceStore";
import { CHOOSE_ACCESS, choiceRequest, inUseAlready, threadUse, type Choice } from "./modelChoice";

/** How long the thread may take to show a change the host agreed to, before this asks again. */
const SHOWN_WITHIN = 5000;

export type ThreadChange =
  | {
      readonly status: "changing";
      /** `agreed` is the host's answer. While `checking` nobody knows whether the change was made. */
      readonly step: "asked" | "agreed" | "checking";
      readonly choice: Choice;
    }
  /** Only when `certain` is the thread sure to be what it shows. */
  | { readonly status: "failed"; readonly choice: Choice; readonly certain: boolean }
  | { readonly status: "sending" };

/**
 * What is on its way to each thread, so no screen sends a message under access that is still changing
 * or changes access under a message. Only a refusal, an event or a fresh copy of the thread ends a
 * change, never time or an old copy. A failed one stays until the next action or until it shows.
 */
export function createThreadChanges(
  machine: Pick<
    MachineClient,
    "request" | "reopen" | "getState" | "subscribe" | "threadTurns" | "history"
  >,
) {
  const changes = new Map<string, ThreadChange>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The connection each read was asked on. */
  const reading = new Map<string, number>();
  const listeners = new Set<() => void>();
  let underWay: ReadonlySet<string> = new Set();

  function set(id: string, change: ThreadChange | null) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (change) changes.set(id, change);
    else changes.delete(id);
    underWay = new Set(
      Array.from(changes).flatMap(([key, { status }]) => (status === "failed" ? [] : [key])),
    );
    for (const listener of listeners) listener();
  }

  const find = (id: string) => machine.getState().snapshot.threads.find((t) => t.id === id);

  function shows(id: string, choice: Choice) {
    const thread = find(id);
    return thread !== undefined && inUseAlready(threadUse(thread), choice);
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
      else if (change.status === "changing" && change.step === "asked") continue;
      else if (change.status === "failed" || change.step === "agreed") {
        if (inUseAlready(threadUse(thread), change.choice)) set(id, null);
      } else if (sync === "live") {
        const { choice } = change;
        const now = threadUse(thread);
        if (inUseAlready(now, choice)) set(id, null);
        else if (choice.type === "switch" && now.switches === null) readSwitches(id, change);
        else set(id, { status: "failed", choice, certain: false });
      }
    }
  }

  /** A host that has just restarted doesn't know a thread's switches until its turns are read. */
  function readSwitches(id: string, change: Extract<ThreadChange, { status: "changing" }>) {
    const { liveGeneration } = machine.getState();
    if (reading.get(id) === liveGeneration) return;
    reading.set(id, liveGeneration);
    function done() {
      // A later connection has asked since.
      if (reading.get(id) !== liveGeneration) return;
      reading.delete(id);
      const now = machine.getState();
      // Whatever this read said, it no longer answers for the change that is being checked.
      if (changes.get(id) !== change || now.liveGeneration !== liveGeneration) return settle();
      // The next live connection asks again.
      if (now.sync !== "live") return;
      set(id, { status: "failed", choice: change.choice, certain: false });
    }
    void machine.history(id).then(done, done);
  }
  machine.subscribe(settle);

  /**
   * Copies that are on their way may be older than the change, and several can be. Only a new
   * connection leaves them all behind, and `settle` waits until that one is live.
   */
  function check(id: string, choice: Choice) {
    machine.reopen();
    set(id, { status: "changing", step: "checking", choice });
    settle();
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: (id: string) => changes.get(id),
    /** Threads that a message or a change is on its way to. */
    underWay: () => underWay,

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
      const last = changes.get(id);
      const certain = last?.status !== "failed" || last.certain;
      if (certain && inUseAlready(threadUse(thread), choice)) {
        if (last) set(id, null);
        return;
      }
      // To undo a change that may have been made, what the thread shows already proves nothing.
      const undoes = inUseAlready(threadUse(thread), choice);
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
      if (answer === "refused") return set(id, { status: "failed", choice, certain });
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
