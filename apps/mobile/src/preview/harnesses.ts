import type { Instance, Model, Switch, Thread } from "@crowbar/contracts";

const levels = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};
type Level = keyof typeof levels;

const codexFast = {
  id: "fast",
  label: "Fast",
  description: "Faster replies that can use more credits.",
};
const claudeSwitches = [
  {
    id: "fast",
    label: "Fast",
    description:
      "Faster replies that use credits at a higher rate, even when your plan has usage left.",
  },
  {
    id: "ultracode",
    label: "Ultracode",
    description: "Can start many subagents on each task and use many more tokens.",
  },
];

/** With `null` for its switches, Lever has not read them. */
function model(
  id: string,
  name: string,
  efforts: readonly Level[] = [],
  switches: readonly Switch[] | null = [],
): Model {
  return {
    id,
    name,
    efforts: efforts.map((level) => ({ id: level, label: levels[level] })),
    ...(switches && { switches: [...switches] }),
  };
}

/** Lever's own mode IDs and names. Codex has its own set, where full access is `unrestricted`. */
const modeNames = {
  "ask-first": "Ask first",
  "accept-edits": "Accept edits",
  auto: "Auto",
  plan: "Plan",
  "full-access": "Full access",
  "read-only": "Read only",
  "workspace-write": "Workspace write",
  unrestricted: "Full access",
};

function modes(...ids: (keyof typeof modeNames)[]) {
  return ids.map((id) => ({ id, label: modeNames[id] }));
}

export const harnesses: readonly Instance[] = [
  {
    id: "codex",
    name: "Codex",
    mark: { kind: "codex", accent: "#7A9CFF" },
    models: [
      model("gpt-6.3", "GPT-6.3", ["low", "medium", "high", "xhigh"], [codexFast]),
      model("gpt-6.3-mini", "GPT-6.3 Mini", ["medium", "high"]),
    ],
    modes: modes("read-only", "workspace-write", "unrestricted"),
  },
  {
    id: "claude-code",
    name: "Claude Code",
    mark: { kind: "claude-code", accent: "#D97757" },
    models: [
      model("claude-opus-5-5", "Claude Opus 5.5", ["low", "medium", "high", "max"], claudeSwitches),
      model("claude-sonnet-5-5", "Claude Sonnet 5.5", ["low", "medium", "high"]),
      model("claude-haiku-4-5", "Claude Haiku 4.5"),
    ],
    modes: modes("ask-first", "accept-edits", "auto", "plan", "full-access"),
  },
  {
    id: "opencode",
    name: "OpenCode",
    mark: { kind: "opencode", accent: "#A0A0A0" },
    models: [
      model("sample/harbour", "Harbour"),
      model("sample/harbour-mini", "Harbour Mini"),
      model("sample/harbour-preview", "Harbour Preview (long context, slower replies)", ["high"]),
      model("sample/lantern-7b", "Lantern 7B"),
      model("sample/lantern-32b", "Lantern 32B", ["low", "high"]),
      model("sample/lantern-coder", "Lantern Coder", ["low", "medium", "high"]),
      model("sample/meridian", "Meridian", ["medium", "high"]),
      model("sample/meridian-fast", "Meridian Fast"),
      model("sample/orchard-2", "Orchard 2", ["low", "medium", "high", "max"]),
      model("sample/orchard-2-mini", "Orchard 2 Mini"),
      model("sample/orchard-3", "Orchard 3", ["low", "medium", "high", "max"]),
      model("sample/quarry", "Quarry"),
      model("sample/quarry-coder", "Quarry Coder", ["medium", "high"]),
      model("sample/tidewater", "Tidewater", [], null),
    ],
    modes: modes("ask-first", "full-access", "plan"),
  },
  {
    id: "local",
    name: "Local agent",
    mark: { kind: "acp", accent: "#49D7E8" },
    models: [model("local/coder-14b", "Coder 14B")],
    modes: modes("ask-first", "plan"),
  },
];

/** A second harness of the same kind. Only one scene has it, as it changes how every Codex row reads. */
export const workCodex: Instance = { ...harnesses[0]!, id: "codex-work", name: "Codex Work" };

const everyHarness = [...harnesses, workCodex];

/** What a thread says of its harness. */
export function harnessDetails(instance: string | null) {
  const found = everyHarness.find(({ id }) => id === instance);
  return { harness: found?.name ?? null, mark: found?.mark ?? null };
}

/** Lever refuses messages to a thread in this mode. Codex counts access its own way, so a move to or from it ends here. */
export const chooseAccess = "choose-access";

/** The mode and effort that Lever leaves a thread with after it moves to another model. */
export function afterMove(from: Thread, instance: string, model: string) {
  const target = everyHarness.find((h) => h.id === instance);
  const efforts = target?.models.find((m) => m.id === model)?.efforts;
  return {
    mode: modeAfterMove(from, target),
    effort: efforts?.some((e) => e.id === from.effort) ? from.effort : null,
  };
}

function modeAfterMove({ instance, mode }: Thread, target: Instance | undefined) {
  if (target?.id === instance) return mode;
  if ([instance, target?.id].some((id) => id?.startsWith("codex"))) return chooseAccess;
  return target?.modes.some((m) => m.id === mode) ? mode : "ask-first";
}
