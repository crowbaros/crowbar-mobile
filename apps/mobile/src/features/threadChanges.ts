import type { MachineClient } from "@crowbar/client-runtime";
import { canOperate } from "./choiceStore";
import { CHOOSE_ACCESS, choiceRequest, inUseAlready, type Choice } from "./modelChoice";

/** How long after the host agreed to a change its event may take to show it. */
const SHOWN_WITHIN = 5000;

export type ThreadChange =
  | {
      /** `agreed` is the host's answer. The change is over only once the thread shows it. */
      readonly status: "asked" | "agreed" | "failed";
      readonly choice: Choice;
    }
  | { readonly status: "sending" };

/**
 * The one record of what is on its way to each thread of a machine, so no screen can send a message
 * under access that is still changing, or change access under a message. It outlives the sheet a
 * change was made in, and a failed change stays until the person acts on the thread again or the
 * thread shows it after all.
 */
export function createThreadChanges(
  machine: Pick<MachineClient, "request" | "getState" | "subscribe" | "threadTurns">,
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

  machine.subscribe(() => {
    if (!changes.size) return;
    const revoked = machine.getState().transport === "revoked";
    for (const [id, change] of changes) {
      const thread = find(id);
      if (revoked || !thread || thread.archived) set(id, null);
      else if (change.status === "agreed" || change.status === "failed") {
        if (inUseAlready(thread, change.choice)) set(id, null);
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
    get: (id: string) => changes.get(id),

    /** What the thread would take at this moment, whatever was on screen when a touch began. */
    moment(id: string) {
      const change = changes.get(id);
      return {
        live: canOperate(machine.getState()),
        stopTurn: runningTurn(id),
        busy: change?.status === "sending",
        changing: change?.status === "asked" || change?.status === "agreed",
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
      const asked: ThreadChange = { status: "asked", choice };
      set(id, asked);
      const failed: ThreadChange = { status: "failed", choice };
      try {
        await machine.request(choiceRequest(id, choice));
      } catch {
        if (changes.get(id) === asked) set(id, shows(id, choice) ? null : failed);
        return;
      }
      if (changes.get(id) !== asked) return;
      if (shows(id, choice)) return set(id, null);
      const agreed: ThreadChange = { status: "agreed", choice };
      set(id, agreed);
      timers.set(
        id,
        setTimeout(() => set(id, failed), SHOWN_WITHIN),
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
