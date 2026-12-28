import assert from "node:assert/strict";
import test from "node:test";
import { scenarios, type ScenarioDriver } from "./scenarios.ts";
import { previewMarkerId, type Snapshot } from "../ios-audit/checks.ts";

const BUNDLE = "org.crowbaros.crowbar.dev";

function inertSnapshot(scene: string, theme: string, withMarker = true): Snapshot {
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
      ...(withMarker
        ? [
            {
              index: 99,
              parentIndex: 0,
              kind: "other",
              identifier: previewMarkerId(scene, theme),
              rect: { x: 0, y: 0, width: 390, height: 844 },
            },
          ]
        : []),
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
  let active = { scene: "threads", theme: "light" };
  const inertDriver: ScenarioDriver = {
    openScene(scene, theme) {
      active = { scene, theme };
    },
    snapshot: () => inertSnapshot(active.scene, active.theme, true),
    press() {},
    waitForText() {},
    waitForAbsent() {},
  };

  for (const id of [
    "threads-filter",
    "composer-keyboard",
    "stream-stop",
    "prompts-permission",
    "prompts-question",
    "catalog-themes",
  ]) {
    const scenario = scenarios.find((s) => s.id === id);
    assert.ok(scenario, `expected scenario ${id}`);
    assert.throws(
      () => scenario.run(inertDriver),
      `expected scenario "${id}" to fail when taps do nothing`,
    );
  }
});

test("stream-stop fails if Stop disappears naturally without a stopped state", () => {
  let calls = 0;
  const naturalFinishDriver: ScenarioDriver = {
    openScene() {},
    snapshot() {
      calls++;
      const base = inertSnapshot("stream", "light", true);
      if (calls === 1) return base;
      return {
        ...base,
        nodes: base.nodes.filter((n) => n.label !== "Stop"),
      };
    },
    press() {},
    waitForText() {},
    waitForAbsent() {},
  };
  const streamStop = scenarios.find((s) => s.id === "stream-stop")!;
  assert.throws(() => streamStop.run(naturalFinishDriver), /stopped/i);
});

test("scenarios refuse to press anything when preview scene marker is missing", () => {
  let pressed = 0;
  const nonPreviewDriver: ScenarioDriver = {
    openScene() {},
    snapshot: () => inertSnapshot("permission", "dark", false),
    press() {
      pressed++;
    },
    waitForText() {},
    waitForAbsent() {},
  };
  const permission = scenarios.find((s) => s.id === "prompts-permission")!;
  assert.throws(() => permission.run(nonPreviewDriver), /crowbar-preview:permission:dark/);
  assert.equal(pressed, 0);
});

test("scenarios refuse follow-up presses when preview marker disappears mid-flow", () => {
  let calls = 0;
  let pressed = 0;
  const disappearingMarkerDriver: ScenarioDriver = {
    openScene() {},
    snapshot() {
      calls++;
      return inertSnapshot("question", "light", calls === 1);
    },
    press() {
      pressed++;
    },
    waitForText() {},
    waitForAbsent() {},
  };
  const question = scenarios.find((s) => s.id === "prompts-question")!;
  assert.throws(() => question.run(disappearingMarkerDriver), /crowbar-preview:question:light/);
  assert.equal(pressed, 1);
});

test("offline-and-reconnecting checks the editable draft field value", () => {
  const makeDriver = (draftValue: string, editable = true): ScenarioDriver => {
    let scene = "offline";
    let theme: "light" | "dark" = "light";
    return {
      openScene(nextScene, nextTheme) {
        scene = nextScene;
        theme = nextTheme;
      },
      snapshot() {
        const marker = {
          index: 99,
          parentIndex: 0,
          kind: "other",
          identifier: previewMarkerId(scene, theme),
          rect: { x: 0, y: 0, width: 390, height: 844 },
        };
        if (scene === "offline") {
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
              marker,
              {
                index: 1,
                parentIndex: 0,
                kind: "static-text",
                label: "Machine offline",
                rect: { x: 16, y: 80, width: 200, height: 24 },
              },
              {
                index: 2,
                parentIndex: 0,
                kind: "static-text",
                label: "Check the route card when useful offline",
                rect: { x: 16, y: 120, width: 320, height: 40 },
              },
              {
                index: 3,
                parentIndex: 0,
                kind: "text-view",
                label: "Draft saved on this device",
                value: draftValue,
                editable,
                hittable: true,
                rect: { x: 16, y: 700, width: 320, height: 48 },
              },
            ],
          };
        }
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
            marker,
            {
              index: 1,
              parentIndex: 0,
              kind: "static-text",
              label: "Sample desktop · Live",
              rect: { x: 16, y: 80, width: 240, height: 24 },
            },
          ],
        };
      },
      press() {},
      waitForText() {},
      waitForAbsent() {},
    };
  };

  const scenario = scenarios.find((s) => s.id === "offline-and-reconnecting")!;
  assert.throws(() => scenario.run(makeDriver("")), /offline-draft-text/);
  assert.throws(
    () => scenario.run(makeDriver("Keep the station names on one line.", false)),
    /offline-draft-text/,
  );
  assert.doesNotThrow(() => scenario.run(makeDriver("Keep the station names on one line.")));
});
