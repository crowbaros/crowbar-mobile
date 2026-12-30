import type { MachineClient } from "@crowbar/client-runtime";
import { threadQueueHold, type QueueHold } from "./failure";
import { waitingCount } from "./stateLabels";

/** Longer than Lever takes to start the next turn, so nothing flashes between two turns. */
const NEXT_TURN_MS = 3000;

type Machine = Pick<MachineClient, "getState" | "subscribe" | "threadTurns">;

/**
 * What messages of a thread wait for although no turn runs. Unless the last turn shows that Lever
 * holds them, only time can tell, as it sends the next one by itself after most turns. The capsule
 * and the sheet share it, so the sheet opens with what the capsule already knew.
 */
export class QueueHeld {
  private held?: QueueHold;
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
      this.show(undefined);
    };
  };

  private look = () => {
    const { sync, snapshot } = this.machine.getState();
    const waits = sync === "live" && waitingCount(this.thread, snapshot.turns) > 0;
    const hold = waits ? threadQueueHold(this.machine, this.thread) : undefined;
    if (!hold || hold === "retry" || hold === "send" || hold === this.held) return this.show(hold);
    this.timer ??= setTimeout(
      () => this.show(threadQueueHold(this.machine, this.thread)),
      NEXT_TURN_MS,
    );
  };

  private show(held: QueueHold | undefined) {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (held === this.held) return;
    this.held = held;
    for (const listener of this.listeners) listener();
  }
}
