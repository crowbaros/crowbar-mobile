import assert from "node:assert/strict";
import test from "node:test";
import {
  assertAnyPreviewMarker,
  assertPreviewSheetLoaded,
  assertSafeScreenName,
  diffCaptures,
  evaluateLayout,
  failedCapture,
  parseAuditEnvelope,
  parseSnapshotEnvelope,
  renderDiffReport,
  renderMarkdownReport,
  withoutScrollClipped,
  type AuditCapture,
  type AuditFinding,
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
      {
        index: 0,
        kind: "application",
        label: "Crowbar Dev",
        rect: { x: 0, y: 0, width: 393, height: 852 },
      },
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

test("evaluateLayout flags clipped chrome, overlap, covered Send button, and small touch targets", () => {
  const checks = evaluateLayout(
    baseSnapshot(
      [
        {
          index: 0,
          kind: "application",
          label: "Crowbar Dev",
          rect: { x: 0, y: 0, width: 393, height: 852 },
        },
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
          kind: "button",
          label: "Hidden Send",
          hittable: false,
          rect: { x: 280, y: 700, width: 96, height: 44 },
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
    "no interactive control under keyboard",
    "interactive targets meet 44pt minimum",
  ]);
});

test("evaluateLayout flags undersized full-width scroll rows while ignoring genuinely scroll-edge-clipped inputs and keyboard keys", () => {
  const clean = evaluateLayout(
    baseSnapshot(
      [
        {
          index: 0,
          kind: "application",
          label: "Crowbar Dev",
          rect: { x: 0, y: 0, width: 393, height: 852 },
        },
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
          label: "Bottom edge clipped",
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
    clean.filter((c) => !c.pass),
    [],
  );

  const undersizedRow = evaluateLayout(
    baseSnapshot([
      {
        index: 0,
        kind: "application",
        label: "Crowbar Dev",
        rect: { x: 0, y: 0, width: 393, height: 852 },
      },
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
        label: "FullWidthTinyRow",
        hittable: true,
        rect: { x: 0, y: 300, width: 393, height: 24 },
      },
    ]),
    BUNDLE,
  );
  assert.deepEqual(
    undersizedRow.filter((c) => !c.pass).map((c) => c.name),
    ["interactive targets meet 44pt minimum"],
  );
});

test("diffCaptures compares stable keys with occurrence counts without coordinate churn", () => {
  const before: AuditCapture = {
    screen: "composer-dark",
    viewport: { width: 393, height: 852 },
    checks: [
      {
        name: "interactive targets meet 44pt minimum",
        pass: false,
        detail: '"BtnA" at 16,300 30×30, "BtnB" at 16,400 30×30',
        keys: ["small-target:BtnA", "small-target:BtnB"],
        boxes: [],
      },
    ],
    findings: [{ kind: "native", auditType: "contrast", label: "Hint" }],
  };
  const after: AuditCapture = {
    screen: "composer-dark",
    viewport: { width: 393, height: 852 },
    checks: [
      {
        name: "interactive targets meet 44pt minimum",
        pass: false,
        detail: '"BtnA" at 16,301 30×30',
        keys: ["small-target:BtnA"],
        boxes: [],
      },
    ],
    findings: [
      { kind: "native", auditType: "contrast", label: "Hint" },
      { kind: "native", auditType: "contrast", label: "Hint" },
    ],
  };

  const diff = diffCaptures(before, after);
  assert.deepEqual(diff.fixed, ["layout:small-target:BtnB"]);
  assert.deepEqual(diff.regressions, ["a11y:native:contrast:Hint"]);
  assert.match(renderDiffReport([diff]), /REGRESSION/);
  assert.match(renderDiffReport([diff]), /FIXED/);
  assert.match(renderMarkdownReport([after]), /FAIL/);
});

test("parseSnapshotEnvelope and parseAuditEnvelope fail closed on empty, truncated, or error envelopes", () => {
  assert.throws(() => parseSnapshotEnvelope("{}"), /no accessibility nodes/);
  assert.throws(
    () =>
      parseSnapshotEnvelope(
        JSON.stringify({
          success: true,
          data: {
            truncated: true,
            nodes: [{ index: 0, kind: "application", label: "Crowbar Dev" }],
          },
        }),
      ),
    /truncated/,
  );
  assert.throws(
    () => parseAuditEnvelope('{"success":false,"error":{"message":"blocked"}}'),
    /blocked/,
  );
  assert.throws(() => parseAuditEnvelope('{"success":true,"data":{}}'), /missing findings/);

  const audit = parseAuditEnvelope(
    JSON.stringify({
      success: true,
      data: { findings: [], limitations: ["simulator contrast unavailable"] },
    }),
  );
  assert.deepEqual(audit, { findings: [], limitations: ["simulator contrast unavailable"] });
});

test("only a control that its scroll area says is partly scrolled away is excused from the 44pt minimum", () => {
  const at = (label: string, y: number, height: number, width = 44): AuditFinding => ({
    kind: "small-target",
    role: "button",
    label,
    rect: { x: 16, y, width, height },
  });
  const findings = [
    at("Copy above", 124, 15),
    at("Copy below", 770, 10),
    at("Narrow as well", 124, 15, 20),
    at("Small inside", 300, 28),
    at("Small in a bar", 124, 30),
    { ...at("Copy above", 124, 15), kind: "missing-name" },
    at("Not in the snapshot", 124, 15),
  ];
  const audit = (hidden: { hiddenContentAbove?: boolean; hiddenContentBelow?: boolean }) =>
    withoutScrollClipped(
      findings,
      baseSnapshot([
        { index: 0, kind: "application", rect: { x: 0, y: 0, width: 402, height: 874 } },
        {
          index: 1,
          parentIndex: 0,
          kind: "scroll-area",
          rect: { x: 16, y: 124, width: 370, height: 656 },
          ...hidden,
        },
        ...findings.slice(0, 5).map(({ label, rect }, i) => ({
          index: i + 2,
          parentIndex: label === "Small in a bar" ? 0 : 1,
          kind: "button",
          label,
          rect,
        })),
      ]),
    );
  const scrolled = audit({ hiddenContentAbove: true, hiddenContentBelow: true });
  assert.deepEqual(scrolled.clippedByScrolling, findings.slice(0, 2));
  assert.deepEqual(scrolled.findings, findings.slice(2));
  assert.deepEqual(audit({ hiddenContentBelow: true }).clippedByScrolling, [findings[1]]);
  assert.deepEqual(audit({}).findings, findings, "at rest, what is small is small");

  const capture = { screen: "stream", viewport: { width: 402, height: 874 }, checks: [] };
  const report = renderMarkdownReport([
    { ...capture, findings: [], clippedByScrolling: scrolled.clippedByScrolling },
  ]);
  assert.match(report, /\| 0 \| PASS \|/);
  assert.match(report, /clipped by scrolling \(Copy above\)/);
});

test("a scene that could not be captured fails the report and a comparison", () => {
  const good = { ...failedCapture("busy-light", ""), checks: [] };
  const failed = failedCapture("busy-light", "Command failed:\n  wait stable");
  assert.match(
    renderMarkdownReport([failed]),
    /FAIL\*\* scene captured: Command failed: wait stable/,
  );
  assert.deepEqual(diffCaptures(good, failed).regressions, ["layout:not-captured"]);
});

test("a sheet scene needs the sheet itself, not a control that shares its title", () => {
  const screen = (identifier: string) =>
    baseSnapshot([
      { index: 0, kind: "application", label: "Crowbar Dev" },
      { index: 1, parentIndex: 0, kind: "navigation-bar", identifier },
      { index: 2, parentIndex: 1, kind: "button", label: "Settings", identifier: "Settings" },
    ]);
  assert.doesNotThrow(() => assertPreviewSheetLoaded(screen("Settings"), "settings", "Settings"));
  assert.throws(
    () => assertPreviewSheetLoaded(screen("Threads"), "settings", "Settings"),
    /"Settings" sheet/,
  );
});

test("assertAnyPreviewMarker requires a recognized scene and light/dark theme", () => {
  const withMarker = (identifier: string) =>
    baseSnapshot([
      {
        index: 0,
        kind: "application",
        label: "Crowbar Dev",
        rect: { x: 0, y: 0, width: 393, height: 852 },
      },
      {
        index: 1,
        parentIndex: 0,
        kind: "other",
        identifier,
        rect: { x: 0, y: 0, width: 393, height: 852 },
      },
    ]);

  assert.throws(() => assertAnyPreviewMarker(withMarker("crowbar-preview:"), ["threads"]));
  assert.throws(() =>
    assertAnyPreviewMarker(withMarker("crowbar-preview:unknown:light"), ["threads"]),
  );
  assert.throws(() =>
    assertAnyPreviewMarker(withMarker("crowbar-preview:threads:sepia"), ["threads"]),
  );
  for (const marker of ["crowbar-preview:threads:light", "crowbar-preview:threads:light:held"])
    assert.doesNotThrow(() => assertAnyPreviewMarker(withMarker(marker), ["threads"]));
});

test("assertSafeScreenName rejects path traversal and accepts plain screen names", () => {
  assert.throws(() => assertSafeScreenName("../baseline"), /Invalid screen name/);
  assert.throws(() => assertSafeScreenName("nested/screen"), /Invalid screen name/);
  assert.throws(() => assertSafeScreenName(".."), /Invalid screen name/);
  assert.throws(() => assertSafeScreenName(""), /Invalid screen name/);
  assert.throws(() => assertSafeScreenName(".hidden"), /Invalid screen name/);
  assert.doesNotThrow(() => assertSafeScreenName("composer-dark"));
  assert.doesNotThrow(() => assertSafeScreenName("screen_1.2"));
});
