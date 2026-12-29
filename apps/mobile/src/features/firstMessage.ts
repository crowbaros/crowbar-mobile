import type { NewThreadSelection } from "@crowbar/client-runtime";
import type { Instance, Snapshot, Target } from "@crowbar/contracts";
import { newThreadMode } from "./content";

export function newThreadChoices(
  projects: Snapshot["projects"],
  instances: readonly Instance[],
  saved: NewThreadSelection,
) {
  const project = projects.find((p) => p.id === saved.project);
  const projectGone = saved.project !== null && !project;
  const instance =
    saved.harness === null ? instances[0] : instances.find((i) => i.id === saved.harness);
  const harnessGone = instances.length > 0 && !instance;
  const choices = firstMessageChoices(instance, saved.model, saved.mode);
  const level = choices.model?.efforts.find((e) => e.id === saved.effort)?.id ?? null;
  const hint = projectGone
    ? "Your saved project is no longer available. Choose a project before sending."
    : harnessGone
      ? "Your saved harness is no longer available. Choose a harness before sending."
      : choices.hint;
  return { ...choices, project, projectGone, instance, harnessGone, level, hint };
}

/** Where a first message would go, or null while something still has to be chosen. */
export function newThreadTarget({
  project,
  projectGone,
  instance,
  model,
  activeMode,
  level,
}: Pick<
  ReturnType<typeof newThreadChoices>,
  "project" | "projectGone" | "instance" | "model" | "activeMode" | "level"
>): Extract<Target, { type: "new" }> | null {
  if (projectGone || !instance || !model || !activeMode) return null;
  return {
    type: "new",
    project: project ? project.id : null,
    instance: instance.id,
    model: model.id,
    effort: level,
    mode: activeMode,
  };
}

/** Effort belongs to a model and access to a harness, so neither follows to another one. */
export function pickModel(
  harness: string,
  model: string,
  shown: { readonly instance: string | null; readonly model: string | null },
): Partial<NewThreadSelection> {
  if (harness !== shown.instance) return { harness, model, effort: null, mode: null };
  return model === shown.model ? { harness, model } : { harness, model, effort: null };
}

export function firstMessageChoices(
  instance: Instance | undefined,
  modelId: string | null,
  mode: string | null,
) {
  const models = instance?.models.filter((m) => m.id.trim()) ?? [];
  const modes = instance?.modes.filter((m) => m.id.trim()) ?? [];
  const model = modelId === null ? models[0] : models.find((m) => m.id === modelId);
  const activeMode = newThreadMode(modes, mode);
  let hint = "";
  if (instance) {
    if (!models.length || !modes.length)
      hint = "This harness has no available Model or mode. Choose another harness.";
    else if (!model) hint = "Choose a Model before sending.";
    else if (!activeMode) hint = "Choose a mode to set the Agent’s access before sending.";
  }
  return { models, modes, model, activeMode, hint };
}
