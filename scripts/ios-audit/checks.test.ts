import assert from "node:assert/strict";
import test from "node:test";
import {
  diffCaptures,
  evaluateLayout,
  parseSnapshotEnvelope,
  renderDiffReport,
  renderMarkdownReport,
  type AuditCapture,
  type Snapshot,
} from "./checks.ts";

const BUNDLE = "org.crowbaros.crowbar.dev";

function baseSnapshot(nodes: Snapshot["nodes"], keyboard?: Snapshot["keyboard"]): Snapshot {
  return {
    appBundleId: BUNDLE,
    viewport: { width: 393, height: 852 },
    nodes,
    keyboard,
  };
}

test("evaluateLayout passes a clean screen with properly spaced 44pt+ controls", () => {
  const checks = evaluateLayout(
    baseSnapshot([
      { index: 0, kind: "application", rect: { x: 0, y: 0, width: 393, height: 852 } },
      {
        index: 1,
        parentIndex: 0,
        kind: "button",
        label: "Send",
        hittable: true,
        rect: { x: 280, y: 760, width: 96, height: 44 },
      },
      {
        index: 2,
        parentIndex: 0,
        kind: "text-field",
        label: "Reply",
        hittable: true,
        editable: true,
        rect: { x: 16, y: 760, width: 256, height: 44 },
      },
    ]),
    BUNDLE,
  );
  assert.deepEqual(
    checks.filter((c) => !c.pass),
    [],
  );
});

test("evaluateLayout flags clipped fixed chrome, overlapping siblings, keyboard cover, and small touch targets", () => {
  const checks = evaluateLayout(
    baseSnapshot(
      [
        { index: 0, kind: "application", rect: { x: 0, y: 0, width: 393, height: 852 } },
        {
          index: 1,
          parentIndex: 0,
          kind: "button",
          label: "Clipped",
          hittable: true,
          rect: { x: 360, y: 100, width: 80, height: 44 },
        },
        {
          index: 2,
          parentIndex: 0,
          kind: "button",
          label: "Overlap A",
          hittable: true,
          rect: { x: 20, y: 200, width: 120, height: 44 },
        },
        {
          index: 3,
          parentIndex: 0,
          kind: "button",
          label: "Overlap B",
          hittable: true,
          rect: { x: 40, y: 205, width: 120, height: 44 },
        },
        {
          index: 4,
          parentIndex: 0,
          kind: "button",
          label: "Tiny",
          hittable: true,
          rect: { x: 20, y: 300, width: 28, height: 28 },
        },
        {
          index: 5,
          parentIndex: 0,
          kind: "text-field",
          label: "Hidden Input",
          hittable: true,
          editable: true,
          rect: { x: 16, y: 700, width: 360, height: 44 },
        },
      ],
      { kind: "software", rect: { x: 0, y: 540, width: 393, height: 312 } },
    ),
    BUNDLE,
  );

  const failedNames = checks.filter((c) => !c.pass).map((c) => c.name);
  assert.deepEqual(failedNames, [
    "no fixed control clipped by viewport edge",
    "no overlapping sibling controls",
    "no input under keyboard",
    "interactive targets meet 44pt minimum",
  ]);
});

test("evaluateLayout ignores clipped controls inside scroll areas and detects error screens", () => {
  const checks = evaluateLayout(
    baseSnapshot([
      { index: 0, kind: "application", rect: { x: 0, y: 0, width: 393, height: 852 } },
      {
        index: 1,
        parentIndex: 0,
        kind: "scroll-area",
        rect: { x: 0, y: 88, width: 393, height: 700 },
      },
      {
        index: 2,
        parentIndex: 1,
        kind: "button",
        label: "Scrolled Row",
        hittable: true,
        rect: { x: 16, y: 830, width: 361, height: 48 },
      },
      {
        index: 3,
        parentIndex: 0,
        kind: "text",
        label: "Render Error: boom",
        rect: { x: 16, y: 200, width: 360, height: 40 },
      },
    ]),
    BUNDLE,
  );

  const failedNames = checks.filter((c) => !c.pass).map((c) => c.name);
  assert.deepEqual(failedNames, ["no error screen"]);
});

test("evaluateLayout ignores iOS software keyboard keys and scroll-edge-clipped targets", () => {
  const checks = evaluateLayout(
    baseSnapshot(
      [
        { index: 0, kind: "application", rect: { x: 0, y: 0, width: 393, height: 852 } },
        {
          index: 1,
          parentIndex: 0,
          kind: "scroll-area",
          rect: { x: 0, y: 88, width: 393, height: 420 },
        },
        {
          index: 2,
          parentIndex: 1,
          kind: "text-field",
          label: "Partially scrolled input",
          hittable: true,
          editable: true,
          rect: { x: 16, y: 498, width: 361, height: 10 },
        },
        {
          index: 3,
          parentIndex: 0,
          kind: "keyboard",
          rect: { x: 0, y: 540, width: 393, height: 312 },
        },
        {
          index: 4,
          parentIndex: 3,
          kind: "key",
          label: "q",
          hittable: true,
          rect: { x: 5, y: 567, width: 38, height: 54 },
        },
      ],
      { kind: "software", rect: { x: 0, y: 540, width: 393, height: 312 } },
    ),
    BUNDLE,
  );
  assert.deepEqual(
    checks.filter((c) => !c.pass),
    [],
  );
});

test("diffCaptures identifies regressions and fixes and renders markdown reports", () => {
  const before: AuditCapture = {
    screen: "composer-dark",
    viewport: { width: 393, height: 852 },
    checks: [
      {
        name: "no input under keyboard",
        pass: false,
        detail: '"Reply" at 16,700 360×44',
        boxes: [],
      },
      { name: "interactive targets meet 44pt minimum", pass: true, detail: "none", boxes: [] },
    ],
    findings: [],
  };
  const after: AuditCapture = {
    screen: "composer-dark",
    viewport: { width: 393, height: 852 },
    checks: [
      { name: "no input under keyboard", pass: true, detail: "none", boxes: [] },
      {
        name: "interactive targets meet 44pt minimum",
        pass: false,
        detail: '"Stop" at 16,500 30×30',
        boxes: [],
      },
    ],
    findings: [],
  };

  const diff = diffCaptures(before, after);
  assert.equal(diff.regressions.length, 1);
  assert.equal(diff.fixed.length, 1);
  assert.match(renderDiffReport([diff]), /REGRESSION/);
  assert.match(renderDiffReport([diff]), /FIXED/);
  assert.match(renderMarkdownReport([after]), /FAIL/);
});

test("parseSnapshotEnvelope unwraps agent-device JSON envelopes", () => {
  const snapshot = parseSnapshotEnvelope(
    JSON.stringify({
      success: true,
      data: {
        appBundleId: BUNDLE,
        nodes: [{ index: 0, rect: { x: 0, y: 0, width: 430, height: 932 } }],
      },
    }),
  );
  assert.deepEqual(snapshot.viewport, { width: 430, height: 932 });
  assert.equal(snapshot.appBundleId, BUNDLE);
});
