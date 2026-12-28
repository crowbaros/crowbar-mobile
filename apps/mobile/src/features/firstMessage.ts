import type { Instance } from "@crowbar/contracts";
import { newThreadMode } from "./content";

export function firstMessageChoices(
  instance: Instance | undefined,
  modelId: string | null,
  mode: string | null,
) {
  const models = instance?.models.filter((m) => m.id.trim()) ?? [];
  const modes = instance?.modes.filter((m) => m.id.trim()) ?? [];
  const model =
    modelId === null ? models[0] : models.find((m) => m.id === modelId);
  const activeMode = newThreadMode(modes, mode);
  let hint = "";
  if (instance) {
    if (!models.length || !modes.length)
      hint =
        "This harness has no available Model or mode. Choose another harness.";
    else if (!model) hint = "Choose a Model before sending.";
    else if (!activeMode)
      hint = "Choose a mode to set the Agent’s access before sending.";
  }
  return { models, modes, model, activeMode, hint };
}
