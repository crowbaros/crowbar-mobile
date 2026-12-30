import type { NewThreadSelection } from "@crowbar/client-runtime";
import type { Instance, Request, Switches, Thread } from "@crowbar/contracts";
import { newThreadChoices, pickModel, turnedOn } from "./firstMessage";
import { idLabel } from "./stateLabels";
import type { ThreadChange } from "./threadChanges";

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
  /** Null until the host has read them, which says nothing about whether one is on. */
  readonly switches: Readonly<Switches> | null;
};

export function threadUse({ instance, model, effort, mode, details }: Thread): InUse {
  return { instance, model, effort, mode, switches: details?.switches ?? null };
}

/** A harness comes only with one of its models, so nobody gets a model they did not see. */
export type Choice =
  | { readonly type: "model"; readonly instance: string; readonly model: string }
  | { readonly type: "effort"; readonly effort: string | null }
  | { readonly type: "mode"; readonly mode: string }
  | { readonly type: "switch"; readonly id: string; readonly on: boolean };

/** Only the host knows which effort and access a thread has after a move to another harness. */
export function applyChoice(inUse: InUse, choice: Choice | null): InUse {
  switch (choice?.type) {
    case "model": {
      const { instance, model } = choice;
      const switches = inUse.switches && {};
      if (instance !== inUse.instance)
        return { instance, model, effort: null, mode: null, switches };
      return model === inUse.model ? inUse : { ...inUse, model, switches };
    }
    case "effort":
      return { ...inUse, effort: choice.effort };
    case "mode":
      return { ...inUse, mode: choice.mode };
    case "switch":
      return inUse.switches
        ? { ...inUse, switches: { ...inUse.switches, [choice.id]: choice.on } }
        : inUse;
    default:
      return inUse;
  }
}

export function inUseAlready(inUse: InUse, choice: Choice) {
  switch (choice.type) {
    case "model":
      return inUse.instance === choice.instance && inUse.model === choice.model;
    case "effort":
      return inUse.effort === choice.effort;
    case "mode":
      return inUse.mode === choice.mode;
    case "switch":
      return inUse.switches !== null && (inUse.switches[choice.id] ?? false) === choice.on;
  }
}

function isOn({ switches }: InUse, id: string) {
  return switches?.[id] === true;
}

/** Whether a choice is still there to be made. A menu can stay open while the list behind it changes. */
export function offers(instances: readonly Instance[], inUse: InUse, choice: Choice) {
  const instance = instances.find(
    (i) => i.id === (choice.type === "model" ? choice.instance : inUse.instance),
  );
  switch (choice.type) {
    case "model":
      return Boolean(instance?.models.some((m) => m.id === choice.model));
    case "effort": {
      const model = instance?.models.find((m) => m.id === inUse.model);
      const { effort } = choice;
      return model !== undefined && (effort === null || model.efforts.some((e) => e.id === effort));
    }
    case "mode":
      return Boolean(instance?.modes.some((m) => m.id === choice.mode));
    case "switch": {
      const { id, on } = choice;
      const model = instance?.models.find((m) => m.id === inUse.model);
      // Lever always lets go of one that is on.
      return Boolean(model?.switches?.some((s) => s.id === id)) || (!on && isOn(inUse, id));
    }
  }
}

/** A saved harness or model that is gone keeps its place, so no other one takes it unasked. */
export function newThreadUse(
  projects: Parameters<typeof newThreadChoices>[0],
  instances: readonly Instance[],
  saved: NewThreadSelection,
): InUse {
  const choices = newThreadChoices(projects, instances, saved);
  const { instance, model, level, activeMode, switches } = choices;
  return {
    instance: instance?.id ?? saved.harness,
    model: model?.id ?? saved.model,
    effort: level,
    mode: activeMode ?? null,
    switches: turnedOn(switches),
  };
}

export function choiceRequest(thread: string, choice: Choice): Request {
  switch (choice.type) {
    case "model":
      return { type: "set_model", thread, instance: choice.instance, model: choice.model };
    case "effort":
      return { type: "set_effort", thread, effort: choice.effort };
    case "mode":
      return { type: "set_mode", thread, mode: choice.mode };
    case "switch":
      return { type: "set_switch", thread, switch: choice.id, on: choice.on };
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
      return { harness, model, mode: choice.mode };
    case "switch": {
      const others = Object.keys(inUse.switches ?? {}).filter(
        (id) => id !== choice.id && isOn(inUse, id),
      );
      return { harness, model, switches: choice.on ? [...others, choice.id] : others };
    }
  }
}

type ShownSwitch = {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly on: boolean | null;
};

/**
 * The switches of the model in use, and any other that is on. That one stays on until the person
 * turns it off, so it has to show. `changing` stays too, until it is known to be off.
 */
export function shownSwitches(
  instances: readonly Instance[],
  inUse: InUse,
  changing: Choice | null = null,
): ShownSwitch[] {
  const { switches } = inUse;
  const instance = instances.find((i) => i.id === inUse.instance);
  const listed = instance?.models.find((m) => m.id === inUse.model)?.switches ?? [];
  const unlisted = Object.keys(switches ?? {}).filter(
    (id) =>
      !listed.some((s) => s.id === id) &&
      (isOn(inUse, id) || (changing?.type === "switch" && changing.id === id)),
  );
  return [
    ...listed.map(({ id, label, description }) => ({
      id,
      name: label,
      description,
      on: switches && isOn(inUse, id),
    })),
    ...unlisted.map((id) => ({
      id,
      name: switchName(instance, id),
      description: "What it costs is not listed here. It stays on until you turn it off.",
      on: isOn(inUse, id),
    })),
  ];
}

function switchName(instance: Instance | undefined, id: string) {
  const offered = instance?.models.flatMap(({ switches }) => switches ?? []);
  return offered?.find((s) => s.id === id)?.label ?? idLabel(id);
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
    switches: shownSwitches(instances, inUse).flatMap(({ name, on }) => (on ? [name] : [])),
  };
}

const settingNames = { model: "model", effort: "effort", mode: "access" } as const;

type SwitchChoice = Extract<Choice, { type: "switch" }>;

function describeSwitch(instances: readonly Instance[], inUse: InUse, { id, on }: SwitchChoice) {
  const name = switchName(
    instances.find((i) => i.id === inUse.instance),
    id,
  );
  return { name, state: on ? "on" : "off" };
}

/** What a change is about, what was asked for, and what the thread has. */
function describeChange(
  instances: readonly Instance[],
  inUse: InUse,
  choice: Exclude<Choice, SwitchChoice>,
) {
  const part = choice.type;
  const now = nameChoices(instances, inUse);
  const asked = nameChoices(instances, applyChoice(inUse, choice));
  const none = part === "effort" ? "Default" : "not chosen";
  return { setting: settingNames[part], asked: asked[part] ?? none, now: now[part] ?? none };
}

export function changeUnderWay(
  instances: readonly Instance[],
  inUse: InUse,
  { step, choice }: Extract<ThreadChange, { status: "changing" }>,
) {
  if (choice.type === "switch") {
    const { name, state } = describeSwitch(instances, inUse, choice);
    if (step === "checking") return `Checking whether ${name} was turned ${state}…`;
    return `Turning ${name} ${state}…`;
  }
  const { setting, asked } = describeChange(instances, inUse, choice);
  if (step === "checking") return `Checking the change of ${setting} to ${asked}…`;
  return `Changing ${setting} to ${asked}…`;
}

export function changeProblem(instances: readonly Instance[], inUse: InUse, choice: Choice) {
  if (choice.type === "switch") {
    const { name, state } = describeSwitch(instances, inUse, choice);
    const problem = `Could not confirm that ${name} was turned ${state}.`;
    if (!inUse.switches) return problem;
    return `${problem} This thread shows it ${isOn(inUse, choice.id) ? "on" : "off"}.`;
  }
  const { setting, asked, now } = describeChange(instances, inUse, choice);
  return `Could not confirm the change of ${setting} to ${asked}. This thread shows ${now}.`;
}

export function chipState(instances: readonly Instance[], inUse: InUse, missing?: string) {
  const names = nameChoices(instances, inUse);
  const { harness, model = "Choose model", effort, mode, switches } = names;
  const access = inUse.mode && isWarnedMode(inUse.mode) ? mode : undefined;
  const warning = [access, missing].filter(Boolean).join(" · ") || undefined;
  return {
    model,
    settings: [effort, ...switches].filter(Boolean).join(" · ") || undefined,
    warning,
    accessibilityLabel: ["Model and access", harness, model, effort, ...switches, mode, missing]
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
