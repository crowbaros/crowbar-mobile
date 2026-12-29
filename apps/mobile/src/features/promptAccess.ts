import type { Prompt } from "@crowbar/contracts";
import type { MachineState } from "@crowbar/client-runtime";

/** Nothing on this device may answer any more, so nothing for an answer may stay. */
export function accessEnded(transport: MachineState["transport"]) {
  return transport === "revoked" || transport === "unsupported";
}

export function promptAccess(
  type: Prompt["type"],
  scopes: readonly string[],
  transport: MachineState["transport"],
  available: boolean,
) {
  const scope = type === "secret" ? "lever:secrets" : "lever:operate";
  if (accessEnded(transport) || !scopes.includes(scope)) return "denied";
  return transport === "online" && available ? "enabled" : "paused";
}

export type PromptAccess = ReturnType<typeof promptAccess>;

/** Why a prompt can't be answered from here, or undefined when it can or is about to be. */
export function accessNote(type: Prompt["type"], access: PromptAccess, live: boolean) {
  if (access === "denied")
    return type === "secret"
      ? "This device isn’t allowed to send private values. Answer on your CrowbarOS machine."
      : "This device isn’t allowed to answer. Answer on your CrowbarOS machine.";
  return live ? undefined : "Reconnect to answer.";
}
