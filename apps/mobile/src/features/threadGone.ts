import type { MachineClient } from "@crowbar/client-runtime";
import type { Snapshot } from "@crowbar/contracts";

/**
 * Leaves an open thread once it is deleted, here or on another device. `leave` gets the last list that
 * had it, to find its neighbors in. A thread that was never listed has just been made and is on its way.
 */
export function followGone(
  machine: Pick<MachineClient, "getState" | "subscribe">,
  id: string,
  leave: (last: Snapshot) => void,
) {
  let last: Snapshot | undefined;
  function check() {
    const { snapshot, sync } = machine.getState();
    if (snapshot.threads.some((thread) => thread.id === id)) {
      last = snapshot;
      return;
    }
    if (!last || sync !== "live") return;
    const before = last;
    last = undefined;
    leave(before);
  }
  check();
  return machine.subscribe(check);
}
