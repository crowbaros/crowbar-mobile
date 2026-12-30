import { readSelection, type MachineClient } from "@crowbar/client-runtime";

/** What was typed stays. The harness and all it offers can differ, so those start over. */
export function startInProject(machine: MachineClient, project: string | null) {
  const { drafts, newThread } = machine.getState();
  // What a message was sent with, or perhaps was, stays with it.
  if (newThread === "sending" || machine.outbox.unconfirmed("new")) return;
  if (project === readSelection(drafts).project) return;
  machine.chooseNewThread({
    project,
    harness: null,
    model: null,
    effort: null,
    mode: null,
    switches: [],
  });
}
