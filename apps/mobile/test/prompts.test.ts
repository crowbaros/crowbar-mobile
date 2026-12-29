import assert from "node:assert/strict";
import test from "node:test";
import type { Prompt, Question, SecretAnswer, Thread } from "@crowbar/contracts";
import { promptAccess } from "../src/features/promptAccess";
import {
  arrangeDock,
  hasStatusRoom,
  leastCard,
  type DockFocus,
} from "../src/components/ui/dockArrangement";
import { permissionAnswers } from "../src/features/promptAnswers";
import {
  createPromptDrafts,
  pickOption,
  pickOther,
  questionDraft,
  questionResponses,
  queueView,
  waitingFor,
} from "../src/features/promptQueue";
import { privateValues } from "../src/features/privateValues";

test("a private request stays mounted but cannot be answered during interruptions", () => {
  const scopes = ["lever:secrets"];
  for (const transport of ["offline", "connecting", "online"] as const) {
    assert.equal(promptAccess("secret", scopes, transport, false), "paused");
    assert.equal(promptAccess("secret", ["lever:operate"], transport, true), "denied");
  }
  assert.equal(promptAccess("secret", scopes, "online", true), "enabled");
  for (const transport of ["revoked", "unsupported"] as const)
    assert.equal(promptAccess("secret", scopes, transport, false), "denied");
  for (const type of ["permission", "questions"] as const) {
    assert.equal(promptAccess(type, scopes, "online", true), "denied");
    assert.equal(promptAccess(type, ["lever:operate"], "online", true), "enabled");
  }
});

test("only an answer that allows just this one thing is the main one, wherever the host puts it", () => {
  const main = (...answers: [id: string, label: string][]) =>
    permissionAnswers(answers.map(([id, label]) => ({ id, label })))
      .filter((answer) => answer.main)
      .map(({ id }) => id);
  const once = ["once", "Allow once"] as [string, string];
  const always = ["always", "Always allow"] as [string, string];
  const no = ["no", "Refuse"] as [string, string];
  assert.deepEqual(main(always, no, once), ["once"]);
  assert.deepEqual(main(no, always), []);
  assert.deepEqual(main(["yes", "Allow"], ["share", "Share everything"], no), []);
  // Lever sends the id `once` for more than one use, and for what can't be undone.
  for (const label of [
    "Allow for this session",
    "Allow for this turn",
    "Trust setup and start once",
    "Start with history",
    "Discard and remove",
    "Approve plan",
    "Allow once\nThis harness runs outside the sandbox.",
  ])
    assert.deepEqual(main(["once", label], no), [], label);

  const [warned] = permissionAnswers([{ id: "always", label: "Always allow\nIt can read files." }]);
  assert.deepEqual([warned!.title, warned!.warning], ["Always allow", "It can read files."]);
});

function secretFields() {
  const cleared: string[] = [];
  const values = privateValues(
    [
      { name: "key", label: "Key", optional: false },
      { name: "note", label: "Note", optional: true },
    ],
    () => {},
  );
  for (const name of ["key", "note"]) values.attach(name, { clear: () => cleared.push(name) });
  values.set("key", "dummy");
  return { values, cleared };
}

test("private values go at once when they are taken or declined, from the fields too", async () => {
  for (const how of ["provide", "decline"] as const) {
    const { values, cleared } = secretFields();
    await values[how](async (answer) => {
      assert.equal(values.entry().complete, how === "provide");
      assert.equal(answer.type, how);
      assert.equal(JSON.stringify(answer).includes("dummy"), how === "provide");
    });
    assert.equal(values.entry().complete, false);
    assert.deepEqual(cleared, ["key", "note"]);
  }
});

test("private values survive an answer that is not confirmed, but not a decline", async () => {
  const sent: SecretAnswer[] = [];
  const lost = async (answer: SecretAnswer) => {
    sent.push(answer);
    throw new Error("No reply");
  };
  const { values, cleared } = secretFields();
  await assert.rejects(values.provide(lost));
  await assert.rejects(values.provide(lost));
  assert.deepEqual(sent[1], { type: "provide", values: { key: "dummy" } });
  assert.deepEqual(cleared, []);
  await assert.rejects(values.decline(lost));
  assert.equal(values.entry().complete, false);
  assert.deepEqual(cleared, ["key", "note"]);
});

const options = ["Alpha", "Beta"].map((label) => ({ id: label.toLowerCase(), label }));
const one: Question = { id: "one", prompt: "Which one?", multi_select: false, options };
const many: Question = { id: "many", prompt: "Which ones?", multi_select: true, options };
const open: Question = { id: "open", prompt: "What else?", multi_select: false, options: [] };

test("an answer joins what was chosen with what was written, and is empty until it is finished", () => {
  let single = questionDraft(new Map(), one);
  let multi = questionDraft(new Map(), many);
  const written = { ...questionDraft(new Map(), open), text: "  Gamma " };
  const answers = () =>
    questionResponses(
      [one, many, open],
      new Map([
        ["one", single],
        ["many", multi],
        ["open", written],
      ]),
    );
  assert.deepEqual(answers(), { one: "", many: "", open: "Gamma" });

  single = pickOption(pickOption(single, "Alpha", false), "Beta", false);
  multi = pickOption(pickOption(multi, "Alpha", true), "Beta", true);
  assert.deepEqual(answers(), { one: "Beta", many: "Alpha, Beta", open: "Gamma" });

  single = pickOther(single, false);
  multi = pickOther(pickOption(multi, "Alpha", true), true);
  assert.deepEqual(answers(), { one: "", many: "", open: "Gamma" });
  single = { ...single, text: "Mine" };
  multi = { ...multi, text: "Mine" };
  assert.deepEqual(answers(), { one: "Mine", many: "Beta, Mine", open: "Gamma" });

  single = pickOption(single, "Alpha", false);
  assert.equal(answers().one, "Alpha");
  assert.equal(pickOther(single, false).text, "Mine");
});

const permission = (id: string): Prompt => ({
  type: "permission",
  id,
  title: id,
  detail: null,
  answers: [],
});
const threadWith = (...pending: Prompt[]) =>
  ({ id: "t", pending, desktop_waiting: [] }) as unknown as Thread;

test("a request that arrives never takes the place of the open one, nor opens a closed queue", () => {
  const before = waitingFor(threadWith(permission("b")), "e");
  const after = waitingFor(threadWith(permission("a"), permission("b")), "e");
  const shown = before[0]!.key;
  assert.equal(queueView(after, new Set(), shown).current?.key, shown);

  const closed = new Set([shown]);
  const view = queueView(after, closed, shown);
  assert.equal(view.collapsed, true);
  assert.deepEqual(view.arrived, [after[0]]);
  // What was put away is gone, so the newcomer has nothing to hide behind.
  assert.equal(queueView([after[0]!], closed, shown).collapsed, false);
});

test("private values leave the input state behind with every wipe, and only then", async () => {
  const seen: string[] = [];
  const values = privateValues(
    [{ name: "key", label: "Key", optional: false }],
    ({ form, complete }) => seen.push(`${form} ${complete}`),
  );
  values.attach("key", { clear: () => {} });
  values.set("key", "dummy");
  await assert.rejects(values.provide(() => Promise.reject(new Error("No reply"))));
  await assert.rejects(values.decline(() => Promise.reject(new Error("No reply"))));
  values.set("key", "dummy");
  await values.provide(() => Promise.resolve());
  assert.deepEqual(seen, ["0 true", "1 false", "1 true", "2 false"]);
});

test("an answer in progress lasts through deltas and goes with its request, epoch or access", () => {
  const draft = { selected: ["Alpha"], other: false, text: "" };
  for (const end of ["answered", "restarted", "revoked", "unsupported"] as const) {
    let state = {
      transport: "online" as "online" | "revoked" | "unsupported",
      cursor: { epoch: "e" },
      snapshot: { threads: [threadWith(permission("a"), permission("b"))] },
    };
    let notify = () => {};
    const drafts = createPromptDrafts({
      getState: () => state,
      subscribe(listener) {
        notify = listener;
        return () => {};
      },
    });
    const items = waitingFor(state.snapshot.threads[0]!, "e");
    const [a, b] = items.map(({ key }) => key);
    drafts.answer(a!, "one", draft);
    drafts.close(items);
    let changes = 0;
    drafts.subscribe(() => changes++);
    state = { ...state, snapshot: { threads: [...state.snapshot.threads] } };
    notify();
    assert.equal(drafts.progress(a!).get("one"), draft);
    assert.equal(changes, 0, "an unrelated delta");
    assert.deepEqual([...drafts.closed()], [a, b]);

    if (end === "answered")
      state = { ...state, snapshot: { threads: [threadWith(permission("b"))] } };
    if (end === "restarted")
      state = {
        ...state,
        cursor: { epoch: "f" },
        snapshot: { threads: [...state.snapshot.threads] },
      };
    if (end === "revoked" || end === "unsupported") state = { ...state, transport: end };
    notify();
    assert.equal(drafts.progress(a!).size, 0);
    assert.deepEqual([...drafts.closed()], end === "answered" ? [b] : []);
  }
});

test("the dock never offers half a decision button, and never takes the composer from under a typist", () => {
  const composer = 98;
  // With the run capsule above it while a turn runs.
  const running = composer + 44 + 8;
  for (const rest of [composer, running])
    for (const fontScale of [1, 1.4, 3.1])
      for (const room of [106, 175, 295, 335, 460, 900])
        for (const focus of ["composer", "prompt", null] as DockFocus[]) {
          const dock = { room, composer: rest, fontScale, focus };
          const at = JSON.stringify(dock);
          const open = arrangeDock({ ...dock, collapsed: false });
          const fits = room - rest - 8 >= leastCard(fontScale);
          if (focus === "composer") {
            assert.equal(open.composer, true, at);
            assert.equal(open.card, fits, at);
          } else assert.equal(open.card, true, at);
          if (open.card) {
            assert.equal(open.pinned, room >= leastCard(fontScale), at);
            assert.ok(open.height + (open.composer ? rest + 8 : 0) <= room, at);
          }
          const closed = arrangeDock({ ...dock, collapsed: true });
          assert.deepEqual([closed.card, closed.composer], [false, true], at);
        }

  // "Send privately" takes two lines, 159pt high, at the largest text size.
  const largest = { composer: 145, fontScale: 3.571, collapsed: false, focus: "composer" } as const;
  assert.equal(arrangeDock({ ...largest, room: 430 }).card, false);
  assert.ok(leastCard(3.571) - 44 - 23 * 3.571 - 28 >= 158.8);

  const phone = { composer, fontScale: 1, collapsed: false };
  // Sideways with the keyboard up, not even a chip fits above the composer.
  assert.equal(arrangeDock({ ...phone, room: 106, focus: "composer" }).chip, "beside");
  assert.equal(arrangeDock({ ...phone, room: 175, focus: "composer" }).chip, "above");
  assert.equal(
    arrangeDock({ ...phone, composer: running, room: 175, focus: "composer" }).chip,
    "beside",
  );
  // Writing in a card takes the composer's room sooner than looking at it does.
  assert.equal(arrangeDock({ ...phone, room: 460, focus: "prompt" }).composer, false);
  assert.equal(arrangeDock({ ...phone, room: 460, focus: null }).composer, true);
});

test("a run capsule that comes, goes or gives way never leaves a chip less room than it had", () => {
  for (let room = 80; room <= 460; room++)
    for (let composer = 52; composer <= 200; composer++) {
      const chip = (block: number) =>
        arrangeDock({ room, composer: block, fontScale: 1, focus: "composer", collapsed: true })
          .chip;
      if (!hasStatusRoom(room, composer)) assert.equal(chip(composer), "beside");
      else assert.ok(composer + 52 <= room);
    }
});
