import type { MachineClient, MachineState } from "@crowbar/client-runtime";
import type { Instance } from "@crowbar/contracts";

type Entry = {
  /** The connection and host the request was made on. Another one has to be asked again. */
  readonly version: string;
  readonly status: "loading" | "ready" | "failed";
  readonly instances: readonly Instance[];
  /** An answer is on its way, perhaps to replace one that can still be used. */
  readonly asking: boolean;
};

export const NONE: readonly Instance[] = [];
const KEPT = 8;

export function choiceKey(project: string | null, thread: string | null) {
  return JSON.stringify([project, thread]);
}

export function choiceVersion({ liveGeneration, cursor }: MachineState) {
  return `${liveGeneration}:${cursor?.epoch ?? ""}`;
}

/** Whether the host would take a change now. Read it as a person acts, not only as a screen draws. */
export function canOperate({ sync, transport, registration }: MachineState) {
  return sync === "live" && transport === "online" && registration.scopes.includes("lever:operate");
}

/** What each project and thread can choose from, asked once however many screens show it. */
export function createChoiceStore(
  machine: Pick<MachineClient, "request" | "getState" | "subscribe">,
) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let names = NONE;

  function publish() {
    for (const listener of listeners) listener();
  }

  function set(key: string, entry: Entry) {
    entries.delete(key);
    entries.set(key, entry);
    for (const old of entries.keys()) {
      if (entries.size <= KEPT) break;
      entries.delete(old);
    }
    publish();
  }

  machine.subscribe(() => {
    if (machine.getState().transport !== "revoked" || (!entries.size && !names.length)) return;
    entries.clear();
    names = NONE;
    publish();
  });

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: (key: string) => entries.get(key),
    /** The newest choices of any thread. Only for naming what is in use, never to choose from. */
    getNames: () => names,

    /** What may be chosen from and sent with at this moment. */
    ready(project: string | null, thread: string | null) {
      const state = machine.getState();
      const entry = entries.get(choiceKey(project, thread));
      return canOperate(state) &&
        entry?.status === "ready" &&
        entry.version === choiceVersion(state)
        ? entry.instances
        : NONE;
    },

    /**
     * `again` also replaces an answer that arrived, because Lever leaves out a harness that was slow
     * and the desktop's models change. That answer stays usable until the new one is here.
     */
    load(project: string | null, thread: string | null, again = false) {
      const state = machine.getState();
      if (!canOperate(state)) return;
      const key = choiceKey(project, thread);
      const version = choiceVersion(state);
      const known = entries.get(key);
      const current = known?.version === version ? known : undefined;
      if (current?.asking || (current?.status === "ready" && !again)) return;
      const usable = current?.status === "ready";
      const asked: Entry = {
        version,
        status: usable ? "ready" : "loading",
        instances: known?.instances ?? NONE,
        asking: true,
      };
      set(key, asked);
      void machine
        .request({ type: "choices", project, thread })
        .then((reply) => {
          if (reply.type !== "choices") throw new Error();
          if (entries.get(key) !== asked) return;
          // Every harness was slow or is gone, so what it offered before is no longer offered.
          if (!reply.instances.length) {
            return set(key, { ...asked, status: "failed", asking: false });
          }
          names = reply.instances;
          set(key, { version, status: "ready", instances: names, asking: false });
        })
        .catch(() => {
          if (entries.get(key) !== asked) return;
          set(key, { ...asked, status: usable ? "ready" : "failed", asking: false });
        });
    },
  };
}
