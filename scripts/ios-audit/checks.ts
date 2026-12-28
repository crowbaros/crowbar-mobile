type Rect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type SnapshotNode = {
  readonly index: number;
  readonly parentIndex?: number;
  readonly ref?: string;
  readonly kind?: string;
  readonly type?: string;
  readonly role?: string;
  readonly label?: string;
  readonly identifier?: string;
  readonly rect?: Rect;
  readonly hittable?: boolean;
  readonly editable?: boolean;
  readonly keyboardOwned?: boolean;
  readonly bundleId?: string;
  readonly systemBar?: string;
};

export type Snapshot = {
  readonly nodes: readonly SnapshotNode[];
  readonly viewport: { readonly width: number; readonly height: number };
  readonly appBundleId?: string;
  readonly keyboard?: { readonly kind?: string; readonly rect?: Rect };
};

export type AuditFinding = {
  readonly ref?: string;
  readonly kind: string;
  readonly severity?: string;
  readonly role?: string;
  readonly label?: string;
  readonly identifier?: string;
  readonly rect?: Rect;
  readonly detail?: string;
};

export type LayoutCheck = {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
  readonly boxes: readonly OverlayBox[];
};

export type OverlayBox = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tag: string;
  readonly color: string;
};

export type AuditCapture = {
  readonly screen: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly checks: readonly LayoutCheck[];
  readonly findings: readonly AuditFinding[];
};

export type ScreenDiff = {
  readonly screen: string;
  readonly beforeFailures: number;
  readonly afterFailures: number;
  readonly regressions: readonly string[];
  readonly fixed: readonly string[];
  readonly unchanged: readonly string[];
};

const NOT_CONTROLS = new Set([
  "application",
  "navigation-bar",
  "text",
  "image",
  "scroll-area",
  "other",
  "toolbar",
  "tab-bar",
  "activity-indicator",
  "keyboard",
  "StaticText",
  "Other",
  "ScrollView",
  "Image",
]);

const ERROR_TEXT =
  /\b(Render Error|Uncaught Error|Unhandled JS Exception|Syntax Error|RedBox|Unable to resolve module)\b/i;

const MIN_TOUCH_PT = 44;
const RED = "#ef4444";
const AMBER = "#d97706";

function area(rect: Rect): number {
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}

function intersection(a: Rect, b: Rect): number {
  return (
    Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  );
}

function describeRect(rect: Rect | undefined): string {
  return rect
    ? `${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}×${Math.round(rect.height)}`
    : "absent";
}

function nodeName(node: SnapshotNode): string {
  return node.label || node.identifier || node.type || node.kind || "unlabelled";
}

function appOwned(node: SnapshotNode, snapshot: Snapshot): boolean {
  return (
    !node.systemBar &&
    (node.bundleId === undefined ||
      snapshot.appBundleId === undefined ||
      node.bundleId === snapshot.appBundleId)
  );
}

function isKeyboardKey(node: SnapshotNode, snapshot: Snapshot, kbRect?: Rect): boolean {
  if (node.keyboardOwned === true) return true;
  if (ancestors(node, snapshot).some((p) => p.kind === "keyboard" || p.type === "Keyboard")) {
    return true;
  }
  if (kbRect && node.rect && intersection(node.rect, kbRect) > area(node.rect) * 0.9) {
    return node.kind !== "text-field" && node.editable !== true;
  }
  return false;
}

function isScrollEdgeClipped(node: SnapshotNode, snapshot: Snapshot): boolean {
  const rect = node.rect;
  if (!rect) return false;
  const scrollParent = ancestors(node, snapshot).find(
    (p) => (p.kind === "scroll-area" || p.type === "ScrollView") && p.rect,
  );
  if (!scrollParent?.rect) return false;
  const s = scrollParent.rect;
  const tol = 8;
  return (
    Math.abs(rect.y - s.y) <= tol ||
    Math.abs(rect.y + rect.height - (s.y + s.height)) <= tol ||
    Math.abs(rect.x - s.x) <= tol ||
    Math.abs(rect.x + rect.width - (s.x + s.width)) <= tol
  );
}

function isControl(node: SnapshotNode, snapshot: Snapshot, kbRect?: Rect): boolean {
  const kind = node.kind ?? node.type ?? "";
  return (
    node.hittable === true &&
    node.rect !== undefined &&
    area(node.rect) > 0 &&
    !NOT_CONTROLS.has(kind) &&
    !isKeyboardKey(node, snapshot, kbRect) &&
    appOwned(node, snapshot)
  );
}

function ancestors(node: SnapshotNode, snapshot: Snapshot): SnapshotNode[] {
  const byIndex = new Map(snapshot.nodes.map((candidate) => [candidate.index, candidate]));
  const chain: SnapshotNode[] = [];
  for (let parent = node.parentIndex; parent !== undefined;) {
    const next = byIndex.get(parent);
    if (!next || chain.includes(next)) break;
    chain.push(next);
    parent = next.parentIndex;
  }
  return chain;
}

function keyboardRect(snapshot: Snapshot): Rect | undefined {
  if (snapshot.keyboard?.rect) return snapshot.keyboard.rect;
  return snapshot.nodes.find((node) => node.type === "Keyboard" || node.kind === "keyboard")?.rect;
}

function isNativeSwitchNoise(node: SnapshotNode): boolean {
  const kind = (node.kind ?? node.type ?? node.role ?? "").toLowerCase();
  return kind.includes("switch") && (node.rect?.height ?? 0) >= 24 && (node.rect?.width ?? 0) >= 48;
}

function boxFor(node: SnapshotNode, tag: string, color: string): OverlayBox {
  const rect = node.rect!;
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, tag, color };
}

export function evaluateLayout(snapshot: Snapshot, bundleId: string): LayoutCheck[] {
  const viewport: Rect = { x: 0, y: 0, ...snapshot.viewport };
  const keyboard = keyboardRect(snapshot);
  const controls = snapshot.nodes.filter((node) => isControl(node, snapshot, keyboard));
  const errors = snapshot.nodes.filter((node) => ERROR_TEXT.test(node.label ?? ""));

  const clipped = controls.filter((node) => {
    const visible = intersection(node.rect!, viewport);
    if (visible === 0 || visible >= area(node.rect!) * 0.98) return false;
    return !ancestors(node, snapshot).some(
      (parent) => parent.kind === "scroll-area" || parent.type === "ScrollView",
    );
  });

  const siblings = controls.filter(
    (node) => !ancestors(node, snapshot).some((parent) => parent.kind === "tab-bar"),
  );
  const stackedDetails: string[] = [];
  const stackedBoxes: OverlayBox[] = [];
  for (const [index, a] of siblings.entries()) {
    for (const b of siblings.slice(index + 1)) {
      if (a.parentIndex !== b.parentIndex) continue;
      const shared = intersection(a.rect!, b.rect!);
      if (shared < Math.min(area(a.rect!), area(b.rect!)) * 0.25) continue;
      const same =
        describeRect(a.rect) === describeRect(b.rect) &&
        (!a.label || !b.label || a.label === b.label);
      if (!same) {
        stackedDetails.push(`"${nodeName(a)}" and "${nodeName(b)}"`);
        stackedBoxes.push(boxFor(a, "overlap", RED), boxFor(b, "overlap", RED));
      }
    }
  }

  const bars = snapshot.nodes.filter((node) => node.systemBar && node.rect);
  const underBars = controls.filter((node) =>
    bars.some((bar) => intersection(node.rect!, bar.rect!) > area(node.rect!) * 0.3),
  );

  const coveredInputs = keyboard
    ? snapshot.nodes.filter(
        (node) =>
          (node.kind === "text-field" || node.editable === true) &&
          node.rect &&
          appOwned(node, snapshot) &&
          intersection(node.rect, keyboard) > area(node.rect) * 0.3,
      )
    : [];

  const smallTargets = controls.filter((node) => {
    if (isNativeSwitchNoise(node) || isScrollEdgeClipped(node, snapshot)) return false;
    const rect = node.rect!;
    const visible = intersection(rect, viewport);
    if (visible < area(rect) * 0.98) return false;
    return rect.width < MIN_TOUCH_PT - 0.5 || rect.height < MIN_TOUCH_PT - 0.5;
  });

  const formatList = (nodes: readonly SnapshotNode[]) =>
    nodes.map((node) => `"${nodeName(node)}" at ${describeRect(node.rect)}`).join(", ");

  return [
    {
      name: "app in front",
      pass: snapshot.appBundleId === undefined || snapshot.appBundleId === bundleId,
      detail: snapshot.appBundleId ?? "unknown",
      boxes: [],
    },
    {
      name: "no error screen",
      pass: errors.length === 0,
      detail: errors.map(nodeName).join(", ") || "none",
      boxes: errors.filter((n) => n.rect).map((n) => boxFor(n, "error", RED)),
    },
    {
      name: "no fixed control clipped by viewport edge",
      pass: clipped.length === 0,
      detail: formatList(clipped) || "none",
      boxes: clipped.map((n) => boxFor(n, "clipped", RED)),
    },
    {
      name: "no overlapping sibling controls",
      pass: stackedDetails.length === 0,
      detail: stackedDetails.join("; ") || "none",
      boxes: stackedBoxes,
    },
    {
      name: "no control under system bar",
      pass: underBars.length === 0,
      detail: formatList(underBars) || "none",
      boxes: underBars.map((n) => boxFor(n, "system-bar", RED)),
    },
    {
      name: "no input under keyboard",
      pass: coveredInputs.length === 0,
      detail: keyboard ? formatList(coveredInputs) || "none" : "no keyboard",
      boxes: coveredInputs.map((n) => boxFor(n, "keyboard", RED)),
    },
    {
      name: "interactive targets meet 44pt minimum",
      pass: smallTargets.length === 0,
      detail: formatList(smallTargets) || "none",
      boxes: smallTargets.map((n) =>
        boxFor(n, `${Math.round(n.rect!.width)}×${Math.round(n.rect!.height)}`, AMBER),
      ),
    },
  ];
}

function captureFailureKeys(capture: AuditCapture): string[] {
  const keys: string[] = [];
  for (const c of capture.checks) {
    if (!c.pass) keys.push(`layout:${c.name} (${c.detail})`);
  }
  for (const f of capture.findings) {
    keys.push(`a11y:${f.kind}:${f.label ?? f.identifier ?? f.role ?? "node"}`);
  }
  return keys;
}

export function diffCaptures(before: AuditCapture, after: AuditCapture): ScreenDiff {
  const beforeKeys = captureFailureKeys(before);
  const afterKeys = captureFailureKeys(after);
  const beforeSet = new Set(beforeKeys);
  const afterSet = new Set(afterKeys);

  return {
    screen: after.screen,
    beforeFailures: beforeKeys.length,
    afterFailures: afterKeys.length,
    regressions: afterKeys.filter((k) => !beforeSet.has(k)),
    fixed: beforeKeys.filter((k) => !afterSet.has(k)),
    unchanged: afterKeys.filter((k) => beforeSet.has(k)),
  };
}

export function collectOverlayBoxes(capture: AuditCapture): OverlayBox[] {
  const boxes: OverlayBox[] = [];
  for (const c of capture.checks) {
    boxes.push(...c.boxes);
  }
  for (const f of capture.findings) {
    if (f.rect) {
      boxes.push({
        x: f.rect.x,
        y: f.rect.y,
        width: f.rect.width,
        height: f.rect.height,
        tag: f.kind,
        color: AMBER,
      });
    }
  }
  return boxes;
}

export function renderMarkdownReport(captures: readonly AuditCapture[]): string {
  const lines = [
    "# Crowbar iOS Layout & Accessibility Audit",
    "",
    "| Screen | Viewport | Layout Checks | A11y Findings | Status |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const c of captures) {
    const failed = c.checks.filter((item) => !item.pass);
    const status = failed.length === 0 && c.findings.length === 0 ? "PASS" : "FAIL";
    lines.push(
      `| ${c.screen} | ${c.viewport.width}×${c.viewport.height} | ${c.checks.length - failed.length}/${c.checks.length} | ${c.findings.length} | ${status} |`,
    );
  }
  for (const c of captures) {
    const failed = c.checks.filter((item) => !item.pass);
    if (failed.length === 0 && c.findings.length === 0) continue;
    lines.push("", `## ${c.screen}`);
    for (const item of failed) {
      lines.push(`- **FAIL** ${item.name}: ${item.detail}`);
    }
    for (const finding of c.findings) {
      lines.push(
        `- **A11Y** ${finding.kind} (${finding.label ?? finding.identifier ?? finding.role ?? "node"}) ${describeRect(finding.rect)}`,
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function renderDiffReport(diffs: readonly ScreenDiff[]): string {
  const lines = [
    "# Crowbar iOS Audit Comparison",
    "",
    "| Screen | Before | After | Regressions | Fixed |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const d of diffs) {
    lines.push(
      `| ${d.screen} | ${d.beforeFailures} | ${d.afterFailures} | ${d.regressions.length} | ${d.fixed.length} |`,
    );
  }
  for (const d of diffs) {
    if (d.regressions.length === 0 && d.fixed.length === 0) continue;
    lines.push("", `## ${d.screen}`);
    for (const reg of d.regressions) lines.push(`- **REGRESSION** ${reg}`);
    for (const fix of d.fixed) lines.push(`- **FIXED** ${fix}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function parseSnapshotEnvelope(raw: string): Snapshot {
  const parsed = JSON.parse(raw) as {
    success?: boolean;
    error?: { message?: string; hint?: string };
    data?: Record<string, unknown>;
    nodes?: SnapshotNode[];
    viewport?: { width: number; height: number };
    appBundleId?: string;
    keyboard?: { kind?: string; rect?: Rect };
  };
  if (parsed.success === false) {
    throw new Error(parsed.error?.message ?? "agent-device snapshot failed");
  }
  const data = (parsed.data ?? parsed) as {
    nodes?: SnapshotNode[];
    viewport?: { width: number; height: number };
    appBundleId?: string;
    keyboard?: { kind?: string; rect?: Rect };
  };
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  const rootRect = nodes[0]?.rect;
  const viewport =
    data.viewport && data.viewport.width > 0 && data.viewport.height > 0
      ? data.viewport
      : rootRect && rootRect.width > 0 && rootRect.height > 0
        ? { width: rootRect.width, height: rootRect.height }
        : { width: 393, height: 852 };
  return {
    nodes,
    viewport,
    appBundleId: data.appBundleId,
    keyboard: data.keyboard,
  };
}

export function parseAuditEnvelope(raw: string): AuditFinding[] {
  const parsed = JSON.parse(raw) as {
    success?: boolean;
    data?: { findings?: AuditFinding[] };
    findings?: AuditFinding[];
  };
  if (parsed.success === false) return [];
  const findings = parsed.data?.findings ?? parsed.findings;
  return Array.isArray(findings) ? findings : [];
}
