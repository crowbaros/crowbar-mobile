import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createAgentDeviceDriver,
  NotThePreviewError,
  scenarios,
  type ScenarioDriver,
} from "./scenarios.ts";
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
        rect: { x: 16, y: 100, width: 110, height: 44 },
      },
      {
        index: 2,
        parentIndex: 0,
        ref: "e2",
        kind: "button",
        label: "Archived",
        selected: false,
        hittable: true,
        rect: { x: 140, y: 100, width: 110, height: 44 },
      },
      {
        index: 3,
        parentIndex: 0,
        ref: "e3",
        kind: "text-field",
        label: "Reply",
        value:
          "Keep the station names on one line.\nCan you also try a version with larger departure times?",
        editable: true,
        hittable: true,
        rect: { x: 16, y: 740, width: 250, height: 44 },
      },
      {
        index: 4,
        parentIndex: 0,
        ref: "e4",
        kind: "button",
        label: "Send",
        hittable: true,
        rect: { x: 280, y: 740, width: 90, height: 44 },
      },
      {
        index: 9,
        parentIndex: 0,
        ref: "e9",
        kind: "other",
        label: "Working",
        rect: { x: 16, y: 690, width: 100, height: 44 },
      },
      {
        index: 10,
        parentIndex: 0,
        ref: "e10",
        kind: "button",
        label: "Stop turn",
        hittable: true,
        rect: { x: 116, y: 690, width: 80, height: 44 },
      },
      {
        index: 5,
        parentIndex: 0,
        ref: "e5",
        kind: "button",
        label: "Stop",
        hittable: true,
        rect: { x: 16, y: 150, width: 90, height: 44 },
      },
      {
        index: 6,
        parentIndex: 0,
        ref: "e6",
        kind: "button",
        label: "Allow once",
        hittable: true,
        rect: { x: 120, y: 150, width: 120, height: 44 },
      },
      {
        index: 7,
        parentIndex: 0,
        ref: "e7",
        kind: "button",
        label: "Transit lines",
        hittable: true,
        rect: { x: 16, y: 200, width: 150, height: 44 },
      },
      {
        index: 8,
        parentIndex: 0,
        ref: "e8",
        kind: "button",
        label: "Submit answer",
        hittable: true,
        rect: { x: 180, y: 200, width: 150, height: 44 },
      },
      {
        index: 9,
        parentIndex: 0,
        ref: "e9",
        kind: "button",
        label: "✓ Light",
        selected: true,
        hittable: true,
        rect: { x: 16, y: 250, width: 90, height: 44 },
      },
      {
        index: 10,
        parentIndex: 0,
        ref: "e10",
        kind: "button",
        label: "Dark",
        selected: false,
        hittable: true,
        rect: { x: 120, y: 250, width: 90, height: 44 },
      },
      {
        index: 11,
        parentIndex: 0,
        ref: "e11",
        kind: "text-view",
        label: "Steer this turn",
        editable: true,
        hittable: true,
        rect: { x: 16, y: 300, width: 240, height: 44 },
      },
      {
        index: 12,
        parentIndex: 0,
        ref: "e12",
        kind: "button",
        label: "Steer",
        hittable: true,
        rect: { x: 270, y: 300, width: 90, height: 44 },
      },
      {
        index: 13,
        parentIndex: 0,
        ref: "e13",
        kind: "button",
        label: "Back",
        hittable: true,
        rect: { x: 16, y: 50, width: 60, height: 44 },
      },
      {
        index: 14,
        parentIndex: 0,
        ref: "e14",
        kind: "static-text",
        label: "Private request",
        rect: { x: 16, y: 355, width: 200, height: 24 },
      },
      {
        index: 15,
        parentIndex: 0,
        ref: "e15",
        kind: "text-field",
        label: "Sample value",
        editable: true,
        hittable: true,
        rect: { x: 16, y: 390, width: 320, height: 44 },
      },
      {
        index: 16,
        parentIndex: 0,
        ref: "e16",
        kind: "button",
        label: "Send privately",
        enabled: false,
        hittable: true,
        rect: { x: 16, y: 440, width: 150, height: 44 },
      },
      {
        index: 17,
        parentIndex: 0,
        ref: "e17",
        kind: "button",
        label: "Checked the route card",
        hittable: true,
        rect: { x: 16, y: 490, width: 320, height: 44 },
      },
      {
        index: 18,
        parentIndex: 0,
        ref: "e18",
        kind: "button",
        label: "Model and access, Codex, GPT-6.3, High, Workspace write",
        hittable: true,
        rect: { x: 16, y: 540, width: 120, height: 44 },
      },
      {
        index: 19,
        parentIndex: 0,
        ref: "e19",
        kind: "button",
        label: "Compare two walking routes, Working, GPT-6.3",
        hittable: true,
        rect: { x: 16, y: 600, width: 358, height: 64 },
      },
      {
        index: 20,
        parentIndex: 0,
        kind: "scroll-area",
        rect: { x: 0, y: 680, width: 390, height: 60 },
        hiddenContentAbove: true,
      },
      {
        index: 21,
        parentIndex: 20,
        kind: "text",
        label: "Check the route card at larger text sizes.",
        rect: { x: 16, y: 690, width: 300, height: 20 },
      },
      {
        index: 22,
        parentIndex: 20,
        kind: "text",
        label: "Put the next departure above the route map.",
        rect: { x: 16, y: 710, width: 300, height: 20 },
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
    longPress() {},
    fill() {},
    scroll() {},
    scrollTo() {},
    swipe() {},
    waitForText() {},
    waitForSelector() {},
    waitForAbsent() {},
    rotate: () => {},
    startClean() {},
    clipboard: () => "",
  };

  for (const id of [
    "threads-filter",
    "search-messages",
    "search-offline",
    "composer-keyboard",
    "commands-autocomplete",
    "stream-stop",
    "activity-take-back",
    "activity-stop-one",
    "prompts-permission",
    "prompts-question",
    "prompts-collapse",
    "prompts-queue",
    "prompts-private-retry",
    "catalog-themes",
    "stream-steer",
    "draft-persistence",
    "prompts-private",
    "thread-paging-and-disclosure",
    "failure-retry",
    "failure-choose-model",
    "interrupted-confirm",
    "work-burst-and-paged-output",
    "thread-composer-menu",
    "suggestion-take",
    "thread-access-change",
    "composer-attachments",
    "quote-into-message",
    "copy-whole-text",
    "threads-swipe-archive",
    "thread-delete",
    "thread-fork",
    "thread-finish-title",
    "project-action-run",
    "project-notes-read",
    "thread-rotate",
    "changes-review",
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
        nodes: base.nodes.filter((n) => !/^(Stop|Stop turn|Working)$/.test(n.label ?? "")),
      };
    },
    press() {},
    longPress() {},
    fill() {},
    scroll() {},
    scrollTo() {},
    swipe() {},
    waitForText() {},
    waitForSelector() {},
    waitForAbsent() {},
    rotate: () => {},
    startClean() {},
    clipboard: () => "",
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
    longPress() {},
    fill() {},
    scroll() {},
    scrollTo() {},
    swipe() {},
    waitForText() {},
    waitForSelector() {},
    waitForAbsent() {},
    rotate: () => {},
    startClean() {},
    clipboard: () => "",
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
    longPress() {},
    fill() {},
    scroll() {},
    scrollTo() {},
    swipe() {},
    waitForText() {},
    waitForSelector() {},
    waitForAbsent() {},
    rotate: () => {},
    startClean() {},
    clipboard: () => "",
  };
  const question = scenarios.find((s) => s.id === "prompts-question")!;
  assert.throws(() => question.run(disappearingMarkerDriver), /crowbar-preview:question:light/);
  assert.equal(pressed, 1);
});

test("thread-rotate stands the device upright again and keeps its first error", () => {
  let side = "portrait";
  let scrolled = 0;
  const driver = {
    openScene() {},
    scroll() {
      scrolled += 20;
    },
    rotate(to: string) {
      side = to;
    },
    snapshot() {
      const shown = inertSnapshot("thread", "light", side === "portrait");
      const nodes = shown.nodes.map((node) =>
        node.rect && node.kind === "text"
          ? { ...node, rect: { ...node.rect, y: node.rect.y + scrolled } }
          : node,
      );
      return { ...shown, nodes };
    },
  } as unknown as ScenarioDriver;
  const rotate = scenarios.find((s) => s.id === "thread-rotate")!;
  assert.throws(() => rotate.run(driver), /crowbar-preview:thread:light/);
  assert.equal(side, "portrait");
});

test("an alert is closed only while the sample is up behind it", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crowbar-scenarios-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const calls = (withMarker: boolean) => {
    const [bin, log, screen] = ["driver", "log", "screen"].map((name) => path.join(dir, name));
    fs.writeFileSync(log!, "");
    fs.writeFileSync(screen!, JSON.stringify(inertSnapshot("threads", "light", withMarker)));
    fs.writeFileSync(
      bin!,
      `#!/bin/sh\necho "$*" >> '${log}'\ncase "$1 $2" in\n"alert get") echo "Discard draft?";;\nsnapshot*) cat '${screen}';;\nesac\n`,
      { mode: 0o755 },
    );
    const driver = createAgentDeviceDriver(bin!, []);
    if (withMarker) driver.startClean(true);
    else assert.throws(() => driver.startClean(true), NotThePreviewError);
    return fs.readFileSync(log!, "utf8");
  };
  assert.match(calls(true), /^alert dismiss$/m);
  assert.doesNotMatch(calls(false), /alert/);
});

test("offline-and-reconnecting reconnects from the status menu and keeps the draft", () => {
  const makeDriver = (
    draftValue: string,
    editable = true,
    afterReconnect: "Live" | "Offline" = "Live",
    slowStatus: "Connecting" | "Live" = "Connecting",
  ): ScenarioDriver => {
    let scene = "offline";
    let menuOpen = false;
    let reconnected = false;
    let settled = false;
    let theme: "light" | "dark" = "light";
    return {
      openScene(nextScene, nextTheme) {
        scene = nextScene;
        theme = nextTheme;
        reconnected = settled = false;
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
                kind: "button",
                label: `Route card, Sample desktop, ${reconnected ? afterReconnect : "Offline"}`,
                ref: "status",
                rect: { x: 72, y: 47, width: 235, height: 44 },
              },
              ...(menuOpen
                ? [
                    {
                      index: 4,
                      parentIndex: 0,
                      kind: "button",
                      label: "Reconnect",
                      ref: "reconnect",
                      rect: { x: 72, y: 120, width: 235, height: 44 },
                    },
                  ]
                : []),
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
                label: reconnected ? "Reply" : "Draft saved on this device",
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
              label: `Threads, Sample desktop, ${settled ? "Live" : slowStatus}`,
              rect: { x: 16, y: 80, width: 240, height: 24 },
            },
          ],
        };
      },
      press(ref) {
        menuOpen = ref === "@status";
        if (ref === "@reconnect") reconnected = true;
      },
      longPress() {},
      fill() {},
      scroll() {},
      scrollTo() {},
      swipe() {},
      waitForText(pattern) {
        if (scene === "reconnecting" && pattern.endsWith("Live")) settled = true;
      },
      waitForSelector() {},
      waitForAbsent() {},
      rotate: () => {},
      startClean() {},
      clipboard: () => "",
    };
  };

  const scenario = scenarios.find((s) => s.id === "offline-and-reconnecting")!;
  assert.throws(() => scenario.run(makeDriver("")), /offline-draft-text/);
  assert.throws(
    () => scenario.run(makeDriver("Keep the station names on one line.", false)),
    /offline-draft-text/,
  );
  assert.throws(
    () => scenario.run(makeDriver("Keep the station names on one line.", true, "Offline")),
    /offline-recovered/,
  );
  assert.throws(
    () => scenario.run(makeDriver("Keep the station names on one line.", true, "Live", "Live")),
    /reconnecting/,
  );
  assert.doesNotThrow(() => scenario.run(makeDriver("Keep the station names on one line.")));
});

function scriptedDriver(snapshots: Snapshot[]): ScenarioDriver {
  let cursor = 0;
  return {
    openScene() {},
    snapshot() {
      const snap = snapshots[Math.min(cursor, snapshots.length - 1)]!;
      cursor++;
      return snap;
    },
    press() {},
    longPress() {},
    fill() {},
    scroll() {},
    scrollTo() {},
    swipe() {},
    waitForText() {},
    waitForSelector() {},
    waitForAbsent() {},
    rotate: () => {},
    startClean() {},
    clipboard: () => "",
  };
}

function makeSnapshot(scene: string, theme: string, nodes: Snapshot["nodes"]): Snapshot {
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
        index: 99,
        parentIndex: 0,
        kind: "other",
        identifier: previewMarkerId(scene, theme),
        rect: { x: 0, y: 0, width: 390, height: 844 },
      },
      ...nodes,
    ],
  };
}

test("stream-steer fails if steered text stays only in the editable composer", () => {
  const steer = scenarios.find((s) => s.id === "stream-steer")!;
  const initial = makeSnapshot("stream", "light", [
    {
      index: 1,
      parentIndex: 0,
      ref: "e1",
      kind: "text-view",
      label: "Steer this turn",
      editable: true,
      hittable: true,
      rect: { x: 16, y: 700, width: 240, height: 44 },
    },
    {
      index: 2,
      parentIndex: 0,
      ref: "e2",
      kind: "button",
      label: "Steer",
      hittable: true,
      rect: { x: 270, y: 700, width: 90, height: 44 },
    },
  ]);
  const stuckInComposer = makeSnapshot("stream", "light", [
    {
      index: 1,
      parentIndex: 0,
      kind: "static-text",
      label: "Steered",
      rect: { x: 16, y: 200, width: 100, height: 24 },
    },
    {
      index: 2,
      parentIndex: 0,
      ref: "e1",
      kind: "text-view",
      label: "Steer this turn",
      value: "Include the incline",
      editable: true,
      hittable: true,
      rect: { x: 16, y: 700, width: 240, height: 44 },
    },
  ]);
  assert.throws(
    () => steer.run(scriptedDriver([initial, initial, stuckInComposer])),
    /non-editable transcript node/i,
  );
  const missingComposer = makeSnapshot("stream", "light", [
    {
      index: 1,
      parentIndex: 0,
      kind: "static-text",
      label: "Steered",
      rect: { x: 16, y: 200, width: 100, height: 24 },
    },
    {
      index: 2,
      parentIndex: 0,
      kind: "static-text",
      label: "Include the incline",
      rect: { x: 16, y: 230, width: 240, height: 24 },
    },
  ]);
  assert.throws(
    () => steer.run(scriptedDriver([initial, initial, missingComposer])),
    /stream-steer-composer/,
  );
  const partialLeftover = makeSnapshot("stream", "light", [
    {
      index: 1,
      parentIndex: 0,
      kind: "static-text",
      label: "Steered",
      rect: { x: 16, y: 200, width: 100, height: 24 },
    },
    {
      index: 2,
      parentIndex: 0,
      kind: "static-text",
      label: "Include the incline",
      rect: { x: 16, y: 230, width: 240, height: 24 },
    },
    {
      index: 3,
      parentIndex: 0,
      ref: "e1",
      kind: "text-view",
      label: "Steer this turn",
      value: "Include the",
      editable: true,
      hittable: true,
      rect: { x: 16, y: 700, width: 240, height: 44 },
    },
  ]);
  assert.throws(
    () => steer.run(scriptedDriver([initial, initial, partialLeftover])),
    /composer input to clear/i,
  );
});

test("prompts-private fails open on missing enabled state, unmasked input, or surviving card", () => {
  const priv = scenarios.find((s) => s.id === "prompts-private")!;
  const baseNodes = (sendEnabled: boolean | undefined, fieldValue = "") =>
    makeSnapshot("private", "dark", [
      {
        index: 1,
        parentIndex: 0,
        kind: "static-text",
        label: "Private request",
        rect: { x: 16, y: 180, width: 200, height: 24 },
      },
      {
        index: 2,
        parentIndex: 0,
        ref: "e1",
        kind: "text-field",
        label: "Sample value",
        value: fieldValue,
        editable: true,
        hittable: true,
        rect: { x: 16, y: 240, width: 320, height: 44 },
      },
      {
        index: 3,
        parentIndex: 0,
        ref: "e2",
        kind: "button",
        label: "Send privately",
        ...(sendEnabled === undefined ? {} : { enabled: sendEnabled }),
        hittable: true,
        rect: { x: 180, y: 300, width: 160, height: 44 },
      },
    ]);

  assert.throws(() => priv.run(scriptedDriver([baseNodes(undefined)])), /enabled=false/i);
  assert.throws(
    () => priv.run(scriptedDriver([baseNodes(false), baseNodes(true, "sample-dummy-token")])),
    /private-masked-before-submit/,
  );
  const survivingCard = makeSnapshot("private", "dark", [
    {
      index: 1,
      parentIndex: 0,
      kind: "static-text",
      label: "Preview a private request",
      rect: { x: 80, y: 54, width: 230, height: 24 },
    },
    {
      index: 2,
      parentIndex: 0,
      kind: "static-text",
      label: "Private request",
      rect: { x: 16, y: 180, width: 200, height: 24 },
    },
    {
      index: 3,
      parentIndex: 0,
      kind: "text-view",
      label: "Reply",
      editable: true,
      hittable: true,
      rect: { x: 16, y: 740, width: 320, height: 44 },
    },
  ]);
  assert.throws(
    () => priv.run(scriptedDriver([baseNodes(false), baseNodes(true, "••••••"), survivingCard])),
    /private-resolved-card-cleared/,
  );
  const resolvedWithNavTitle = makeSnapshot("private", "dark", [
    {
      index: 1,
      parentIndex: 0,
      kind: "static-text",
      label: "Preview a private request",
      rect: { x: 80, y: 54, width: 230, height: 24 },
    },
    {
      index: 2,
      parentIndex: 0,
      kind: "text-view",
      label: "Reply",
      editable: true,
      hittable: true,
      rect: { x: 16, y: 740, width: 320, height: 44 },
    },
  ]);
  assert.doesNotThrow(() =>
    priv.run(scriptedDriver([baseNodes(false), baseNodes(true, "••••••"), resolvedWithNavTitle])),
  );
});

test("thread-paging-and-disclosure rejects a repeated read, an anchor jump and no-op Latest turn", () => {
  const paging = scenarios.find((s) => s.id === "thread-paging-and-disclosure")!;
  const disclosure = (theme: "light" | "dark", read = "Sample read 1") => {
    const screen = (...labels: string[]) =>
      makeSnapshot(
        "thread",
        theme,
        labels.map((label, i) => ({
          index: i + 1,
          parentIndex: 0,
          ref: `e${i + 1}`,
          kind: "button",
          label,
          hittable: true,
          rect: { x: 16, y: 120 + i * 60, width: 320, height: 44 },
        })),
      );
    const row = "Checked the route card";
    return [
      screen(row),
      screen(row, "Open in inspector", "Sample read 1"),
      screen("Close inspector", "Copy", read),
      screen(row, "Open in inspector", "Sample read 1"),
      screen(row),
    ];
  };
  const shared = [...disclosure("dark"), ...disclosure("light")];
  assert.throws(
    () => paging.run(scriptedDriver(disclosure("dark", "Sample read 2"))),
    /disclosure-inspector-shares-loaded-text/,
  );
  const atTop = makeSnapshot("thread", "light", [
    {
      index: 1,
      parentIndex: 0,
      ref: "e1",
      kind: "button",
      label: "Earlier turns",
      hittable: true,
      rect: { x: 120, y: 120, width: 150, height: 44 },
    },
    {
      index: 2,
      parentIndex: 0,
      kind: "static-text",
      label: "Can we keep this useful offline?",
      rect: { x: 16, y: 180, width: 320, height: 40 },
    },
  ]);
  const jumpedAnchor = makeSnapshot("thread", "light", [
    {
      index: 1,
      parentIndex: 0,
      kind: "static-text",
      label: "Can we keep this useful offline?",
      rect: { x: 16, y: 182, width: 320, height: 40 },
    },
    {
      index: 2,
      parentIndex: 0,
      ref: "e2",
      kind: "button",
      label: "Latest turn",
      hittable: true,
      rect: { x: 120, y: 660, width: 150, height: 44 },
    },
  ]);
  assert.throws(
    () => paging.run(scriptedDriver([...shared, atTop, jumpedAnchor])),
    /stay at y=180.*paging-first-page/,
  );

  const stableAnchor = makeSnapshot("thread", "light", [
    {
      index: 1,
      parentIndex: 0,
      kind: "static-text",
      label: "Can we keep this useful offline?",
      rect: { x: 16, y: 180.5, width: 320, height: 40 },
    },
    {
      index: 2,
      parentIndex: 0,
      ref: "e2",
      kind: "button",
      label: "Latest turn",
      hittable: true,
      rect: { x: 120, y: 660, width: 150, height: 44 },
    },
  ]);
  const secondAnchor = {
    index: 3,
    parentIndex: 0,
    kind: "static-text",
    label: "Show me an example for a transfer.",
    rect: { x: 16, y: 180, width: 320, height: 40 },
  };
  const atTopAgain = makeSnapshot("thread", "light", [atTop.nodes.at(-2)!, secondAnchor]);
  const stableAgain = makeSnapshot("thread", "light", [stableAnchor.nodes.at(-1)!, secondAnchor]);
  const olderTurnStillShowing = makeSnapshot("thread", "light", [
    {
      index: 1,
      parentIndex: 0,
      kind: "static-text",
      label: "What should riders see first?",
      rect: { x: 16, y: 160, width: 320, height: 40 },
    },
    {
      index: 2,
      parentIndex: 0,
      kind: "static-text",
      label: "Central Station → Lake Street",
      rect: { x: 16, y: 220, width: 320, height: 40 },
    },
    {
      index: 3,
      parentIndex: 0,
      ref: "e3",
      kind: "button",
      label: "Latest turn",
      hittable: true,
      rect: { x: 120, y: 660, width: 150, height: 44 },
    },
  ]);
  assert.throws(
    () =>
      paging.run(
        scriptedDriver([
          ...shared,
          atTop,
          stableAnchor,
          stableAnchor,
          atTopAgain,
          stableAgain,
          stableAgain,
          olderTurnStillShowing,
          olderTurnStillShowing,
        ]),
      ),
    /paging-latest-cleared/,
  );
});
