import type { NewThreadSelection } from "@crowbar/client-runtime";
import type { Instance, Snapshot, Switches, Target } from "@crowbar/contracts";
import { newThreadMode } from "./content";

/** Those that take new threads. The host also lists archived ones. */
export function openProjects(projects: Snapshot["projects"]) {
  return projects.filter(({ details }) => !details?.archived);
}

export function newThreadChoices(
  projects: Snapshot["projects"],
  instances: readonly Instance[],
  saved: NewThreadSelection,
) {
  const project = openProjects(projects).find((p) => p.id === saved.project);
  const projectGone = saved.project !== null && !project;
  const instance =
    saved.harness === null ? instances[0] : instances.find((i) => i.id === saved.harness);
  const harnessGone = instances.length > 0 && !instance;
  const choices = firstMessageChoices(instance, saved.model, saved.mode);
  const level = choices.model?.efforts.find((e) => e.id === saved.effort)?.id ?? null;
  const offered = choices.model?.switches ?? [];
  const switches = offered.map(({ id }) => id).filter((id) => saved.switches.includes(id));
  const hint = projectGone
    ? "Your saved project is no longer available. Choose a project before sending."
    : harnessGone
      ? "Your saved harness is no longer available. Choose a harness before sending."
      : choices.hint;
  return { ...choices, project, projectGone, instance, harnessGone, level, switches, hint };
}

export function turnedOn(ids: readonly string[]): Switches {
  return Object.fromEntries(ids.map((id) => [id, true]));
}

/** Where a first message would go, or null while something still has to be chosen. */
export function newThreadTarget({
  project,
  projectGone,
  instance,
  model,
  activeMode,
  level,
  switches,
}: Pick<
  ReturnType<typeof newThreadChoices>,
  "project" | "projectGone" | "instance" | "model" | "activeMode" | "level" | "switches"
>): Extract<Target, { type: "new" }> | null {
  if (projectGone || !instance || !model || !activeMode) return null;
  return {
    type: "new",
    project: project ? project.id : null,
    instance: instance.id,
    model: model.id,
    effort: level,
    mode: activeMode,
    // Only a host that reads the field takes it, even when nothing in it is on.
    ...(switches.length > 0 && { switches: turnedOn(switches) }),
  };
}

/** Effort and switches belong to a model and access to a harness, so neither follows to another one. */
export function pickModel(
  harness: string,
  model: string,
  shown: { readonly instance: string | null; readonly model: string | null },
): Partial<NewThreadSelection> {
  const settings = { effort: null, switches: [] };
  if (harness !== shown.instance) return { harness, model, ...settings, mode: null };
  return model === shown.model ? { harness, model } : { harness, model, ...settings };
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
