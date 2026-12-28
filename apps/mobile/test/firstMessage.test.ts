import assert from "node:assert/strict";
import test from "node:test";
import { firstMessageChoices } from "../src/features/firstMessage";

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
  const safe = firstMessageChoices(
    { ...harness, modes: [...harness.modes, ask] },
    null,
    null,
  );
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
