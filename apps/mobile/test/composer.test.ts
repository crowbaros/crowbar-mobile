import assert from "node:assert/strict";
import test from "node:test";
import { composerForm, type ComposerForm } from "../src/components/ui/composerForm";
import { composerAction, takesMessage, tapped } from "../src/features/composerAction";

const capsule = { row: 350, chip: 130, padding: 16, breaks: false, fontScale: 1 };

test("the composer changes form once as a draft grows and once as it shrinks", () => {
  function changes(widths: number[], from: ComposerForm) {
    let form = from;
    return widths.filter((text) => {
      const next = composerForm(form, { ...capsule, text });
      // Laying the text out in the new form must never undo the change.
      assert.equal(composerForm(next, { ...capsule, text }), next);
      const changed = next !== form;
      form = next;
      return changed;
    });
  }
  const growing = Array.from({ length: 300 }, (_, i) => i);
  const [grown, ...again] = changes(growing, "row");
  const [shrunk, ...back] = changes([...growing].reverse(), "stacked");
  assert.deepEqual([again, back], [[], []]);
  assert.ok(grown! < capsule.row - capsule.chip - 44 - capsule.padding, "before it would wrap");
  assert.ok(grown! - shrunk! > 10, "typing at the edge does not swing between the forms");
});

test("a line break, large text or a long model name gives the text the full width", () => {
  const at = (change: Partial<typeof capsule>) =>
    composerForm("row", { ...capsule, text: 50, ...change });
  assert.equal(at({}), "row");
  assert.equal(at({ breaks: true }), "stacked");
  assert.equal(at({ fontScale: 2 }), "stacked");
  assert.equal(at({ chip: 230 }), "stacked");
  assert.equal(at({ row: 220 }), "stacked");
});

const idle = { draft: "", stopTurn: undefined, live: true, pending: null, busy: false };

test("the button is Send, Steer or Stop, and never two of them", () => {
  const running = { ...idle, stopTurn: "7" };
  assert.equal(composerAction(idle).disabled, true);
  assert.equal(composerAction({ ...idle, draft: "Hi" }).label, "Send");
  assert.equal(composerAction({ ...running, draft: "Hi" }).label, "Steer");
  assert.equal(composerAction(running).label, "Stop");
  assert.equal(composerAction({ ...running, draft: " \n" }).label, "Stop");
  for (const draft of ["", "Hi"]) {
    assert.equal(composerAction({ ...running, draft, live: false }).disabled, true);
    assert.equal(composerAction({ ...running, draft, busy: true }).disabled, true);
  }
});

test("a tap that arrives as the turn ends or changes never does another button's work", () => {
  const stop = composerAction({ ...idle, stopTurn: "7" }).id;
  const steer = composerAction({ ...idle, stopTurn: "7", draft: "Hi" }).id;
  assert.equal(tapped(stop, "7"), "stop");
  assert.equal(tapped(stop, undefined), null);
  assert.equal(tapped(stop, "8"), null);
  assert.equal(tapped(steer, undefined), "send");
});

test("a message waits for a connection, for the last action, and for access unless it steers", () => {
  const { live, busy, stopTurn } = idle;
  assert.equal(takesMessage({ live, busy, stopTurn }), true);
  assert.equal(takesMessage({ live: false, busy, stopTurn }), false);
  assert.equal(takesMessage({ live, busy: true, stopTurn }), false);
  assert.equal(takesMessage({ live, busy, stopTurn, blocked: true }), false);
  assert.equal(takesMessage({ live, busy, stopTurn: "7", blocked: true }), true);
});
