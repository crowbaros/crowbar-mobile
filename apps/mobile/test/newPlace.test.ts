import assert from "node:assert/strict";
import test from "node:test";
import type { NewPlace, PlaceChoice, StartState } from "@crowbar/client-runtime";
import { placeInEffect } from "../src/features/newPlace";

const branches = {
  current: "main",
  committed: true,
  names: ["main", "maps"],
  remote_default: null,
};
const known = (copy_by_default: boolean, names = branches.names): StartState => ({
  status: "ready",
  start: {
    type: "project_start",
    cursor: { epoch: "a".repeat(32), sequence: "1" },
    copy_by_default,
    branches: { ...branches, names },
    setup: [],
    notice: null,
  },
});
const branch: PlaceChoice = { type: "new_copy", start: { type: "branch", name: "maps" } };
const saved: NewPlace = { project: "app", choice: branch };

test("a message goes only to a place that was chosen for its project and is still there", () => {
  const other = placeInEffect("notes", saved, known(false));
  assert.equal(other.choice, null, "a choice for another project counts");
  const byDefault = placeInEffect("notes", saved, known(true));
  assert.deepEqual(byDefault.choice, { type: "new_copy", start: { type: "current" } });

  assert.equal(placeInEffect("app", saved, known(false)).gone, false);
  assert.equal(placeInEffect("app", saved, undefined).gone, false, "nobody knows yet");
  assert.equal(placeInEffect("app", saved, known(false, ["main"])).gone, true);
  const made = { ...saved, copying: { key: "c".repeat(32), at: 0, made: "c3" } };
  assert.equal(placeInEffect("app", made, known(false, ["main"])).gone, false, "its copy is there");
  const full = Array.from({ length: 256 }, (_, at) => `b${at}`);
  assert.equal(placeInEffect("app", saved, known(false, full)).gone, false, "the list is cut");
});

test("a prepared copy counts for a default branch only while a message in it is in doubt", () => {
  const choice: PlaceChoice = { type: "new_copy", start: { type: "remote_default" } };
  const copying = { key: "c".repeat(32), at: 0, from: "origin/main", made: "c3" };
  const row = { project: "app", choice, copying };
  assert.equal(placeInEffect("app", row, undefined).label, "Copy of the default branch");
  const doubts = [{ key: "d".repeat(32), request: "", said: "" }];
  assert.equal(placeInEffect("app", { ...row, doubts }, undefined).label, "Copy of origin/main");
  // This project has no default branch any more.
  assert.equal(placeInEffect("app", row, known(false)).gone, true);
  assert.equal(placeInEffect("app", { ...row, doubts }, known(false)).gone, false);
});
