import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Thread } from "@crowbar/contracts";
import {
  archiveStands,
  followArchive,
  offerUndo,
  requestArchive,
  requestUndo,
  undoUnconfirmed,
  type ArchiveUndo,
} from "../src/features/archiveUndo";

const thread: Thread = {
  id: "a",
  title: "Route card",
  project: null,
  instance: null,
  order: null,
  model: null,
  effort: null,
  mode: null,
  updated: "1",
  archived: false,
  unread: false,
  working: false,
  pending: [],
  desktop_waiting: [],
};

function state(archived: boolean | undefined, { machine = "desk", snapshotVersion = 1 } = {}) {
  return {
    registration: { id: machine, name: machine, origin: "https://example.org", scopes: [] },
    snapshotVersion,
    snapshot: {
      projects: [],
      turns: [],
      threads: archived === undefined ? [] : [{ ...thread, archived }],
    },
  };
}

const EXPIRES = 100;
const requested = () =>
  requestArchive(state(false), { thread: "a", title: "Route card", archived: true });
const follow = (undo: ArchiveUndo | null, ...states: ReturnType<typeof state>[]) =>
  states.reduce((current, next) => followArchive(current, next, 1), undo);

test("undo is offered whether the archive event arrives before or after the reply", () => {
  const early = offerUndo(follow(requested(), state(true)), EXPIRES);
  assert.equal(early?.phase, "offered");
  const waiting = offerUndo(requested(), EXPIRES);
  const late = follow(waiting, state(false), state(true));
  assert.deepEqual(late, early);
  assert.equal(requestUndo(waiting, state(false), 1)?.phase, "undoing");
});

test("a change that was reversed, superseded or left behind can never be undone again", () => {
  const offered = follow(offerUndo(requested(), EXPIRES), state(true));
  assert.ok(offered);
  const ends = {
    "restored elsewhere": state(false),
    deleted: state(undefined),
    "another machine": state(true, { machine: "laptop" }),
    "a new snapshot": state(true, { snapshotVersion: 2 }),
  };
  for (const [name, end] of Object.entries(ends)) {
    assert.equal(follow(offered, end, state(true)), null, name);
    assert.equal(requestUndo(offered, end, 1), null, name);
  }
  assert.equal(offerUndo(follow(requested(), state(true), state(false)), EXPIRES), null);
});

test("a confirmed archive stands unless the machine reversed it before replying", () => {
  const stands = (...states: ReturnType<typeof state>[]) =>
    archiveStands(follow(requested(), ...states), states.at(-1)!, "a", true);
  assert.equal(stands(state(false)), true);
  assert.equal(stands(state(true)), true);
  assert.equal(stands(state(true), state(false)), false);
  assert.equal(stands(state(true), state(undefined)), false);
  assert.equal(stands(state(true, { snapshotVersion: 2 })), true);
  assert.equal(stands(state(false, { snapshotVersion: 2 })), false);
});

test("undo ends at its deadline, and an unconfirmed undo can be retried until the host shows it", () => {
  const offered = follow(offerUndo(requested(), EXPIRES), state(true));
  assert.equal(followArchive(offered, state(true), EXPIRES - 1), offered);
  assert.equal(followArchive(offered, state(true), EXPIRES), null);
  assert.equal(requestUndo(offered, state(true), EXPIRES), null);

  const undoing = requestUndo(offered, state(true), 1);
  assert.equal(followArchive(undoing, state(true), EXPIRES), undoing);
  assert.equal(requestUndo(undoing, state(true), 1), null);
  const unconfirmed = undoUnconfirmed(undoing, EXPIRES * 2);
  const retrying = requestUndo(unconfirmed, state(true), EXPIRES);
  assert.equal(followArchive(retrying, state(true), EXPIRES * 9), retrying);
  assert.equal(undoUnconfirmed(retrying, EXPIRES * 10)?.expiresAt, EXPIRES * 10);
  assert.equal(undoUnconfirmed(follow(undoing, state(false)), EXPIRES * 2), null);
});
