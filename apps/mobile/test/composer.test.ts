import assert from "node:assert/strict";
import test from "node:test";
import {
  alwaysStacked,
  composerForm,
  formInRoom,
  type ComposerForm,
} from "../src/components/ui/composerForm";
import { monogram } from "../src/components/ui/monogram";
import { composerAction, tapped } from "../src/features/composerAction";

const capsule = { row: 350, chip: 130, empty: false, padding: 16, fontScale: 1 };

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

test("large text or a long model name gives the text the full width", () => {
  const at = (change: Partial<typeof capsule & { text: number }>) =>
    composerForm("row", { ...capsule, text: 50, ...change });
  assert.equal(at({}), "row");
  assert.equal(at({ fontScale: 2 }), "stacked");
  assert.equal(at({ chip: 230 }), "stacked");
  assert.equal(at({ row: 220 }), "stacked");
  // The + took room from the text, and a placeholder that just fits must not cost a second line.
  const narrow = { chip: 205, text: 80 };
  assert.equal(at(narrow), "stacked");
  assert.equal(at({ ...narrow, empty: true }), "row");
  // Letters grow with the text size, and so does the room the next one needs.
  const large = { row: 600, text: 600 - 130 - 44 - 16 - 20 };
  assert.equal(at(large), "row");
  assert.equal(at({ ...large, fontScale: 2 }), "stacked");
});

test("only the text and the button stay where a keyboard and large text leave no room for more", () => {
  const largest = { line: 87, toolbar: 151, hint: 54, tray: 0, count: 20 };
  assert.equal(formInRoom("stacked", { ...largest, room: 142 }).shown, "compact");
  assert.equal(formInRoom("row", { ...largest, room: 142 }).shown, "compact");
  assert.equal(formInRoom("stacked", { ...largest, room: 400 }).shown, "stacked");
  const usual = { line: 44, toolbar: 44, hint: 20, tray: 0, count: 20, room: 142 };
  assert.equal(formInRoom("stacked", usual).shown, "stacked");
  assert.equal(formInRoom("row", usual).shown, "row");
  // The hint gives way before the chip that it speaks of.
  const tight = { line: 97, toolbar: 174, hint: 62, tray: 0, count: 20, room: 288 };
  assert.deepEqual(formInRoom("stacked", tight), {
    shown: "stacked",
    hinted: false,
    trayed: false,
    counted: false,
  });
  assert.deepEqual(formInRoom("stacked", { ...tight, room: 333 }), {
    shown: "stacked",
    hinted: true,
    trayed: false,
    counted: false,
  });
});

test("whatever is attached, the text and the button fit, and the tray goes only after the chip", () => {
  const sizes = { line: 44, toolbar: 60, hint: 20, tray: 52, count: 20 };
  for (const form of ["row", "stacked"] as const) {
    let before = { chip: false, trayed: false };
    for (let room = sizes.line; room < 300; room++) {
      const { shown, hinted, trayed, counted } = formInRoom(form, { ...sizes, room });
      const chip = shown !== "compact";
      const text = shown === "row" ? 0 : sizes.line;
      const height =
        text +
        (chip ? sizes.toolbar : 0) +
        (hinted ? sizes.hint : 0) +
        (trayed ? sizes.tray : 0) +
        (counted ? sizes.count : 0);
      assert.ok(height <= room, `${form} at ${room}`);
      assert.ok(trayed || !chip, `${form} at ${room}`);
      assert.equal(trayed || counted, room >= sizes.line + sizes.count, `${form} at ${room}`);
      assert.ok((chip || !before.chip) && (trayed || !before.trayed), "more room never hides more");
      before = { chip, trayed };
    }
    assert.deepEqual(before, { chip: true, trayed: true });
  }
});

test("a draft with any line break UIKit knows, or a long one, never waits to be measured", () => {
  for (const code of [0x0a, 0x0c, 0x0d, 0x85, 0x2028, 0x2029]) {
    assert.equal(alwaysStacked(`a${String.fromCharCode(code)}b`), true, code.toString(16));
  }
  assert.equal(alwaysStacked("a\tb"), false);
  assert.equal(alwaysStacked("i".repeat(400)), true);
});

test("a monogram never cuts an emoji in half", () => {
  assert.equal(monogram("\u{1F999} local"), "\u{1F999}l");
  assert.equal(monogram("\u{1F999}"), "\u{1F999}");
  assert.equal(monogram("OpenCode"), "OC");
  assert.equal(monogram("codex"), "Co");
});

const settled = { stopTurn: undefined, live: true, busy: false, changing: false, blocked: false };
const idle = {
  ...settled,
  thread: "t",
  draft: "",
  attached: false,
  cancels: null,
  pending: null,
};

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

test("a file alone can be sent, and while it goes up both the message and the turn can be stopped", () => {
  const attached = { ...idle, attached: true };
  assert.equal(composerAction(attached).label, "Send");
  assert.equal(composerAction(attached).disabled, false);
  assert.equal(composerAction({ ...attached, stopTurn: "7" }).label, "Steer");

  const uploading = { ...attached, cancels: "sending" as const, busy: true };
  for (const stopTurn of [undefined, "7"]) {
    const { id, label, disabled, menu } = composerAction({ ...uploading, stopTurn });
    assert.deepEqual([label, disabled], ["Cancel sending", false]);
    assert.equal(tapped(id, "t", { ...settled, busy: true, stopTurn }), "cancel");
    const stop = menu?.map((item) => tapped(item.id, "t", { ...settled, stopTurn }));
    assert.deepEqual(stop, stopTurn && ["cancel", "stop"]);
  }
});

test("the button says what is under way, whatever the draft has become since", () => {
  const running = { ...idle, stopTurn: "7", busy: true };
  assert.equal(composerAction({ ...running, draft: "Hi", pending: "stop" }).label, "Stopping…");
  assert.equal(composerAction({ ...running, pending: "send" }).label, "Sending…");
});

test("a tap that arrives as the turn ends or changes never does another button's work", () => {
  const stop = composerAction({ ...idle, stopTurn: "7" }).id;
  const steer = composerAction({ ...idle, stopTurn: "7", draft: "Hi" }).id;
  assert.equal(tapped(stop, "t", { ...settled, stopTurn: "7" }), "stop");
  assert.equal(tapped(stop, "t", settled), null);
  assert.equal(tapped(stop, "t", { ...settled, stopTurn: "8" }), null);
  assert.equal(tapped(stop, "other", { ...settled, stopTurn: "7" }), null);
  assert.equal(tapped(steer, "t", settled), "send");
});

test("a message waits for a connection, the last action, a change under way and access", () => {
  for (const stopTurn of [undefined, "7"]) {
    const moment = { ...settled, stopTurn };
    const { id } = composerAction({ ...idle, stopTurn, draft: "Hi" });
    assert.equal(tapped(id, "t", moment), "send");
    for (const change of [{ live: false }, { busy: true }, { changing: true }, { blocked: true }]) {
      assert.equal(tapped(id, "t", { ...moment, ...change }), null);
      assert.equal(composerAction({ ...idle, stopTurn, draft: "Hi", ...change }).disabled, true);
    }
  }
  const running = { ...settled, stopTurn: "7" };
  const { id } = composerAction({ ...idle, stopTurn: "7" });
  assert.equal(tapped(id, "t", { ...running, changing: true, blocked: true }), "stop");
  assert.equal(tapped(id, "t", { ...running, live: false }), null);
});
