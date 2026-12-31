import assert from "node:assert/strict";
import test from "node:test";
import {
  assertAnyPreviewMarker,
  assertPreviewSheetLoaded,
  assertSafeScreenName,
  diffCaptures,
  evaluateLayout,
  failedCapture,
  keyboardRect,
  parseAuditEnvelope,
  parseSnapshotEnvelope,
  renderDiffReport,
  renderMarkdownReport,
  withoutKeyboard,
  withoutScrollClipped,
  type AuditCapture,
  type AuditFinding,
  type Snapshot,
} from "./checks.ts";

const BUNDLE = "org.crowbaros.crowbar.dev";
type Node = Snapshot["nodes"][number];
type Rect = NonNullable<Node["rect"]>;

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

test("what a floating sidebar covers doesn't overlap it, but every other overlap counts", () => {
  type Placed = Omit<Node, "index" | "parentIndex">;
  const control = (label: string, x: number, width: number): Placed => ({
    kind: "button",
    label,
    hittable: true,
    rect: { x, y: 1134, width, height: 44 },
  });
  const bar = (width: number): Placed => ({
    kind: "navigation-bar",
    rect: { x: 0, y: 32, width, height: 54 },
  });
  const toolbar: Placed = {
    kind: "toolbar",
    label: "Toolbar",
    rect: { x: 0, y: 0, width: 834, height: 1210 },
  };
  const overlaps = (...nodes: Placed[]) =>
    evaluateLayout(
      {
        ...baseSnapshot([
          { index: 0, kind: "application", label: "Crowbar Dev" },
          ...nodes.map((node, at) => ({ ...node, index: at + 1, parentIndex: 0 })),
        ]),
        viewport: { width: 834, height: 1210 },
      },
      BUNDLE,
    ).find(({ name }) => name === "no overlapping sibling controls")?.detail;

  const composer = [control("Model", 121, 120), control("Reply", 241, 472)];
  const undo = control("Undo", 219, 60);
  assert.equal(overlaps(bar(834), ...composer, toolbar, undo, bar(300)), "none");
  // Two of one column, also where one sticks out from the sidebar or lies wholly under it.
  assert.equal(
    overlaps(bar(834), ...composer, toolbar, control("Wide", 230, 100), undo, bar(300)),
    '"Wide" and "Undo"',
  );
  assert.equal(
    overlaps(bar(834), ...composer, control("Attach", 200, 80), toolbar, bar(300)),
    '"Model" and "Attach"; "Reply" and "Attach"',
  );
  // Without a sidebar, or with one beside the conversation, which iOS lists first.
  const both = '"Model" and "Undo"; "Reply" and "Undo"';
  assert.equal(overlaps(bar(834), ...composer, toolbar, undo), both);
  assert.equal(overlaps(bar(300), ...composer, toolbar, undo, bar(834)), both);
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

test("only what is in the keyboard's own window is left out, and never a control of the app", () => {
  const screen = { x: 0, y: 0, width: 393, height: 852 };
  const small = { kind: "button", hittable: true };
  // A raw snapshot can have an application of its own around the keyboard instead.
  for (const holder of ["window", "application"]) {
    const raw = baseSnapshot([
      { index: 0, kind: "application", label: "Crowbar Dev", rect: screen },
      { index: 1, parentIndex: 0, kind: holder, rect: screen },
      {
        index: 2,
        parentIndex: 1,
        kind: "other",
        rect: { x: 0, y: 496, width: 393, height: 356 },
      },
      {
        index: 3,
        parentIndex: 2,
        kind: "keyboard",
        rect: { x: 0, y: 540, width: 393, height: 312 },
      },
      {
        ...small,
        index: 4,
        parentIndex: 2,
        label: "More",
        rect: { x: 20, y: 508, width: 46, height: 24 },
      },
      {
        ...small,
        index: 7,
        parentIndex: 0,
        label: "Behind",
        rect: { x: 100, y: 500, width: 32, height: 32 },
      },
      {
        ...small,
        index: 5,
        parentIndex: 0,
        label: "Tiny",
        rect: { x: 20, y: 400, width: 46, height: 24 },
      },
      {
        ...small,
        index: 6,
        parentIndex: 0,
        label: "Send",
        rect: { x: 300, y: 600, width: 60, height: 44 },
      },
    ]);
    assert.deepEqual(
      evaluateLayout(raw, BUNDLE)
        .filter((c) => !c.pass)
        .flatMap((c) => c.keys),
      ["keyboard:Behind", "keyboard:Send", "small-target:Behind", "small-target:Tiny"],
    );
    const keys = { x: 0, y: 540, width: 393, height: 312 };
    assert.equal(keyboardRect({ ...raw, keyboard: { rect: keys } })?.y, 496, "with its bar");
    const findings = [4, 5, 7].map((index): AuditFinding => {
      const { label, rect } = raw.nodes.find((node) => node.index === index)!;
      return { kind: "small-target", role: "button", label, rect } as AuditFinding;
    });
    assert.deepEqual(
      withoutKeyboard(findings, raw).map((f) => f.label),
      ["Tiny", "Behind"],
    );
  }
});

test("the iPad's undo keys belong to the keyboard, and the same button in a bar of the app doesn't", () => {
  const small = (role: string) =>
    evaluateLayout(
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
          role,
          rect: { x: 0, y: 485, width: 185, height: 49 },
        },
        {
          index: 2,
          parentIndex: 1,
          kind: "button",
          label: "undo",
          hittable: true,
          rect: { x: 28, y: 485, width: 22, height: 49 },
        },
      ]),
      BUNDLE,
    ).flatMap((c) => (c.pass ? [] : c.keys));
  assert.deepEqual(small("TUISystemInputAssistantView"), []);
  assert.deepEqual(small("RCTViewComponentView"), ["small-target:undo"]);
});

test("in a native table, only a line of a diff may be smaller than what can be pressed", () => {
  const inTable = (height: number, identifier = "diff-line") =>
    evaluateLayout(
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
          kind: "table",
          hittable: true,
          rect: { x: 0, y: 88, width: 393, height: 700 },
        },
        {
          index: 2,
          parentIndex: 1,
          kind: "cell",
          identifier,
          label: "Line 1",
          hittable: true,
          rect: { x: 0, y: 300, width: 393, height: 19 },
        },
        {
          index: 3,
          parentIndex: 1,
          kind: "button",
          label: "a.ts",
          hittable: true,
          rect: { x: 0, y: 400, width: 393, height },
        },
        {
          index: 4,
          parentIndex: 1,
          kind: "button",
          label: "b.ts",
          hittable: true,
          rect: { x: 0, y: 768, width: 393, height: 20 },
        },
      ]),
      BUNDLE,
    ).filter((c) => !c.pass);
  assert.deepEqual(inTable(48), [], "the last one is only cut by the table's edge");
  for (const [height, identifier] of [
    [30, "diff-line"],
    [48, "another-row"],
  ] as const)
    assert.deepEqual(
      inTable(height, identifier).map((c) => c.name),
      ["interactive targets meet 44pt minimum"],
    );
});

test("a control past the side or the top of the screen is not excused by a list that is too large", () => {
  const list = { x: -30, y: -30, width: 480, height: 700 };
  const excused = (whole: Rect, shown: Rect) =>
    withoutScrollClipped(
      [{ kind: "small-target", role: "button", label: "Stop", rect: shown }],
      baseSnapshot([
        { index: 0, kind: "scroll-area", rect: list },
        { index: 1, parentIndex: 0, kind: "button", label: "Stop", rect: whole },
      ]),
    ).clippedByScrolling.length;
  const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  assert.equal(excused(rect(371, 300, 44, 44), rect(371, 300, 22, 44)), 0, "right");
  assert.equal(excused(rect(-22, 300, 44, 44), rect(0, 300, 22, 44)), 0, "left");
  assert.equal(excused(rect(100, -22, 44, 44), rect(100, 0, 44, 22)), 0, "top");
});

test("text that XCTest repeats inside a text view is left out only while that view stands for it", () => {
  const inner = {
    kind: "text-view",
    hittable: true,
    rect: { x: 26, y: 110, width: 180, height: 24 },
  };
  const outer = {
    kind: "text-view",
    hittable: true,
    value: "First line\nSecond line",
    rect: { x: 16, y: 100, width: 200, height: 44 },
  };
  const small = (around: Partial<Node>, within: Partial<Node>) =>
    evaluateLayout(
      baseSnapshot([
        {
          index: 0,
          kind: "application",
          label: "Crowbar Dev",
          rect: { x: 0, y: 0, width: 393, height: 852 },
        },
        { ...outer, ...around, index: 1, parentIndex: 0 },
        { ...inner, ...within, index: 2, parentIndex: 1 },
      ]),
      BUNDLE,
    ).flatMap((c) => (c.pass ? [] : c.keys)).length;
  const height = (value: number) => ({ rect: { ...outer.rect, height: value } });
  assert.equal(small({}, {}), 0, "without a text of its own");
  assert.equal(small({}, { label: outer.value }), 0, "with all of the text");
  assert.equal(small({}, { label: "Second line" }), 0, "with one line of it");
  assert.equal(small({}, { label: "Reply" }), 1, "with another text");
  assert.equal(small({}, { kind: "link", label: "Second line" }), 1, "a link");
  assert.equal(small({ rect: undefined }, {}), 1, "around it nothing to measure");
  assert.equal(small({ hittable: false }, {}), 1, "around it nothing to press");
  assert.equal(small({}, { rect: { ...inner.rect, x: 120 } }), 1, "sticking out");
  assert.equal(small(height(34), {}), 1, "in a text view that is small itself");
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

test("a small target is excused only where the edge of its scroll area hides the rest of it", () => {
  const page = { x: 0, y: 124, width: 402, height: 750 };
  const row = { x: 16, y: 400, width: 370, height: 20 };
  const footer = { x: 16, y: 600, width: 370, height: 28 };
  // [label, what the audit measures, the whole frame, parent]
  const cases = [
    ["Under the header", [124, 15], [95, 44], 1],
    ["Below the edge", [864, 10], [864, 44], 1],
    ["In a sheet that goes on below the screen", [860, 14], [860, 44], 5],
    ["Small, and under the header", [124, 15], [111, 28], 1],
    ["Barely small, and all of it in sight", [300, 43.6], [300, 43.6], 1],
    ["Cut in the middle of the page", [300, 20], [300, 44], 1],
    ["Cut by a fixed row", [400, 20], [400, 44], 2],
    ["Cut in a pinned footer", [608, 20], [608, 50], 4],
    ["Outside the scroll area", [124, 15], [95, 44], 0],
  ] as const;
  const findings = cases.map(([label, [y, height]]): AuditFinding => ({
    kind: "small-target",
    role: "button",
    label,
    rect: { x: 16, y, width: 44, height },
  }));
  const others: AuditFinding[] = [
    { ...findings[0]!, kind: "missing-name" },
    { ...findings[0]!, label: "Not in the snapshot" },
  ];
  const nodes: Snapshot["nodes"] = [
    { index: 0, kind: "application", rect: { x: 0, y: 0, width: 402, height: 874 } },
    { index: 1, parentIndex: 0, kind: "scroll-area", rect: page },
    { index: 2, parentIndex: 1, kind: "other", rect: row },
    { index: 3, parentIndex: 0, kind: "other", identifier: "prompt-footer", rect: footer },
    { index: 4, parentIndex: 3, kind: "scroll-area", rect: footer },
    { index: 5, parentIndex: 0, kind: "scroll-area", rect: { ...page, height: 900 } },
    ...cases.map(([label, , [y, height], parentIndex], i) => ({
      index: i + 6,
      parentIndex,
      kind: "button",
      label,
      rect: { x: 16, y, width: 44, height },
    })),
  ];
  const { findings: counted, clippedByScrolling } = withoutScrollClipped([...findings, ...others], {
    ...baseSnapshot(nodes),
    viewport: { width: 402, height: 874 },
  });
  assert.deepEqual(clippedByScrolling, findings.slice(0, 3));
  assert.deepEqual(counted, [...findings.slice(3), ...others]);

  const capture = { screen: "stream", viewport: { width: 402, height: 874 }, checks: [] };
  const report = renderMarkdownReport([{ ...capture, findings: [], clippedByScrolling }]);
  assert.match(report, /\| 0 \| PASS \|/);
  assert.match(report, /clipped by scrolling \(Under the header\)/);
});

test("a scene that could not be captured fails the report and every comparison", () => {
  const good = { ...failedCapture("busy-light", ""), checks: [] };
  const failed = failedCapture("busy-light", "Command failed:\n  wait stable");
  const finding = { kind: "small-target", label: "Send" };
  assert.match(
    renderMarkdownReport([failed]),
    /FAIL\*\* scene captured: Command failed: wait stable/,
  );
  for (const before of [good, failed, { ...good, findings: [finding] }]) {
    const { regressions, fixed } = diffCaptures(before, failed);
    assert.deepEqual({ regressions, fixed }, { regressions: ["layout:not-captured"], fixed: [] });
  }
  assert.deepEqual(diffCaptures(failed, good).fixed, ["layout:not-captured"]);
});

test("a sheet scene needs the sheet itself, with something that only a loaded one has", () => {
  const sheet = { title: "Settings", shows: "Sample desktop" };
  const screen = (identifier: string, label: string) =>
    baseSnapshot([
      { index: 0, kind: "application", label: "Crowbar Dev" },
      { index: 1, parentIndex: 0, kind: "navigation-bar", identifier },
      { index: 2, parentIndex: 1, kind: "button", label: "Settings", identifier: "Settings" },
      { index: 3, parentIndex: 0, kind: "button", label },
    ]);
  assert.doesNotThrow(() => assertPreviewSheetLoaded(screen("Settings", "Sample desktop"), sheet));
  assert.throws(
    () => assertPreviewSheetLoaded(screen("Threads", "Sample desktop"), sheet),
    /"Settings" sheet/,
  );
  assert.throws(
    () => assertPreviewSheetLoaded(screen("Settings", "Done"), sheet),
    /"Sample desktop"/,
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
