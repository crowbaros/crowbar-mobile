import { readSelection, type MachineClient } from "@crowbar/client-runtime";

/** What was typed stays. The harness and all it offers can differ, so those start over. */
export function startInProject(machine: MachineClient, project: string | null) {
  if (project === readSelection(machine.getState().drafts).project) return;
  machine.chooseNewThread({
    project,
    harness: null,
    model: null,
    effort: null,
    mode: null,
    switches: [],
  });
}

/** From outside the screen, where nobody sees that a message was sent from it, or perhaps was. */
export function startFromList(machine: MachineClient, project: string) {
  const { newThread } = machine.getState();
  if (newThread !== "sending" && !machine.outbox.unconfirmed("new"))
    startInProject(machine, project);
}
