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
  readonly value?: string;
  readonly identifier?: string;
  readonly rect?: Rect;
  readonly hittable?: boolean;
  readonly enabled?: boolean;
  readonly editable?: boolean;
  readonly hiddenContentAbove?: boolean;
  readonly selected?: boolean;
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
  readonly auditType?: string;
  readonly description?: string;
  readonly severity?: string;
  readonly role?: string;
  readonly label?: string;
  readonly value?: string;
  readonly identifier?: string;
  readonly rect?: Rect;
};

export type LayoutCheck = {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
  readonly keys?: readonly string[];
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
  /** Controls that look small only because they are partly scrolled away. Not failures. */
  readonly clippedByScrolling?: readonly AuditFinding[];
  readonly limitations?: readonly string[];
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
  "window",
  "navigation-bar",
  "text",
  "image",
  "scroll-area",
  "table",
  "other",
  "toolbar",
  "tab-bar",
  "activity-indicator",
  "keyboard",
  "key",
  "StaticText",
  "Other",
  "ScrollView",
  "Image",
]);

const ERROR_TEXT =
  /\b(Render Error|Uncaught Error|Unhandled JS Exception|Syntax Error|RedBox|Unable to resolve module)\b/i;

const MIN_TOUCH_PT = 44;
const SCROLL_CLIP_TOLERANCE = 2;
/** Where a request pins its buttons. It is a scroll area, but one that must never cut them. */
const PINNED_FOOTER = "prompt-footer";
/** A line of a diff is a cell to UIKit, but it is text and can't be pressed. */
const DIFF_LINE = "diff-line";
const IOS_STATUS_BAR_GUARD_PT = 40;
const NOT_CAPTURED = "not-captured";
const RED = "#ef4444";
const AMBER = "#d97706";

function area(rect: Rect): number {
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}

function overlap(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y,
  };
}

function intersection(a: Rect, b: Rect): number {
  return area(overlap(a, b));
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

const isKeyboard = ({ kind, type }: SnapshotNode) => kind === "keyboard" || type === "Keyboard";

/** UIKit's class for the bar of undo keys and suggestions, which the iPad can list beside the keyboard. */
const KEYBOARD_BAR = "TUISystemInputAssistantView";

function isKeyboardKey(node: SnapshotNode, snapshot: Snapshot): boolean {
  if (node.keyboardOwned === true) return true;
  if (node.kind === "key" || node.type === "Key") return true;
  const within = [node, ...ancestors(node, snapshot)];
  if (within.some((n) => isKeyboard(n) || n.role === KEYBOARD_BAR)) return true;
  // The bar on top of the keyboard is beside it, in what both have to themselves: a window, or in a
  // raw snapshot an application within the app.
  const own = within.find(
    ({ kind, parentIndex }) =>
      kind === "window" || (kind === "application" && parentIndex !== undefined),
  );
  return snapshot.nodes.some(
    (other) => isKeyboard(other) && own && ancestors(other, snapshot).includes(own),
  );
}

const isTextView = ({ kind, type }: SnapshotNode) => kind === "text-view" || type === "TextView";

/**
 * XCTest reads the unfolded iPhone Duo, and lists the text in a text view, or each line of it, as
 * another text view without the padding around it. Only if the one around it takes the press, can be
 * measured and says the same is that all there is to measure.
 */
function repeatsTextView(node: SnapshotNode, snapshot: Snapshot): boolean {
  if (!isTextView(node) || !node.rect) return false;
  const around = ancestors(node, snapshot).find(isTextView);
  const whole = around?.value ?? around?.label;
  if (!whole || !around?.rect || around.hittable !== true) return false;
  if (intersection(node.rect, around.rect) < area(node.rect)) return false;
  const text = node.value ?? node.label;
  return !text || text === whole || whole.split("\n").includes(text);
}

function isInteractiveCandidate(node: SnapshotNode, snapshot: Snapshot): boolean {
  const kind = node.kind ?? node.type ?? "";
  if (!node.rect || area(node.rect) <= 0) return false;
  if (isKeyboardKey(node, snapshot) || !appOwned(node, snapshot)) return false;
  if (repeatsTextView(node, snapshot)) return false;
  if (node.editable === true || kind === "text-field") return true;
  if (kind === "cell" && node.identifier === DIFF_LINE) return false;
  return !NOT_CONTROLS.has(kind);
}

function isControl(node: SnapshotNode, snapshot: Snapshot): boolean {
  return node.hittable === true && isInteractiveCandidate(node, snapshot);
}

const isBar = ({ kind, type }: SnapshotNode) =>
  kind === "navigation-bar" || type === "NavigationBar";

/**
 * Where the sidebar begins in the list when it floats over the conversation, or else undefined. iOS
 * lists what it covers as if it could be pressed. The conversation comes first then, with the wider
 * bar, and ends with toolbars of UIKit's own. Beside the conversation, the sidebar comes first.
 */
function floatingSidebarStart({ nodes }: Snapshot): number | undefined {
  const bars = nodes.filter((node) => isBar(node) && Math.abs(node.rect?.x ?? NaN) <= 1);
  const sidebar = bars.find((bar, at) =>
    bars
      .slice(0, at)
      .some(
        ({ rect }) => Math.abs(rect!.y - bar.rect!.y) <= 1 && rect!.width > bar.rect!.width + 1,
      ),
  );
  if (!sidebar) return undefined;
  const ends = nodes
    .slice(0, nodes.indexOf(sidebar))
    .map(({ kind, rect }) => kind === "toolbar" && (rect?.width ?? 0) > sidebar.rect!.width + 1);
  return ends.includes(true) ? ends.lastIndexOf(true) + 1 : undefined;
}

function scrolls(node: SnapshotNode): boolean {
  return ["scroll-area", "table"].includes(node.kind ?? "") || node.type === "ScrollView";
}

function scrollAreaAround(node: SnapshotNode, snapshot: Snapshot): Rect | undefined {
  const parents = ancestors(node, snapshot);
  if (parents.some((p) => p.identifier === PINNED_FOOTER)) return undefined;
  return parents.find((p) => scrolls(p) && p.rect)?.rect;
}

function isUndersizedDueToScrollClip(node: SnapshotNode, snapshot: Snapshot): boolean {
  const rect = node.rect;
  if (!rect) return false;
  const s = scrollAreaAround(node, snapshot);
  if (!s) return false;
  const heightShort = rect.height < MIN_TOUCH_PT - 0.5;
  const widthShort = rect.width < MIN_TOUCH_PT - 0.5;

  const touchesVerticalEdge =
    Math.abs(rect.y - s.y) <= SCROLL_CLIP_TOLERANCE ||
    Math.abs(rect.y + rect.height - (s.y + s.height)) <= SCROLL_CLIP_TOLERANCE;
  const touchesHorizontalEdge =
    Math.abs(rect.x - s.x) <= SCROLL_CLIP_TOLERANCE ||
    Math.abs(rect.x + rect.width - (s.x + s.width)) <= SCROLL_CLIP_TOLERANCE;

  if (heightShort && !touchesVerticalEdge) return false;
  if (widthShort && !touchesHorizontalEdge) return false;
  return heightShort || widthShort;
}

function sameRect(a: Rect, b: Rect): boolean {
  return (["x", "y", "width", "height"] as const).every((k) => Math.abs(a[k] - b[k]) <= 1);
}

/**
 * Leaves out what is wrong with iOS's own keyboard. A finding names no owner, so it has to be about
 * exactly a piece of the keyboard, and not about a control of the app in the same place.
 */
export function withoutKeyboard(findings: readonly AuditFinding[], raw: Snapshot) {
  const keyboard = raw.nodes.filter((node) => node.rect && isKeyboardKey(node, raw));
  const app = raw.nodes.filter((node) => isInteractiveCandidate(node, raw));
  return findings.filter(({ rect, label }) => {
    const isAbout = (node: SnapshotNode) =>
      rect !== undefined && sameRect(node.rect!, rect) && (!label || node.label === label);
    return !keyboard.some(isAbout) || app.some(isAbout);
  });
}

function shortSide(rect: Rect): number {
  return Math.min(rect.width, rect.height);
}

/**
 * Sets apart the controls that are large enough but partly scrolled out of sight. The audit
 * measures what shows of a control, and a raw snapshot has its whole frame. Only if the edge of the
 * scroll area accounts for exactly that difference is it scrolling. Anything else still counts. The
 * scroll area of a sheet goes on below the screen, whose bottom then is the edge.
 */
export function withoutScrollClipped(findings: readonly AuditFinding[], raw: Snapshot) {
  const clipped = findings.filter(({ kind, role, label, rect }) => {
    // Without a name, the frame could be that of a row around the control.
    if (kind !== "small-target" || !rect || !label) return false;
    return raw.nodes.some((node) => {
      if (node.label !== label || !node.rect) return false;
      if (node.kind !== role && !(role === "text-field" && node.editable === true)) return false;
      const scrollArea = scrollAreaAround(node, raw);
      if (!scrollArea) return false;
      const inSight = {
        ...scrollArea,
        height: Math.min(scrollArea.height, raw.viewport.height - scrollArea.y),
      };
      const shown = overlap(node.rect, inSight);
      const whole = shortSide(node.rect);
      return whole >= MIN_TOUCH_PT - 0.5 && shortSide(shown) < whole - 0.5 && sameRect(shown, rect);
    });
  });
  return { findings: findings.filter((f) => !clipped.includes(f)), clippedByScrolling: clipped };
}

/** All that the keyboard covers, with the bar on top of the keys. */
export function keyboardRect(snapshot: Snapshot): Rect | undefined {
  const pieces = snapshot.nodes.flatMap((node) =>
    // Around its pieces is the keyboard's window, as large as the screen.
    node.rect &&
    area(node.rect) > 0 &&
    node.rect.height < snapshot.viewport.height * 0.9 &&
    isKeyboardKey(node, snapshot)
      ? [node.rect]
      : [],
  );
  if (snapshot.keyboard?.rect) pieces.push(snapshot.keyboard.rect);
  if (pieces.length === 0) return undefined;
  const x = Math.min(...pieces.map((r) => r.x));
  const y = Math.min(...pieces.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...pieces.map((r) => r.x + r.width)) - x,
    height: Math.max(...pieces.map((r) => r.y + r.height)) - y,
  };
}

function isNativeSwitchNoise(node: SnapshotNode): boolean {
  const kind = (node.kind ?? node.type ?? node.role ?? "").toLowerCase();
  return kind.includes("switch") && (node.rect?.height ?? 0) >= 24 && (node.rect?.width ?? 0) >= 48;
}

function boxFor(node: SnapshotNode, tag: string, color: string): OverlayBox {
  const rect = node.rect!;
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, tag, color };
}

function foregroundMatches(
  snapshot: Snapshot,
  bundleId: string,
): { pass: boolean; detail: string } {
  if (snapshot.nodes.length === 0) {
    return { pass: false, detail: "empty snapshot" };
  }
  if (snapshot.appBundleId !== undefined) {
    return {
      pass: snapshot.appBundleId === bundleId,
      detail: snapshot.appBundleId,
    };
  }
  const root = snapshot.nodes[0];
  const isAppRoot = root?.kind === "application" || root?.type === "Application";
  const label = root?.label ?? "";
  if (isAppRoot && /^Crowbar(?:\s+Dev)?$/i.test(label)) {
    return { pass: true, detail: label };
  }
  return { pass: false, detail: label || "unknown foreground app" };
}

export function evaluateLayout(snapshot: Snapshot, bundleId: string): LayoutCheck[] {
  const viewport: Rect = { x: 0, y: 0, ...snapshot.viewport };
  const keyboard = keyboardRect(snapshot);
  const controls = snapshot.nodes.filter((node) => isControl(node, snapshot));
  const interactive = snapshot.nodes.filter((node) => isInteractiveCandidate(node, snapshot));
  const errors = snapshot.nodes.filter((node) => ERROR_TEXT.test(node.label ?? ""));

  const clipped = controls.filter((node) => {
    const visible = intersection(node.rect!, viewport);
    if (visible === 0 || visible >= area(node.rect!) * 0.98) return false;
    return !ancestors(node, snapshot).some(scrolls);
  });

  const siblings = controls.filter(
    (node) => !ancestors(node, snapshot).some((parent) => parent.kind === "tab-bar"),
  );
  const sidebarStart = floatingSidebarStart(snapshot);
  const inSidebar = (node: SnapshotNode) =>
    sidebarStart !== undefined && snapshot.nodes.indexOf(node) >= sidebarStart;
  const stackedDetails: string[] = [];
  const stackedKeys: string[] = [];
  const stackedBoxes: OverlayBox[] = [];
  for (const [index, a] of siblings.entries()) {
    for (const b of siblings.slice(index + 1)) {
      if (a.parentIndex !== b.parentIndex || inSidebar(a) !== inSidebar(b)) continue;
      const shared = intersection(a.rect!, b.rect!);
      if (shared < Math.min(area(a.rect!), area(b.rect!)) * 0.25) continue;
      const same =
        describeRect(a.rect) === describeRect(b.rect) &&
        (!a.label || !b.label || a.label === b.label);
      if (!same) {
        const pair = [nodeName(a), nodeName(b)].sort().join(" & ");
        stackedDetails.push(`"${nodeName(a)}" and "${nodeName(b)}"`);
        stackedKeys.push(`overlap:${pair}`);
        stackedBoxes.push(boxFor(a, "overlap", RED), boxFor(b, "overlap", RED));
      }
    }
  }

  const bars = snapshot.nodes.filter((node) => node.systemBar && node.rect);
  const underBars =
    bars.length > 0
      ? controls.filter((node) =>
          bars.some((bar) => intersection(node.rect!, bar.rect!) > area(node.rect!) * 0.3),
        )
      : snapshot.viewport.height >= 600
        ? controls.filter(
            (node) =>
              node.rect!.y < IOS_STATUS_BAR_GUARD_PT &&
              !ancestors(node, snapshot).some(
                (p) => p.kind === "navigation-bar" || p.type === "NavigationBar" || scrolls(p),
              ),
          )
        : [];

  const coveredByKeyboard = keyboard
    ? interactive.filter((node) => {
        const rect = node.rect!;
        if (intersection(rect, viewport) === 0) return false;
        const inScroll = ancestors(node, snapshot).some(scrolls);
        if (inScroll && node.kind !== "text-field" && node.editable !== true) return false;
        return intersection(rect, keyboard) > area(rect) * 0.3;
      })
    : [];

  const smallTargets = controls.filter((node) => {
    if (isNativeSwitchNoise(node) || isUndersizedDueToScrollClip(node, snapshot)) return false;
    const rect = node.rect!;
    const visible = intersection(rect, viewport);
    if (visible < area(rect) * 0.98) return false;
    return rect.width < MIN_TOUCH_PT - 0.5 || rect.height < MIN_TOUCH_PT - 0.5;
  });

  const formatList = (nodes: readonly SnapshotNode[]) =>
    nodes.map((node) => `"${nodeName(node)}" at ${describeRect(node.rect)}`).join(", ");

  const fg = foregroundMatches(snapshot, bundleId);

  return [
    {
      name: "app in front",
      pass: fg.pass,
      detail: fg.detail,
      keys: fg.pass ? [] : [`foreground:${fg.detail}`],
      boxes: [],
    },
    {
      name: "no error screen",
      pass: errors.length === 0,
      detail: errors.map(nodeName).join(", ") || "none",
      keys: errors.map((n) => `error:${nodeName(n)}`),
      boxes: errors.filter((n) => n.rect).map((n) => boxFor(n, "error", RED)),
    },
    {
      name: "no fixed control clipped by viewport edge",
      pass: clipped.length === 0,
      detail: formatList(clipped) || "none",
      keys: clipped.map((n) => `clipped:${nodeName(n)}`),
      boxes: clipped.map((n) => boxFor(n, "clipped", RED)),
    },
    {
      name: "no overlapping sibling controls",
      pass: stackedDetails.length === 0,
      detail: stackedDetails.join("; ") || "none",
      keys: stackedKeys,
      boxes: stackedBoxes,
    },
    {
      name: "no control under system bar",
      pass: underBars.length === 0,
      detail: formatList(underBars) || "none",
      keys: underBars.map((n) => `system-bar:${nodeName(n)}`),
      boxes: underBars.map((n) => boxFor(n, "system-bar", RED)),
    },
    {
      name: "no interactive control under keyboard",
      pass: coveredByKeyboard.length === 0,
      detail: keyboard ? formatList(coveredByKeyboard) || "none" : "no keyboard",
      keys: coveredByKeyboard.map((n) => `keyboard:${nodeName(n)}`),
      boxes: coveredByKeyboard.map((n) => boxFor(n, "keyboard", RED)),
    },
    {
      name: "interactive targets meet 44pt minimum",
      pass: smallTargets.length === 0,
      detail: formatList(smallTargets) || "none",
      keys: smallTargets.map((n) => `small-target:${nodeName(n)}`),
      boxes: smallTargets.map((n) =>
        boxFor(n, `${Math.round(n.rect!.width)}×${Math.round(n.rect!.height)}`, AMBER),
      ),
    },
  ];
}

function captureFailureKeys(capture: AuditCapture): string[] {
  const keys: string[] = [];
  for (const c of capture.checks) {
    if (c.pass) continue;
    if (c.keys && c.keys.length > 0) {
      for (const k of c.keys) keys.push(`layout:${k}`);
    } else {
      keys.push(`layout:${c.name}`);
    }
  }
  for (const f of capture.findings) {
    const id = f.identifier || f.label || f.role || "node";
    const auditType = f.auditType ? `:${f.auditType}` : "";
    keys.push(`a11y:${f.kind}${auditType}:${id}`);
  }
  return keys;
}

function multisetCounts(items: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  return counts;
}

export function diffCaptures(before: AuditCapture, after: AuditCapture): ScreenDiff {
  const beforeKeys = captureFailureKeys(before);
  if (!wasCaptured(after)) {
    return {
      screen: after.screen,
      beforeFailures: beforeKeys.length,
      afterFailures: 1,
      regressions: [`layout:${NOT_CAPTURED}`],
      fixed: [],
      unchanged: [],
    };
  }
  const afterKeys = captureFailureKeys(after);
  const beforeCounts = multisetCounts(beforeKeys);
  const afterCounts = multisetCounts(afterKeys);

  const regressions: string[] = [];
  const fixed: string[] = [];
  const unchanged: string[] = [];

  const allKeys = new Set([...beforeCounts.keys(), ...afterCounts.keys()]);
  for (const key of [...allKeys].sort()) {
    const b = beforeCounts.get(key) ?? 0;
    const a = afterCounts.get(key) ?? 0;
    const kept = Math.min(b, a);
    for (let i = 0; i < kept; i++) unchanged.push(key);
    for (let i = 0; i < a - b; i++) regressions.push(key);
    for (let i = 0; i < b - a; i++) fixed.push(key);
  }

  return {
    screen: after.screen,
    beforeFailures: beforeKeys.length,
    afterFailures: afterKeys.length,
    regressions,
    fixed,
    unchanged,
  };
}

/** Without this, there is nothing to draw or to compare. */
export function wasCaptured(capture: AuditCapture): boolean {
  return !capture.checks.some((c) => c.keys?.includes(NOT_CAPTURED));
}

export function capturePassed(capture: AuditCapture): boolean {
  return capture.checks.every((c) => c.pass) && capture.findings.length === 0;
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
        tag: f.auditType ?? f.kind,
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
    const status = capturePassed(c) ? "PASS" : "FAIL";
    lines.push(
      `| ${c.screen} | ${c.viewport.width}×${c.viewport.height} | ${c.checks.length - failed.length}/${c.checks.length} | ${c.findings.length} | ${status} |`,
    );
  }
  for (const c of captures) {
    const failed = c.checks.filter((item) => !item.pass);
    const limitations = c.limitations ?? [];
    const clipped = c.clippedByScrolling ?? [];
    if (failed.length + c.findings.length + limitations.length + clipped.length === 0) continue;
    lines.push("", `## ${c.screen}`);
    for (const item of failed) {
      lines.push(`- **FAIL** ${item.name}: ${item.detail}`);
    }
    for (const finding of c.findings) {
      const tag = finding.auditType ? `${finding.kind}/${finding.auditType}` : finding.kind;
      const desc = finding.description ? ` — ${finding.description}` : "";
      lines.push(
        `- **A11Y** ${tag} (${finding.label ?? finding.identifier ?? finding.role ?? "node"}) ${describeRect(finding.rect)}${desc}`,
      );
    }
    for (const { label, role, rect } of clipped) {
      lines.push(`- clipped by scrolling (${label ?? role ?? "node"}) ${describeRect(rect)}`);
    }
    for (const limitation of limitations) {
      lines.push(`- **LIMITATION** ${limitation}`);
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

/** `mayBeCut` is for a list with more rows than agent-device reads. What comes after them is then missing. */
export function parseSnapshotEnvelope(raw: string, mayBeCut = false): Snapshot {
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
    truncated?: boolean;
  };
  if (data.truncated === true && !mayBeCut) {
    throw new Error("agent-device snapshot was truncated; capture is incomplete");
  }
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  if (nodes.length === 0) {
    throw new Error("agent-device snapshot returned no accessibility nodes");
  }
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

export function parseAuditEnvelope(raw: string): {
  findings: AuditFinding[];
  limitations: string[];
} {
  const parsed = JSON.parse(raw) as {
    success?: boolean;
    error?: { message?: string; hint?: string };
    data?: { findings?: AuditFinding[]; limitations?: string[] };
    findings?: AuditFinding[];
    limitations?: string[];
  };
  if (parsed.success === false) {
    throw new Error(parsed.error?.message ?? "agent-device audit failed");
  }
  const payload = parsed.data ?? parsed;
  if (!Array.isArray(payload.findings)) {
    throw new Error("agent-device audit response missing findings array");
  }
  const limitations = Array.isArray(payload.limitations)
    ? payload.limitations.filter((item): item is string => typeof item === "string")
    : [];
  return { findings: payload.findings, limitations };
}

export function parseTextSize(raw: string): string {
  const { data } = JSON.parse(raw) as { data?: { category?: string } };
  if (!data?.category) throw new Error("agent-device did not say which text size is set");
  return data.category;
}

/** Stands in for a scene that could not be captured, so that the report counts it. */
export function failedCapture(screen: string, reason: string): AuditCapture {
  return {
    screen,
    viewport: { width: 0, height: 0 },
    checks: [
      {
        name: "scene captured",
        pass: false,
        detail: reason.trim().replace(/\s+/g, " ").slice(0, 400) || "unknown error",
        keys: [NOT_CAPTURED],
        boxes: [],
      },
    ],
    findings: [],
  };
}

/** `held` is a scene whose running turns stand still. */
export function previewMarkerId(scene: string, theme: string, held = false): string {
  return `crowbar-preview:${scene}:${theme.toLowerCase()}${held ? ":held" : ""}`;
}

export function assertPreviewSceneLoaded(
  snapshot: Snapshot,
  scene: string,
  theme: string,
  held = false,
): void {
  const expected = previewMarkerId(scene, theme, held);
  const found = snapshot.nodes.some((n) => n.identifier === expected);
  if (!found) {
    throw new Error(
      `Expected active preview scene marker "${expected}" in accessibility tree (is Crowbar Dev running in preview mode with EXPO_PUBLIC_CROWBAR_PREVIEW=1?)`,
    );
  }
}

/** `shows` is what the sheet has only once it has loaded, near its top so that any text size fits it. */
export type Sheet = { readonly title: string; readonly shows: string };

export function assertPreviewSheetLoaded(snapshot: Snapshot, sheet: Sheet): void {
  // UIKit names a navigation bar after the screen it shows.
  const open = snapshot.nodes.some(
    (n) => n.kind === "navigation-bar" && n.identifier === sheet.title,
  );
  if (!open) throw new Error(`Expected the "${sheet.title}" sheet to be open`);
  const loaded = snapshot.nodes.some((n) => n.label === sheet.shows);
  if (!loaded) throw new Error(`Expected "${sheet.shows}" in the "${sheet.title}" sheet`);
}

/** The client gives up after 15 seconds, and is offline then. */
export function assertConnecting(snapshot: Snapshot): void {
  if (!snapshot.nodes.some((n) => /\bConnecting\b/.test(n.label ?? "")))
    throw new Error("Expected the machine to be connecting still");
}

export function assertOrientation(snapshot: Snapshot, orientation: string): void {
  const { width, height } = snapshot.viewport;
  if (orientationOf(snapshot) !== orientation) {
    throw new Error(`Expected a ${orientation} screen, but it is ${width}×${height}`);
  }
}

export function orientationOf({ viewport }: Snapshot): "landscape" | "portrait" {
  return viewport.width > viewport.height ? "landscape" : "portrait";
}

export function assertAnyPreviewMarker(snapshot: Snapshot, validScenes?: readonly string[]): void {
  const found = snapshot.nodes.some((n) => {
    if (typeof n.identifier !== "string") return false;
    const match = /^crowbar-preview:([a-z-]+):(light|dark)(:held)?$/.exec(n.identifier);
    if (!match) return false;
    return !validScenes || validScenes.includes(match[1]!);
  });
  if (!found) {
    throw new Error(
      'Expected a valid "crowbar-preview:<scene>:<light|dark>" marker in accessibility tree before capturing (refusing to capture non-preview app).',
    );
  }
}

const SAFE_SCREEN_NAME = /^[a-z0-9][a-z0-9._-]*$/i;

export function assertSafeScreenName(screen: string): void {
  if (!SAFE_SCREEN_NAME.test(screen) || screen.includes("..")) {
    throw new Error(
      `Invalid screen name "${screen}". Use only letters, digits, '.', '_' or '-' with no path separators.`,
    );
  }
}
