import assert from "node:assert/strict";
import test from "node:test";
import {
  firstMessageChoices,
  newThreadChoices,
  pickHarness,
  pickModel,
} from "../src/features/firstMessage";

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
  const saved = { project: "p", harness: "h", model: "m", effort: "high", mode: "full" };

  const restored = newThreadChoices(projects, [other, harness], saved);
  assert.equal(restored.instance?.id, "h");
  assert.equal(restored.activeMode, "full");
  assert.equal(restored.level, null);
  assert.equal(restored.hint, "");

  const harnessGone = newThreadChoices(projects, [other], saved);
  assert.equal(harnessGone.instance, undefined);
  assert.match(harnessGone.hint, /choose a harness/i);

  const projectGone = newThreadChoices([], [harness], saved);
  assert.equal(projectGone.projectGone, true);
  assert.match(projectGone.hint, /choose a project/i);

  assert.equal(newThreadChoices(projects, [], saved).harnessGone, false);
});

test("tapping the shown default keeps it and its dependent choices when the host's order changes", () => {
  const b = { ...harness, id: "b", models: [{ id: "m2", name: "Second", efforts: [] }] };
  const none = { project: null, harness: null, model: null, effort: null, mode: null };
  const chosen = { ...none, effort: "high", mode: "full" };
  const shown = newThreadChoices([], [harness, b], chosen);

  const kept = { ...chosen, ...pickHarness("h", shown.instance?.id) };
  assert.deepEqual(kept, { ...chosen, harness: "h" });
  assert.equal(newThreadChoices([], [b, harness], kept).instance?.id, "h");
  assert.deepEqual(
    { ...chosen, ...pickModel("h", "m", shown.model?.id) },
    { ...chosen, harness: "h", model: "m" },
  );

  assert.deepEqual({ ...kept, ...pickHarness("b", "h") }, { ...none, harness: "b" });
  assert.equal(pickModel("h", "other", "m").effort, null);
});
