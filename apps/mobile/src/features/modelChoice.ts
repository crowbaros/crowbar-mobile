import type { NewThreadSelection } from "@crowbar/client-runtime";
import type { Instance, Request } from "@crowbar/contracts";
import { pickModel } from "./firstMessage";
import { idLabel } from "./stateLabels";

/** Lever gives a thread this when it moves to a harness that has no mode like the one it had. */
export const CHOOSE_ACCESS = "choose-access";

/**
 * Whether the Agent may write anywhere, by the desktop's own rule. A harness whose access Lever
 * describes by its parts, such as Codex, says `unrestricted`, and may add limits after a `+`.
 */
function writesAnywhere(mode: string) {
  return mode === "full-access" || mode.split("+")[0] === "unrestricted";
}

/** Whether the person should keep this mode in mind, or has yet to choose one. */
export function isWarnedMode(mode: string | null) {
  return mode === null || mode === CHOOSE_ACCESS || writesAnywhere(mode);
}

/** What a thread uses, or a new one would. */
export type InUse = {
  readonly instance: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly mode: string | null;
};

/** A harness comes only with one of its models, so nobody gets a model they did not see. */
export type Choice =
  | { readonly type: "model"; readonly instance: string; readonly model: string }
  | { readonly type: "effort"; readonly effort: string | null }
  | { readonly type: "mode"; readonly mode: string };

export function applyChoice(inUse: InUse, choice: Choice | null): InUse {
  switch (choice?.type) {
    case "model":
      return { ...inUse, instance: choice.instance, model: choice.model };
    case "effort":
      return { ...inUse, effort: choice.effort };
    case "mode":
      return { ...inUse, mode: choice.mode };
    default:
      return inUse;
  }
}

function changes(inUse: InUse, choice: Choice) {
  const next = applyChoice(inUse, choice);
  return (["instance", "model", "effort", "mode"] as const).some((key) => next[key] !== inUse[key]);
}

/** Nothing is sent for what the thread already uses. */
export function choiceRequest(thread: string, inUse: InUse, choice: Choice): Request | null {
  if (!changes(inUse, choice)) return null;
  switch (choice.type) {
    case "model":
      return { type: "set_model", thread, instance: choice.instance, model: choice.model };
    case "effort":
      return { type: "set_effort", thread, effort: choice.effort };
    case "mode":
      return { type: "set_mode", thread, mode: choice.mode };
  }
}

/** Keeps the harness and model that were on screen, so a later default cannot replace them. */
export function choiceSelection(inUse: InUse, choice: Choice): Partial<NewThreadSelection> {
  const { instance: harness, model } = inUse;
  switch (choice.type) {
    case "model":
      return pickModel(choice.instance, choice.model, inUse);
    case "effort":
      return { harness, model, effort: choice.effort };
    case "mode":
      return { harness, mode: choice.mode };
  }
}

/** Names for what is in use. An ID stands in for a name the host has not given yet. */
export function nameChoices(instances: readonly Instance[], inUse: InUse) {
  const instance = instances.find((i) => i.id === inUse.instance);
  const model = instance?.models.find((m) => m.id === inUse.model);
  const effort = model?.efforts.find((e) => e.id === inUse.effort);
  const mode = instance?.modes.find((m) => m.id === inUse.mode);
  return {
    harness: instance?.name || (inUse.instance ? idLabel(inUse.instance) : undefined),
    model: model?.name || inUse.model || undefined,
    effort: effort?.label ?? (inUse.effort ? idLabel(inUse.effort) : undefined),
    mode:
      mode?.label ??
      (inUse.mode === "unrestricted"
        ? "Full access"
        : inUse.mode
          ? idLabel(inUse.mode)
          : undefined),
  };
}

export function chipState(instances: readonly Instance[], inUse: InUse, missing?: string) {
  const { harness, model = "Choose model", effort, mode } = nameChoices(instances, inUse);
  const warning = missing ?? (inUse.mode && isWarnedMode(inUse.mode) ? mode : undefined);
  return {
    model,
    effort,
    warning,
    accessibilityLabel: [
      "Model and access",
      harness,
      model,
      effort,
      mode,
      missing === mode ? undefined : missing,
    ]
      .filter(Boolean)
      .join(", "),
  };
}

export function searchModels(models: Instance["models"], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return models.filter(({ id, name }) => {
    const text = `${name}\n${id}`.toLowerCase();
    return id.trim() && words.every((word) => text.includes(word));
  });
}
