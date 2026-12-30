import assert from "node:assert/strict";
import test from "node:test";
import {
  firstMessageChoices,
  newThreadChoices,
  newThreadTarget,
} from "../src/features/firstMessage";
import {
  applyChoice,
  chipState,
  choiceSelection,
  newThreadUse,
  offers,
  shownSwitches,
} from "../src/features/modelChoice";

const harness = {
  id: "h",
  name: "Harness",
  models: [{ id: "m", name: "Model", efforts: [] }],
  modes: [{ id: "full", label: "Full access" }],
};

test("a first message explains why access must be chosen even with one available mode", () => {
  for (const mode of [null, "unavailable"]) {
    const pending = firstMessageChoices(harness, null, mode);
    assert.equal(pending.activeMode, undefined);
    assert.match(pending.hint, /choose a mode.*access/i);
  }
  const selected = firstMessageChoices(harness, null, "full");
  assert.equal(selected.activeMode, "full");
  assert.equal(selected.hint, "");
  const ask = { id: "ask-first", label: "Ask first" };
  const safe = firstMessageChoices({ ...harness, modes: [...harness.modes, ask] }, null, null);
  assert.equal(safe.activeMode, ask.id);
  assert.equal(safe.hint, "");
});

test("a missing or unavailable Model cannot silently redirect the first message", () => {
  const stale = firstMessageChoices(harness, "gone", "full");
  assert.equal(stale.model, undefined);
  assert.match(stale.hint, /choose a Model/i);
  for (const models of [[], [{ id: " ", name: "Invalid", efforts: [] }]]) {
    const empty = firstMessageChoices({ ...harness, models }, null, "full");
    assert.equal(empty.model, undefined);
    assert.match(empty.hint, /another harness/i);
  }
});

test("restored choices the host no longer offers wait for a new choice instead of redirecting", () => {
  const other = { ...harness, id: "other", modes: [{ id: "ask-first", label: "Ask first" }] };
  const projects = [{ id: "p", name: "Project" }];
  const saved = {
    project: "p",
    harness: "h",
    model: "m",
    effort: "high",
    mode: "full",
    switches: [],
  };

  const restored = newThreadChoices(projects, [other, harness], saved);
  assert.equal(restored.instance?.id, "h");
  assert.equal(restored.activeMode, "full");
  assert.equal(restored.level, null);
  assert.equal(restored.hint, "");

  const harnessGone = newThreadChoices(projects, [other], saved);
  assert.equal(harnessGone.instance, undefined);
  assert.match(harnessGone.hint, /choose a harness/i);

  const details = { icon: "folder", pinned: false, archived: true };
  for (const listed of [[], [{ ...projects[0], details }]]) {
    const projectGone = newThreadChoices(listed, [harness], saved);
    assert.equal(projectGone.projectGone, true);
    assert.match(projectGone.hint, /choose a project/i);
  }

  assert.equal(newThreadChoices(projects, [], saved).harnessGone, false);
});

test("a choice for a new thread keeps what was shown, and drops what belonged to another model", () => {
  const b = { ...harness, id: "b", models: [{ id: "m2", name: "Second", efforts: [] }] };
  const none = {
    project: null,
    harness: null,
    model: null,
    effort: null,
    mode: null,
    switches: [],
  };
  const chosen = { ...none, effort: "high", mode: "full", switches: ["fast"] };
  const { instance, model } = newThreadChoices([], [harness, b], chosen);
  const inUse = {
    instance: instance!.id,
    model: model!.id,
    effort: "high",
    mode: "full",
    switches: { fast: true },
  };

  const kept = { ...chosen, ...choiceSelection(inUse, { type: "mode", mode: "plan" }) };
  assert.deepEqual(kept, { ...chosen, harness: "h", model: "m", mode: "plan" });
  assert.equal(newThreadChoices([], [b, harness], kept).instance?.id, "h");
  const reordered = { ...harness, models: [...b.models, ...harness.models] };
  assert.equal(newThreadChoices([], [reordered], kept).model?.id, "m");

  const pick = (instance: string, model: string) => ({
    ...chosen,
    ...choiceSelection(inUse, { type: "model", instance, model }),
  });
  assert.deepEqual(pick("h", "m"), { ...chosen, harness: "h", model: "m" });
  const other = { ...chosen, harness: "h", model: "other", effort: null, switches: [] };
  assert.deepEqual(pick("h", "other"), other);
  assert.deepEqual(pick("b", "m2"), { ...none, harness: "b", model: "m2" });
});

test("choosing access first does not trade a saved model or harness that is gone for another", () => {
  const second = { id: "m2", name: "Second", efforts: [] };
  const saved = {
    project: null,
    harness: "h",
    model: "gone",
    effort: null,
    mode: null,
    switches: [],
  };
  const offered = [{ ...harness, models: [second] }];
  const mode = { type: "mode", mode: "full" } as const;
  const next = { ...saved, ...choiceSelection(newThreadUse([], offered, saved), mode) };
  assert.deepEqual(next, { ...saved, mode: "full" });
  assert.equal(newThreadTarget(newThreadChoices([], offered, next)), null);
  assert.equal(newThreadUse([], offered, { ...saved, harness: "gone" }).instance, "gone");
});

test("full access and a missing choice of access are pointed out, whatever the harness calls them", () => {
  const warning = (mode: string) => {
    const inUse = { instance: "h", model: "m", effort: null, mode, switches: null };
    return chipState([], inUse).warning;
  };
  assert.equal(warning("full-access"), "Full access");
  assert.equal(warning("unrestricted"), "Full access");
  assert.ok(warning("unrestricted+on-request"));
  assert.equal(warning("choose-access"), "Choose access");
  const inUse = {
    instance: "gone",
    model: "m",
    effort: null,
    mode: "full-access",
    switches: null,
  };
  assert.equal(chipState([], inUse, "Not available").warning, "Full access · Not available");
  for (const mode of ["ask-first", "plan", "read-only", "workspace-write+network"]) {
    assert.equal(warning(mode), undefined);
  }
});

const fast = { id: "fast", label: "Fast", description: "Costs more." };

test("a first message turns on only what its model offers, and names no switches without one", () => {
  const offered = [{ ...harness, models: [{ ...harness.models[0]!, switches: [fast] }] }];
  const saved = {
    project: null,
    harness: "h",
    model: "m",
    effort: null,
    mode: "full",
    switches: ["gone", "fast"],
  };
  const target = (instances: typeof offered | (typeof harness)[], switches = saved.switches) =>
    newThreadTarget(newThreadChoices([], instances, { ...saved, switches }));
  assert.deepEqual(target(offered)?.switches, { fast: true });
  for (const without of [target([harness]), target(offered, [])]) {
    assert.ok(without);
    assert.ok(!("switches" in without), "an older host refuses the field itself");
  }
});

test("a switch that nobody read is neither on nor off, and one its model lacks can only go off", () => {
  const offered = [{ ...harness, models: [{ ...harness.models[0]!, switches: [fast] }] }];
  const inUse = { instance: "h", model: "m", effort: null, mode: "full" };
  const states = (switches: Record<string, boolean> | null) =>
    shownSwitches(offered, { ...inUse, switches }).map(({ id, on }) => [id, on]);
  assert.deepEqual(states(null), [["fast", null]]);
  assert.deepEqual(states({}), [["fast", false]]);
  for (const instance of ["h", "h2"]) {
    const moved = applyChoice(
      { ...inUse, switches: null },
      { type: "model", instance, model: "m2" },
    );
    assert.equal(moved.switches, null, "a move to another model reads nothing");
  }
  const mixed = { fast: false, deep_think: true, old: false };
  assert.deepEqual(states(mixed), [
    ["fast", false],
    ["deep_think", true],
  ]);
  const use = { ...inUse, switches: mixed };
  assert.equal(chipState(offered, use).settings, "Deep think");
  const can = (id: string, on: boolean) => offers(offered, use, { type: "switch", id, on });
  assert.deepEqual(
    [can("fast", true), can("deep_think", false), can("deep_think", true), can("old", false)],
    [true, true, false, false],
  );
});
