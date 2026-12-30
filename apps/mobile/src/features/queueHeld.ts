import type { MachineClient } from "@crowbar/client-runtime";
import { waitingCount } from "./stateLabels";

/** Longer than Lever takes to start the next turn, so nothing flashes between two turns. */
const NEXT_TURN_MS = 3000;

type Machine = Pick<MachineClient, "getState" | "subscribe" | "threadTurns">;

/**
 * Whether messages of a thread wait although no turn runs. Lever sends the next one by itself after
 * most turns, and no field says when it won't, so apart from an interrupted turn only time can tell.
 * The capsule and the sheet share it, so the sheet opens with what the capsule already knew.
 */
export class QueueHeld {
  private held = false;
  private timer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  private stopWatching?: () => void;

  constructor(
    private readonly machine: Machine,
    private readonly thread: string,
  ) {}

  get = () => this.held;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    this.stopWatching ??= this.machine.subscribe(this.look);
    this.look();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size) return;
      this.stopWatching?.();
      this.stopWatching = undefined;
      this.show(false);
    };
  };

  private look = () => {
    const { sync, snapshot } = this.machine.getState();
    const { ids, byId } = this.machine.threadTurns(this.thread);
    const newest = byId.get(ids.at(-1) ?? "")?.state;
    const waits = sync === "live" && waitingCount(this.thread, snapshot.turns) > 0;
    if (!waits || newest === "running") this.show(false);
    else if (newest === "interrupted") this.show(true);
    else if (!this.held) this.timer ??= setTimeout(() => this.show(true), NEXT_TURN_MS);
  };

  private show(held: boolean) {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (held === this.held) return;
    this.held = held;
    for (const listener of this.listeners) listener();
  }
}
