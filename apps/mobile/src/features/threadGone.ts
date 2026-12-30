import type { MachineClient } from "@crowbar/client-runtime";
import type { Snapshot } from "@crowbar/contracts";

/** Something can keep a new thread from opening at once, and meanwhile it can be listed and deleted. */
export function unlessGone(
  machine: Pick<MachineClient, "getState" | "subscribe">,
  id: string,
  open: () => void,
) {
  const lists = () => machine.getState().snapshot.threads.some((thread) => thread.id === id);
  let listed = lists();
  const stop = machine.subscribe(() => {
    listed ||= lists();
    if (listed) stop();
  });
  return () => {
    stop();
    if (!listed || lists()) open();
  };
}

/**
 * Leaves an open thread once it is deleted, here or on another device. `leave` gets the last list that
 * had it, to find its neighbors in. A thread that was never listed has just been made and is on its way,
 * unless a connection made since then doesn't have it either.
 */
export function followGone(
  machine: Pick<MachineClient, "getState" | "subscribe">,
  id: string,
  leave: (last: Snapshot) => void,
) {
  let last: Snapshot | undefined;
  let left = false;
  const opened = machine.getState().liveGeneration;
  function check() {
    const { snapshot, sync, liveGeneration } = machine.getState();
    if (snapshot.threads.some((thread) => thread.id === id)) {
      last = snapshot;
      left = false;
      return;
    }
    if (left || sync !== "live" || (!last && liveGeneration === opened)) return;
    left = true;
    leave(last ?? snapshot);
  }
  check();
  return machine.subscribe(check);
}
