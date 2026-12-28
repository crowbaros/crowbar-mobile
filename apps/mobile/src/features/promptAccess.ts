import type { Prompt } from "@crowbar/contracts";
import type { MachineState } from "@crowbar/client-runtime";

export function promptAccess(
  type: Prompt["type"],
  scopes: readonly string[],
  transport: MachineState["transport"],
  available: boolean,
) {
  const scope = type === "secret" ? "lever:secrets" : "lever:operate";
  if (
    transport === "revoked" ||
    transport === "unsupported" ||
    !scopes.includes(scope)
  )
    return "denied";
  return transport === "online" && available ? "enabled" : "paused";
}
