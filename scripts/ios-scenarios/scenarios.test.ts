import assert from "node:assert/strict";
import test from "node:test";
import { scenarios, type ScenarioDriver } from "./scenarios.ts";
import type { Snapshot } from "../ios-audit/checks.ts";

const BUNDLE = "org.crowbaros.crowbar.dev";

function inertSnapshot(): Snapshot {
  return {
    appBundleId: BUNDLE,
    viewport: { width: 390, height: 844 },
    nodes: [
      {
        index: 0,
        kind: "application",
        label: "Crowbar Dev",
        rect: { x: 0, y: 0, width: 390, height: 844 },
      },
      {
        index: 1,
        parentIndex: 0,
        ref: "e1",
        kind: "button",
        label: "✓ Current",
        selected: true,
        hittable: true,
        rect: { x: 16, y: 120, width: 110, height: 44 },
      },
      {
        index: 2,
        parentIndex: 0,
        ref: "e2",
        kind: "button",
        label: "Archived",
        selected: false,
        hittable: true,
        rect: { x: 140, y: 120, width: 110, height: 44 },
      },
      {
        index: 3,
        parentIndex: 0,
        ref: "e3",
        kind: "text-field",
        label: "Reply",
        editable: true,
        hittable: true,
        rect: { x: 16, y: 700, width: 250, height: 44 },
      },
      {
        index: 4,
        parentIndex: 0,
        ref: "e4",
        kind: "button",
        label: "Send",
        hittable: true,
        rect: { x: 280, y: 700, width: 90, height: 44 },
      },
      {
        index: 5,
        parentIndex: 0,
        ref: "e5",
        kind: "button",
        label: "Stop",
        hittable: true,
        rect: { x: 16, y: 200, width: 90, height: 44 },
      },
      {
        index: 6,
        parentIndex: 0,
        ref: "e6",
        kind: "button",
        label: "Allow once",
        hittable: true,
        rect: { x: 16, y: 260, width: 120, height: 44 },
      },
      {
        index: 7,
        parentIndex: 0,
        ref: "e7",
        kind: "button",
        label: "Compact map",
        hittable: true,
        rect: { x: 16, y: 320, width: 150, height: 44 },
      },
      {
        index: 8,
        parentIndex: 0,
        ref: "e8",
        kind: "button",
        label: "Submit answer",
        hittable: true,
        rect: { x: 16, y: 380, width: 150, height: 44 },
      },
      {
        index: 9,
        parentIndex: 0,
        ref: "e9",
        kind: "button",
        label: "✓ Light",
        selected: true,
        hittable: true,
        rect: { x: 16, y: 440, width: 90, height: 44 },
      },
      {
        index: 10,
        parentIndex: 0,
        ref: "e10",
        kind: "button",
        label: "Dark",
        selected: false,
        hittable: true,
        rect: { x: 120, y: 440, width: 90, height: 44 },
      },
    ],
  };
}

test("every interactive scenario fails against an inert driver that ignores taps", () => {
  const inertDriver: ScenarioDriver = {
    openScene() {},
    snapshot: inertSnapshot,
    press() {},
    waitForText() {},
    waitForAbsent() {},
  };

  const interactiveIds = [
    "threads-filter",
    "composer-keyboard",
    "stream-stop",
    "prompts-permission",
    "prompts-question",
    "catalog-themes",
  ];

  for (const id of interactiveIds) {
    const scenario = scenarios.find((s) => s.id === id);
    assert.ok(scenario, `expected scenario ${id}`);
    assert.throws(
      () => scenario.run(inertDriver),
      `expected scenario "${id}" to fail when taps do nothing`,
    );
  }
});
