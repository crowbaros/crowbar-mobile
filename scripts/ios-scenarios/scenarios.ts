import { execFileSync } from "node:child_process";
import { composeMessage } from "../../apps/mobile/src/preview/attachments.ts";
import { history } from "../../apps/mobile/src/preview/fixtures.ts";
import {
  assertPreviewSceneLoaded,
  evaluateLayout,
  keyboardRect,
  parseSnapshotEnvelope,
  type Snapshot,
  type SnapshotNode,
} from "../ios-audit/checks.ts";

const APP_ID = "org.crowbaros.crowbar.dev";

/** What is on the screen can be somebody's real app, with an alert that guards a draft. */
export class NotThePreviewError extends Error {}

export type ScenarioDriver = {
  readonly openScene: (
    scene: string,
    theme: "light" | "dark",
    options?: { readonly waitText?: string },
  ) => void;
  readonly snapshot: () => Snapshot;
  readonly press: (ref: string, options?: { readonly settle?: boolean }) => void;
  readonly longPress: (ref: string) => void;
  readonly fill: (ref: string, text: string) => void;
  readonly scroll: (direction: "up" | "down" | "top" | "bottom", amount?: number) => void;
  readonly scrollTo: (selector: string) => void;
  readonly swipe: (x1: number, y1: number, x2: number, y2: number) => void;
  readonly rotate: (to: "portrait" | "landscape-left" | "landscape-right") => void;
  /**
   * Stands the device upright, only if it is sideways, because each turn can meet XCTest's stall.
   * After a failure it also closes an alert, which a link leaves open, once the sample is up behind it.
   */
  readonly startClean: (afterFailure: boolean) => void;
  readonly waitForText: (pattern: string, timeoutMs?: number) => void;
  readonly waitForSelector: (selector: string, timeoutMs?: number) => void;
  readonly waitForAbsent: (selector: string, timeoutMs?: number) => void;
  /** Never put this into an error. If copying failed, it holds whatever was there before. */
  readonly clipboard: () => string;
};

export type Scenario = {
  readonly id: string;
  readonly summary: string;
  readonly run: (driver: ScenarioDriver) => void;
};

function findNode(
  snapshot: Snapshot,
  pattern: RegExp,
  predicate?: (n: SnapshotNode) => boolean,
): SnapshotNode {
  const node = snapshot.nodes.find(
    (item) =>
      (pattern.test(item.label ?? "") || pattern.test(item.value ?? "")) &&
      (predicate ? predicate(item) : true),
  );
  if (!node) {
    throw new Error(`Could not find element matching ${pattern}`);
  }
  return node;
}

function findRef(
  snapshot: Snapshot,
  pattern: RegExp,
  predicate?: (n: SnapshotNode) => boolean,
): string {
  const node = findNode(
    snapshot,
    pattern,
    (n) => Boolean(n.ref) && (predicate ? predicate(n) : true),
  );
  return node.ref!.startsWith("@") ? node.ref! : `@${node.ref!}`;
}

function hasText(snapshot: Snapshot, pattern: RegExp): boolean {
  return snapshot.nodes.some((n) => pattern.test(n.label ?? "") || pattern.test(n.value ?? ""));
}

function assertTextPresent(snapshot: Snapshot, pattern: RegExp, context: string): void {
  if (!hasText(snapshot, pattern)) {
    throw new Error(`Expected text matching ${pattern} (${context})`);
  }
}

function assertTextAbsent(snapshot: Snapshot, pattern: RegExp, context: string): void {
  if (hasText(snapshot, pattern)) {
    throw new Error(`Expected text matching ${pattern} to be absent (${context})`);
  }
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function assertNonEditableTextPresent(snapshot: Snapshot, pattern: RegExp, context: string): void {
  const match = snapshot.nodes.some(
    (n) => !isEditableNode(n) && (pattern.test(n.label ?? "") || pattern.test(n.value ?? "")),
  );
  if (!match) {
    throw new Error(`Expected non-editable transcript node matching ${pattern} (${context})`);
  }
}

function isEditableNode(node: SnapshotNode): boolean {
  if (node.editable !== undefined) return node.editable;
  return (
    node.kind === "text-field" ||
    node.kind === "text-view" ||
    node.type === "TextField" ||
    node.type === "TextView"
  );
}

function editableFieldValue(snapshot: Snapshot, labelPattern: RegExp, context: string): string {
  const field = snapshot.nodes.find((n) => isEditableNode(n) && labelPattern.test(n.label ?? ""));
  if (!field) {
    throw new Error(`Expected editable field matching ${labelPattern} (${context})`);
  }
  return field.value ?? "";
}

function assertEditableValue(
  snapshot: Snapshot,
  labelPattern: RegExp,
  valuePattern: RegExp,
  context: string,
): void {
  const field = snapshot.nodes.find((n) => isEditableNode(n) && labelPattern.test(n.label ?? ""));
  if (!field) {
    throw new Error(`Expected editable field matching ${labelPattern} (${context})`);
  }
  if (!valuePattern.test(field.value ?? "") && !valuePattern.test(field.label ?? "")) {
    throw new Error(
      `Expected field "${field.label ?? ""}" value to match ${valuePattern} (${context})`,
    );
  }
}

function assertSelected(snapshot: Snapshot, pattern: RegExp, context: string): void {
  const node = findNode(snapshot, pattern, (n) => n.kind === "button" || n.selected !== undefined);
  const selected = node.selected === true || (node.label ?? "").includes("✓");
  if (!selected) {
    throw new Error(`Expected ${pattern} to be selected (${context})`);
  }
}

const FOLDED_DUO = { width: 466, height: 678 };
/** From the right edge of that screen to the far side of a button in the system's bar. */
const DUO_BAR_EDGE = 32;

/**
 * The folded iPhone Duo draws the system's buttons at its right edge 44pt large or more, but reports
 * them as 38×38. `ios:audit` still lists them. Every other device, size, place and name counts as it is.
 */
function withDrawnBarButtons(snapshot: Snapshot): Snapshot {
  const { width, height } = snapshot.viewport;
  if (width !== FOLDED_DUO.width || height !== FOLDED_DUO.height) return snapshot;
  const bars = new Set(snapshot.nodes.filter((n) => n.kind === "toolbar").map((n) => n.index));
  return {
    ...snapshot,
    nodes: snapshot.nodes.map((node) => {
      const { rect, label = "", parentIndex } = node;
      if (!/^(Back|Search)$/.test(label) || !bars.has(parentIndex ?? -1)) return node;
      if (!rect || Math.round(rect.width) !== 38 || Math.round(rect.height) !== 38) return node;
      if (rect.x + rect.width < width - DUO_BAR_EDGE) return node;
      return { ...node, rect: { x: rect.x - 3, y: rect.y - 3, width: 44, height: 44 } };
    }),
  };
}

/** The press has landed before the control shows it, so this waits, unlike `assertSelected`. */
function chooseSegment(driver: ScenarioDriver, snapshot: Snapshot, name: string): void {
  driver.press(findRef(snapshot, new RegExp(`^(?:✓\\s*)?${name}$`)));
  driver.waitForSelector(`label="${name}" selected=true || label="✓ ${name}"`, 10_000);
}

function assertCleanLayout(snapshot: Snapshot, context: string): void {
  const failures = evaluateLayout(withDrawnBarButtons(snapshot), APP_ID).filter((c) => !c.pass);
  if (failures.length > 0) {
    const detail = failures.map((f) => `${f.name}: ${f.detail}`).join("; ");
    throw new Error(`Layout check failed (${context}): ${detail}`);
  }
}

function snapshotInPreview(
  driver: ScenarioDriver,
  scene: string,
  theme: "light" | "dark",
): Snapshot {
  const snap = driver.snapshot();
  assertPreviewSceneLoaded(snap, scene, theme);
  return snap;
}

function openAndVerifyPreview(
  driver: ScenarioDriver,
  scene: string,
  theme: "light" | "dark",
  waitText?: string,
): Snapshot {
  driver.openScene(scene, theme, waitText ? { waitText } : undefined);
  return snapshotInPreview(driver, scene, theme);
}

/** Where the list isn't beside the thread, an upright iPad has a button that shows it. */
function showThreads(driver: ScenarioDriver, scene: string, theme: "light" | "dark"): Snapshot {
  const shown = snapshotInPreview(driver, scene, theme);
  const toggle = shown.nodes.find((n) => n.ref && n.label === "Toggle sidebar");
  if (!toggle?.ref || hasText(shown, /^(?:✓\s*)?Current$/)) return shown;
  driver.press(toggle.ref);
  driver.waitForSelector('role=button label="Archived"', 10_000);
  return snapshotInPreview(driver, scene, theme);
}

/** iPhone Duo keeps the search field behind a button. */
function threadSearch(driver: ScenarioDriver, list: Snapshot): string {
  const isField = (n: SnapshotNode) =>
    n.ref !== undefined &&
    (isEditableNode(n) || n.kind === "search") &&
    /^Search( threads)?$/i.test(n.label || (n.value ?? ""));
  const field = list.nodes.find(isField);
  if (field?.ref) return field.ref;
  driver.press(findRef(list, /^Search$/, (n) => n.kind === "button"));
  driver.waitForSelector("role=search", 10_000);
  const opened = driver.snapshot().nodes.find(isField);
  if (!opened?.ref) throw new Error("Expected a thread search field (threads-search)");
  return opened.ref;
}

/** Back to the list, or to the list beside the thread. */
function returnToThreads(driver: ScenarioDriver, scene: string, theme: "light" | "dark"): Snapshot {
  const shown = snapshotInPreview(driver, scene, theme);
  if (hasText(shown, /^Back$/)) driver.press(findRef(shown, /^Back$/));
  else showThreads(driver, scene, theme);
  driver.waitForSelector('role=button label="Archived"', 10_000);
  return snapshotInPreview(driver, scene, theme);
}

/** Swipes a row left to reveal its actions, or all the way to perform the last, or back to close it. */
function swipeRow(
  driver: ScenarioDriver,
  row: SnapshotNode,
  distance: "reveal" | "full" | "back",
): void {
  if (!row.rect) throw new Error(`Expected a rect for row "${row.label ?? ""}"`);
  const midY = row.rect.y + row.rect.height / 2;
  const startX = row.rect.x + row.rect.width - 28;
  // Not from the edge, where a narrow sidebar's rows begin and the system's own swipe comes first.
  if (distance === "back") return driver.swipe(startX - 160, midY, startX, midY);
  driver.swipe(startX, midY, distance === "reveal" ? startX - 120 : row.rect.x + 16, midY);
}

function topOf(snapshot: Snapshot, pattern: RegExp, context: string): number {
  const { rect } = findNode(snapshot, pattern, (n) => n.rect !== undefined);
  if (!rect) throw new Error(`Expected a rect for ${pattern} (${context})`);
  return rect.y;
}

/** The capsule above the composer, with or without how long the turn has run. */
const WORKING = /^Working(, \d.*)?$/;

const READING_TOLERANCE = 1;

/** What the composer itself may leave below its Send button. */
const COMPOSER_PADDING = 12;

/** The reading position holds: this turn has not moved since `before`. */
function assertHeld(before: number, snapshot: Snapshot, pattern: RegExp, context: string): void {
  const after = topOf(snapshot, pattern, context);
  if (Math.abs(after - before) > READING_TOLERANCE) {
    throw new Error(`Expected ${pattern} to stay at y=${before}, moved to y=${after} (${context})`);
  }
}

/** The scroll area around this. */
function areaAround(snapshot: Snapshot, pattern: RegExp, context: string) {
  let node: SnapshotNode | undefined = findNode(snapshot, pattern);
  while (node && node.kind !== "scroll-area") {
    const parent: number | undefined = node.parentIndex;
    node = snapshot.nodes.find(({ index }) => index === parent);
  }
  if (!node?.rect) throw new Error(`Expected a scroll area around ${pattern} (${context})`);
  return { ...node.rect, hiddenContentAbove: node.hiddenContentAbove === true };
}

const widthAround = (...where: Parameters<typeof areaAround>) => areaAround(...where).width;

/** Scrolls until this stands so far below the top edge, because where one scroll stops varies. */
function bringTo(
  driver: ScenarioDriver,
  scene: string,
  reading: RegExp,
  below: number,
  within: number,
): void {
  for (let scrolls = 0; scrolls < 8; scrolls++) {
    const shown = snapshotInPreview(driver, scene, "light");
    const area = areaAround(shown, reading, scene);
    const missing = below - (topOf(shown, reading, scene) - area.y);
    if (Math.abs(missing) <= within) return;
    // The first points only make it a scroll.
    driver.scroll(missing > 0 ? "up" : "down", (Math.abs(missing) + 10) / shown.viewport.height);
  }
  throw new Error(`Could not bring ${reading} to ${below} below the top (${scene})`);
}

/** Scrolls until this button is whole, and clear of the capsule above the composer. */
function reachAbove(
  driver: ScenarioDriver,
  scene: string,
  theme: "light" | "dark",
  button: RegExp,
  direction: "up" | "down",
): Snapshot {
  for (let scrolls = 0; scrolls < 8; scrolls++) {
    const shown = snapshotInPreview(driver, scene, theme);
    const row = shown.nodes.find((n) => n.kind === "button" && button.test(n.label ?? ""))?.rect;
    if (row && row.height >= 44 && row.y + row.height <= topOf(shown, WORKING, scene)) return shown;
    driver.scroll(direction, 0.2);
  }
  throw new Error(`Could not bring ${button} into reach (${scene})`);
}

/** Loads one page of Earlier turns from the top of the list, and checks `anchor` stays put. */
function pageEarlierTurns(
  driver: ScenarioDriver,
  scene: "thread" | "stream",
  anchor: RegExp,
  context: string,
): number {
  driver.scroll("top");
  driver.waitForSelector('label="Earlier turns"', 10_000);
  const atTop = snapshotInPreview(driver, scene, "light");
  const before = topOf(atTop, anchor, context);
  // Settling after the press hid a jump that came with the next streamed line.
  driver.press(findRef(atTop, /^Earlier turns$/), { settle: false });
  driver.waitForAbsent('label="Earlier turns"', 10_000);
  driver.waitForText("Latest turn", 10_000);
  assertHeld(before, snapshotInPreview(driver, scene, "light"), anchor, context);
  driver.waitForAbsent('label="Loading…"', 10_000);
  const loaded = snapshotInPreview(driver, scene, "light");
  assertTextAbsent(loaded, /^Try again$/, context);
  assertHeld(before, loaded, anchor, context);
  return before;
}

/** The prompt's button is in the dock: whole, and above the composer. */
function assertDocked(snapshot: Snapshot, button: RegExp, context: string): void {
  const { rect } = findNode(snapshot, button, (n) => n.kind === "button");
  // Its placeholder, which is an element of its own.
  const composer = snapshot.nodes.find((n) => /The request keeps waiting/.test(n.label ?? ""));
  if (!rect || !composer?.rect) {
    throw new Error(`Expected ${button} and the composer to have a rect (${context})`);
  }
  if (rect.height < 44 || rect.y + rect.height > composer.rect.y) {
    throw new Error(`Expected ${button} to be whole and above the composer (${context})`);
  }
}

/** Collapses the open prompt, and gives the chip that opens it again. */
function collapsePrompt(
  driver: ScenarioDriver,
  scene: string,
  theme: "light" | "dark",
  chip: RegExp,
  gone: RegExp,
): string {
  driver.press(findRef(snapshotInPreview(driver, scene, theme), /^Collapse$/));
  driver.waitForAbsent('label="Collapse"', 10_000);
  const collapsed = snapshotInPreview(driver, scene, theme);
  assertCleanLayout(collapsed, `${scene}-collapsed`);
  assertTextAbsent(collapsed, gone, `${scene}-collapsed`);
  return findRef(collapsed, chip, (n) => n.kind === "button");
}

/** Opens a menu by its button, or a row's by a long press, and picks from it. */
function chooseFrom(
  driver: ScenarioDriver,
  menu: RegExp,
  item: RegExp,
  how: "press" | "longPress" = "press",
): void {
  driver[how](findRef(driver.snapshot(), menu, (n) => n.kind === "button"));
  // The menu comes last, and what lies under it can have a button of the same name.
  const shown = driver.snapshot();
  const nodes = Array.from(shown.nodes).reverse();
  driver.press(findRef({ ...shown, nodes }, item, (n) => n.kind === "button"));
}

function rowSelector(row: SnapshotNode): string {
  return `label="${(row.label ?? "").replace(/"/g, '\\"')}"`;
}

export function createAgentDeviceDriver(bin: string, forwarded: string[]): ScenarioDriver {
  const run = (args: string[], timeout = 60_000) =>
    execFileSync(bin, [...args, ...forwarded], {
      encoding: "utf8",
      timeout,
      stdio: ["ignore", "pipe", "pipe"],
    });

  return {
    openScene(scene, theme, options) {
      run(["open", APP_ID, `crowbar-dev://preview/${scene}/${theme}`]);
      if (options?.waitText) {
        run(["wait", "text", options.waitText, "10000"]);
      } else {
        run(["wait", "stable", "400", "10000"]);
      }
    },
    snapshot() {
      return parseSnapshotEnvelope(run(["snapshot", "--json"]));
    },
    press(ref, { settle = true } = {}) {
      run(["press", ref.startsWith("@") ? ref : `@${ref}`, ...(settle ? ["--settle"] : [])]);
    },
    longPress(ref) {
      run(["longpress", ref.startsWith("@") ? ref : `@${ref}`, "800", "--settle"]);
    },
    fill(ref, text) {
      run(["fill", ref.startsWith("@") ? ref : `@${ref}`, text, "--settle"]);
    },
    scroll(direction, amount) {
      run(["scroll", direction, ...(amount !== undefined ? [String(amount)] : []), "--settle"]);
    },
    scrollTo(selector) {
      run(["scroll", "down", "0.5", "--until", selector, "--max-passes", "12"]);
      // It counts as visible behind the dock too, where it can't be pressed.
      run(["scroll", "down", "0.2", "--settle"]);
    },
    swipe(x1, y1, x2, y2) {
      run([
        "swipe",
        String(Math.round(x1)),
        String(Math.round(y1)),
        String(Math.round(x2)),
        String(Math.round(y2)),
        "--settle",
      ]);
    },
    rotate(to) {
      try {
        run(["orientation", to]);
      } catch (error) {
        // XCTest can wait a minute after a turn, for an animation of UIKit's that it counts as
        // running (docs/internals/testing.md), and other commands are refused meanwhile. A text
        // wait outlasts that. An app that froze and came back looks the same, so say it happened.
        if (!String(error).includes("main thread execution timed out")) throw error;
        console.warn(
          `Turning to ${to} timed out. Waiting it out. Usually this is XCTest and not the app. See "A turn that takes a minute" in docs/internals/testing.md.`,
        );
        run(["wait", "text", "crowbar-preview:", "45000"]);
        // The driver checks this itself, but not after a timeout.
        const { width, height } = this.snapshot().viewport;
        if (width > height !== (to !== "portrait"))
          throw new Error(`The device never turned to ${to}`);
      }
      run(["wait", "stable", "400", "10000"]);
    },
    startClean(afterFailure) {
      if (afterFailure) {
        // Closes a sheet, which the driver would take for an alert, and press a button of.
        this.openScene("threads", "light");
        const shown = this.snapshot();
        try {
          assertPreviewSceneLoaded(shown, "threads", "light");
        } catch (error) {
          throw new NotThePreviewError(String(error));
        }
        if (!/^No alert/.test(run(["alert", "get"]))) run(["alert", "dismiss"]);
      } else run(["open", APP_ID]);
      const { width, height } = this.snapshot().viewport;
      if (width > height) this.rotate("portrait");
    },
    waitForText(pattern, timeoutMs = 10_000) {
      run(["wait", "text", pattern, String(timeoutMs)], timeoutMs + 5000);
    },
    waitForSelector(selector, timeoutMs = 10_000) {
      run(["wait", selector, String(timeoutMs)], timeoutMs + 5000);
    },
    waitForAbsent(selector, timeoutMs = 10_000) {
      run(["wait", "absent", selector, String(timeoutMs)], timeoutMs + 5000);
    },
    clipboard: () => run(["clipboard", "read"]),
  };
}

/**
 * The sample numbers every read from the start, so a repeated request would show "Sample read 2".
 * An inspector sheet hides the preview marker behind it, so snapshots of one don't look for it.
 */
function readInlineThenInspect(driver: ScenarioDriver, theme: "light" | "dark"): void {
  const initial = openAndVerifyPreview(driver, "thread", theme, "Checked the route card");
  assertCleanLayout(initial, "disclosure-initial");

  driver.press(findRef(initial, /Checked the route card/));
  driver.waitForText("Sample read 1", 10_000);
  const expanded = snapshotInPreview(driver, "thread", theme);
  assertCleanLayout(expanded, "disclosure-expanded");

  driver.press(findRef(expanded, /^Open in inspector$/));
  driver.waitForSelector('label="Close inspector"', 10_000);
  const inspected = driver.snapshot();
  assertCleanLayout(inspected, "disclosure-inspected");
  assertTextPresent(inspected, /^Sample read 1$/, "disclosure-inspector-shares-loaded-text");
  assertTextAbsent(inspected, /Sample read 2/, "disclosure-inspector-asks-again");
  assertTextPresent(inspected, /^Copy$/, "disclosure-inspector-copy");

  driver.press(findRef(inspected, /^Close inspector$/));
  driver.waitForAbsent('label="Close inspector"', 10_000);
  const closed = snapshotInPreview(driver, "thread", theme);
  driver.press(findRef(closed, /Checked the route card/));
  driver.waitForAbsent('label="Open in inspector"', 10_000);
  const collapsed = snapshotInPreview(driver, "thread", theme);
  assertTextAbsent(collapsed, /Sample read/, "disclosure-collapsed");
}

export const scenarios: readonly Scenario[] = [
  {
    id: "threads-filter",
    summary: "Switch between Current and Archived threads, and search them",
    run(driver) {
      openAndVerifyPreview(driver, "threads", "light", "Sample desktop");
      const before = showThreads(driver, "threads", "light");
      assertCleanLayout(before, "threads-current");
      assertSelected(before, /Current/, "threads-current");

      chooseSegment(driver, before, "Archived");
      const archived = snapshotInPreview(driver, "threads", "light");
      assertCleanLayout(archived, "threads-archived");
      assertSelected(archived, /Archived/, "threads-archived");

      chooseSegment(driver, archived, "Current");
      const restored = snapshotInPreview(driver, "threads", "light");
      assertCleanLayout(restored, "threads-current-again");
      assertSelected(restored, /Current/, "threads-current-again");

      driver.fill(threadSearch(driver, restored), "wayfinder map");
      driver.waitForAbsent('label="Field notes"', 10_000);
      const matched = snapshotInPreview(driver, "threads", "light");
      assertTextPresent(matched, /Choose a map style/, "threads-search-match");
      assertTextAbsent(matched, /Compare two walking routes/, "threads-search-match");

      chooseSegment(driver, matched, "Archived");
      driver.waitForText("No results", 10_000);
      const none = snapshotInPreview(driver, "threads", "light");
      assertSelected(none, /Archived/, "threads-search-no-results");
      assertTextPresent(none, /No results for “wayfinder map”/, "threads-search-no-results");
    },
  },
  {
    id: "search-messages",
    summary: "Find saved messages, page them, open one at its turn, and come back to the results",
    run(driver) {
      openAndVerifyPreview(driver, "threads", "dark", "Sample desktop");
      driver.fill(threadSearch(driver, showThreads(driver, "threads", "dark")), "busy");
      driver.waitForText("No results for “busy”", 10_000);
      const none = snapshotInPreview(driver, "threads", "dark");
      assertTextPresent(none, /^No thread, project or message/, "search-none");
      assertTextAbsent(none, /Search is busy/, "search-busy-host-is-asked-again");

      const last = /^Message 2, Rebuild the timetable importer/;
      const steer = /^Follow-up 1 in turn 40, /;
      openAndVerifyPreview(driver, "search", "light", "Sample desktop");
      showThreads(driver, "search", "light");
      driver.waitForText("Plan the winter timetable · Wayfinder", 10_000);
      driver.scroll("bottom");
      const found = snapshotInPreview(driver, "search", "light");
      assertTextAbsent(found, steer, "search-folded");
      const before = topOf(found, last, "search-found");
      driver.press(findRef(found, /^More messages$/));
      driver.waitForAbsent('label="More messages"', 10_000);
      const paged = snapshotInPreview(driver, "search", "light");
      assertHeld(before, paged, last, "search-more-adds-below");
      assertTextPresent(paged, /^Message 1, Rebuild the timetable importer/, "search-paged");
      driver.press(findRef(paged, /^Show 2 more$/));
      driver.waitForAbsent('label="Show 2 more"', 10_000);

      driver.press(findRef(snapshotInPreview(driver, "search", "light"), steer));
      driver.waitForText("Match in the saved follow-up", 10_000);
      driver.waitForText("46 turns not shown", 10_000);
      const opened = snapshotInPreview(driver, "search", "light");
      assertCleanLayout(opened, "search-opened");
      assertTextPresent(opened, /^Write the notice for riders/, "search-opened");
      assertTextPresent(opened, /^Latest turn$/, "search-opened-away-from-the-end");
      const note = /^Match in the saved follow-up/;
      const place = topOf(opened, note, "search-opened");
      driver.press(findRef(opened, /^Next turns$/));
      driver.waitForAbsent('label="46 turns not shown"', 10_000);
      const closer = snapshotInPreview(driver, "search", "light");
      assertHeld(place, closer, note, "search-next-turns");
      assertTextPresent(closer, /^Which stops have no shelter/, "search-next-turns");

      const back = returnToThreads(driver, "search", "light");
      assertTextPresent(back, /^timetable$/, "search-query-kept");
      assertTextPresent(back, steer, "search-results-kept");
      chooseSegment(driver, back, "Archived");
      driver.waitForText("Messages in archived threads are not searched.", 10_000);
      const archived = snapshotInPreview(driver, "search", "light");
      assertTextAbsent(archived, steer, "search-archived");
    },
  },
  {
    id: "search-offline",
    summary:
      "Search saved threads without a connection, and messages by themselves once it is back",
    run(driver) {
      const local = /^Rebuild the timetable importer, /;
      openAndVerifyPreview(driver, "offline", "light", "Sample desktop, Offline");
      const list = returnToThreads(driver, "offline", "light");
      driver.fill(threadSearch(driver, list), "timetable");
      driver.waitForText("Messages are searched once you reconnect.", 10_000);
      const offline = snapshotInPreview(driver, "offline", "light");
      assertTextAbsent(offline, /^Message \d/, "search-offline");

      // An active search hides the list's own bar.
      driver.press(findRef(offline, local));
      driver.waitForText("Replaying New Year", 10_000);
      driver.press(
        findRef(snapshotInPreview(driver, "offline", "light"), /Sample desktop, Offline$/),
      );
      driver.waitForText("Reconnect", 10_000);
      driver.press(findRef(snapshotInPreview(driver, "offline", "light"), /^Reconnect$/));
      driver.waitForText("Sample desktop, Live", 10_000);
      const live = returnToThreads(driver, "offline", "light");
      assertTextPresent(live, local, "search-reconnected");
      assertTextPresent(live, /^Message 2, Rebuild the timetable/, "search-reconnected");
      assertTextAbsent(live, /once you reconnect/, "search-reconnected");
    },
  },
  {
    id: "composer-keyboard",
    summary: "Focus seeded multiline draft, raise keyboard, and verify input & Send stay above it",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "composer", "dark", "Send");
      assertCleanLayout(initial, "composer-initial");

      const inputRef = findRef(
        initial,
        /Reply/i,
        (n) => n.editable === true || n.kind === "text-field",
      );
      driver.press(inputRef);
      driver.waitForSelector("role=keyboard", 10_000);
      const focused = snapshotInPreview(driver, "composer", "dark");
      assertCleanLayout(focused, "composer-focused");

      const kb = keyboardRect(focused);
      if (!kb) {
        throw new Error(
          "Expected software keyboard to appear after focusing Reply (disable Hardware Keyboard in Simulator).",
        );
      }
      const replyInput = findNode(
        focused,
        /Reply/i,
        (n) => n.editable === true || n.kind === "text-field",
      );
      if (!replyInput.rect || replyInput.rect.y + replyInput.rect.height > kb.y + 1) {
        throw new Error("Expected Reply input to remain visible above the software keyboard");
      }
      const sendBtn = findNode(focused, /^Send$/);
      if (
        sendBtn.hittable !== true ||
        !sendBtn.rect ||
        sendBtn.rect.y + sendBtn.rect.height > kb.y + 1
      ) {
        throw new Error("Expected Send button to remain hittable and above the software keyboard");
      }
      // The keyboard's own rect leaves out the suggestions on top of it.
      const suggestions = focused.nodes.find((n) => n.label === "Typing Predictions")?.rect;
      const gap = (suggestions?.y ?? kb.y) - (sendBtn.rect.y + sendBtn.rect.height);
      if (gap < 0 || gap > COMPOSER_PADDING) {
        throw new Error(`Expected the composer to rest on the software keyboard, found ${gap}pt`);
      }
    },
  },
  {
    id: "commands-autocomplete",
    summary: "Filter the harness's commands above the composer and pick one into the draft",
    run(driver) {
      for (const theme of ["light", "dark"] as const) {
        const resting = openAndVerifyPreview(driver, "commands", theme, "Send");
        assertTextAbsent(resting, /^\/compact/, "commands-resting");
        driver.press(findRef(resting, /^Reply$/, isEditableNode));
        driver.waitForText("/compact", 10_000);
        const open = snapshotInPreview(driver, "commands", theme);
        assertCleanLayout(open, "commands-open");
        const menu = areaAround(open, /^\/compact/, "commands-open");
        const field = findNode(open, /^Reply$|^\/$/, isEditableNode).rect;
        const bar = open.nodes.find((n) => n.kind === "navigation-bar")?.rect;
        if (!field || !bar) throw new Error("Expected the composer and the bar (commands-open)");
        if (menu.y + menu.height > field.y || menu.y < bar.y + bar.height) {
          throw new Error("Expected the menu between the bar and the composer (commands-open)");
        }

        driver.fill(findRef(open, /^Reply$|^\/$/, isEditableNode), "/rel");
        driver.waitForAbsent('label="/compact, Summarize the conversation to free up context"');
        const filtered = snapshotInPreview(driver, "commands", theme);
        assertCleanLayout(filtered, "commands-filtered");
        driver.press(findRef(filtered, /^\$release-notes/, (n) => n.kind === "button"));
        driver.waitForSelector('editable=true value="$release-notes"', 10_000);
        const picked = snapshotInPreview(driver, "commands", theme);
        assertEditableValue(picked, /^(Reply|\$release-notes.*)$/, /^\$release-notes $/, "picked");
        if (picked.nodes.some((n) => n.kind === "button" && /^[/$]/.test(n.label ?? ""))) {
          throw new Error("Expected the menu to go with the pick (commands-picked)");
        }
        if (!keyboardRect(picked))
          throw new Error("Expected the keyboard to stay (commands-picked)");
      }
    },
  },
  {
    id: "stream-stop",
    summary: "Stop a live streaming turn and verify that nothing of its capsule stays",
    run(driver) {
      for (const theme of ["light", "dark"] as const) {
        const streaming = openAndVerifyPreview(driver, "stream", theme, "Stop");
        assertCleanLayout(streaming, "stream-running");
        // The sample turn was already running, so there is no honest time to show.
        assertTextPresent(streaming, WORKING, "stream-running");

        driver.press(findRef(streaming, /^Stop turn$/));
        driver.waitForAbsent('label="Stop turn"', 10_000);
        const stopped = snapshotInPreview(driver, "stream", theme);
        assertCleanLayout(stopped, "stream-stopped");
        assertTextAbsent(
          stopped,
          /^(Stop|Stop turn|Working(, \d.*)?|Latest turn)$/,
          "stream-stopped",
        );
        assertTextPresent(stopped, /^Stopped$/, "stream-stopped");
        assertTextPresent(stopped, /Reply/i, "stream-stopped-thread");
      }
    },
  },
  {
    id: "prompts-permission",
    summary:
      "Collapse and expand a permission above the composer, answer it, and stay in the thread",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "permission", "dark", "Allow once");
      assertCleanLayout(initial, "permission-initial");
      assertDocked(initial, /^Allow once$/, "permission-initial");
      assertDocked(initial, /^Decline$/, "permission-initial");

      const chip = collapsePrompt(
        driver,
        "permission",
        "dark",
        /^Permission: Run the timetable tests\?$/,
        /^(Allow once|Decline)$/,
      );
      driver.press(chip);
      driver.waitForSelector('label="Allow once"', 10_000);

      driver.press(findRef(snapshotInPreview(driver, "permission", "dark"), /^Allow once$/));
      driver.waitForAbsent('label="Allow once"', 10_000);
      const resolved = snapshotInPreview(driver, "permission", "dark");
      assertCleanLayout(resolved, "permission-resolved");
      assertTextAbsent(resolved, /^Permission/, "permission-resolved");
      assertTextPresent(resolved, /Reply/i, "permission-resolved-thread");
    },
  },
  {
    id: "prompts-question",
    summary: "Keep a chosen option through collapsing, submit it, and verify the question clears",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "question", "light", "Submit answer");
      assertCleanLayout(initial, "question-initial");
      assertTextAbsent(initial, /^Your answer$/, "question-no-open-field");

      driver.press(findRef(initial, /^Transit lines$/));
      const selected = snapshotInPreview(driver, "question", "light");
      assertSelected(selected, /^Transit lines$/, "question-selected");
      assertDocked(selected, /^Submit answer$/, "question-selected");

      const chip = collapsePrompt(
        driver,
        "question",
        "light",
        /^Question: Which map should open first\?$/,
        /^(Transit lines|Submit answer)$/,
      );
      driver.press(chip);
      driver.waitForSelector('label="Submit answer"', 10_000);
      const expanded = snapshotInPreview(driver, "question", "light");
      assertSelected(expanded, /^Transit lines$/, "question-selection-kept");

      driver.press(findRef(expanded, /^Submit answer$/));
      driver.waitForAbsent('label="Submit answer"', 10_000);
      const resolved = snapshotInPreview(driver, "question", "light");
      assertCleanLayout(resolved, "question-resolved");
      assertTextAbsent(resolved, /^Submit answer$/, "question-resolved");
      assertTextPresent(resolved, /Reply/i, "question-resolved-thread");
    },
  },
  {
    id: "prompts-collapse",
    summary:
      "Read back past several collapsed questions, and find the choice, the written answer and the place again",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "questions", "light", "Submit answers");
      assertCleanLayout(initial, "collapse-initial");
      driver.press(findRef(initial, /^The one with the shorter walk to its platform$/));

      // The scroll driver takes the transcript, so this drags inside the card.
      const { rect: top } = findNode(initial, /^4 questions$/);
      const { rect: end } = findNode(initial, /^0 of 4 answered$/);
      if (!top || !end) throw new Error("Expected the card to have a header and a footer");
      for (let drags = 0; drags < 4; drags++) {
        driver.swipe(end.x + 160, end.y - 24, end.x + 160, top.y + top.height + 24);
      }
      const field = () =>
        findRef(snapshotInPreview(driver, "questions", "light"), /^Your answer$/, isEditableNode);
      // The card moves up with the keyboard, and `fill` doesn't follow it.
      driver.press(field());
      driver.fill(field(), "Show the way");
      const written = snapshotInPreview(driver, "questions", "light");
      assertEditableValue(written, /^Your answer$/, /Show the way/, "collapse-written");
      assertCleanLayout(written, "collapse-written");
      const keyboard = keyboardRect(written);
      const submit = findNode(written, /^Submit answers$/);
      if (keyboard && (!submit.rect || submit.rect.y + submit.rect.height > keyboard.y + 1)) {
        throw new Error("Expected Submit answers above the keyboard (collapse-written)");
      }

      collapsePrompt(
        driver,
        "questions",
        "light",
        /^4 questions$/,
        /^(Your answer|Submit answers)$/,
      );
      driver.scroll("top");
      driver.waitForText("What do riders ask for most?", 10_000);
      driver.press(findRef(snapshotInPreview(driver, "questions", "light"), /^4 questions$/));
      driver.waitForSelector('label="Submit answers"', 10_000);
      driver.waitForSelector('editable=true label="Your answer"', 10_000);
      const expanded = snapshotInPreview(driver, "questions", "light");
      assertCleanLayout(expanded, "collapse-expanded");
      assertDocked(expanded, /^Submit answers$/, "collapse-expanded");
      assertTextPresent(expanded, /^2 of 4 answered$/, "collapse-progress-kept");
      assertEditableValue(expanded, /^Your answer$/, /Show the way/, "collapse-answer-kept");
    },
  },
  {
    id: "prompts-queue",
    summary:
      "Step through several requests one at a time, and answer one without moving the others",
    run(driver) {
      const first = openAndVerifyPreview(driver, "prompts", "dark", "Allow once");
      assertCleanLayout(first, "queue-first");
      assertDocked(first, /^Allow once$/, "queue-first");
      assertDocked(first, /^Always allow$/, "queue-first");
      assertDocked(first, /^Refuse$/, "queue-first");

      driver.press(findRef(first, /^1 of 3$/));
      driver.waitForSelector('label="2 of 3"', 10_000);
      const second = snapshotInPreview(driver, "prompts", "dark");
      assertTextPresent(second, /^4 questions$/, "queue-second");
      assertTextAbsent(second, /^Allow once$/, "queue-one-at-a-time");

      driver.press(findRef(second, /^2 of 3$/));
      driver.waitForSelector('label="3 of 3"', 10_000);
      driver.press(findRef(snapshotInPreview(driver, "prompts", "dark"), /^Allow once$/));
      driver.waitForSelector('label="1 of 2"', 10_000);
      const left = snapshotInPreview(driver, "prompts", "dark");
      assertCleanLayout(left, "queue-left");
      assertTextPresent(left, /^Check the spring timetable against winter/, "queue-left");
    },
  },
  {
    id: "offline-and-reconnecting",
    summary: "Reconnect from the offline status menu, and watch a slow connection return to Live",
    run(driver) {
      for (const theme of ["light", "dark"] as const) {
        const offline = openAndVerifyPreview(driver, "offline", theme, "Sample desktop, Offline");
        assertCleanLayout(offline, "offline");
        const status = findRef(offline, /Sample desktop, Offline$/);
        assertTextPresent(
          offline,
          /Check the route card|useful offline|Central Station/i,
          "offline-saved-turn",
        );
        assertEditableValue(
          offline,
          /Draft saved on this device/i,
          /Keep the station names on one line/i,
          "offline-draft-text",
        );

        driver.press(status);
        driver.waitForText("Reconnect", 10_000);
        driver.press(findRef(snapshotInPreview(driver, "offline", theme), /^Reconnect$/));
        driver.waitForText("Sample desktop, Live", 10_000);
        const recovered = snapshotInPreview(driver, "offline", theme);
        assertCleanLayout(recovered, "offline-recovered");
        assertTextAbsent(recovered, /Offline$|Machine offline/, "offline-recovered");
        assertEditableValue(
          recovered,
          /Reply/i,
          /Keep the station names on one line/i,
          "offline-recovered-draft",
        );

        const connecting = openAndVerifyPreview(
          driver,
          "reconnecting",
          theme,
          "Sample desktop, Connecting",
        );
        assertTextPresent(connecting, /Sample desktop, Connecting$/, "reconnecting");
        driver.waitForText("Sample desktop, Live", 10_000);
        const live = snapshotInPreview(driver, "reconnecting", theme);
        assertCleanLayout(live, "reconnected-live");
        assertTextPresent(live, /Sample desktop, Live$/, "reconnected-live");
        assertTextAbsent(live, /Connecting/, "reconnected-live");
      }
    },
  },
  {
    id: "catalog-themes",
    summary: "Verify Component Catalog renders cleanly and toggles Light / Dark",
    run(driver) {
      const light = openAndVerifyPreview(driver, "catalog", "light", "Component catalog");
      assertCleanLayout(light, "catalog-light");
      assertSelected(light, /^(?:✓\s*)?Light$/, "catalog-light");

      chooseSegment(driver, light, "Dark");
      const toggled = snapshotInPreview(driver, "catalog", "light");
      assertCleanLayout(toggled, "catalog-toggled-dark");
      assertSelected(toggled, /^(?:✓\s*)?Dark$/, "catalog-toggled-dark");
    },
  },
  {
    id: "stream-steer",
    summary: "Steer a live streaming turn from the docked composer and confirm the steer appears",
    run(driver) {
      const streaming = openAndVerifyPreview(driver, "stream", "light", "Stop");
      assertCleanLayout(streaming, "stream-steer-initial");
      const steerInput = findRef(streaming, /Steer this turn/i, isEditableNode);
      driver.fill(steerInput, "Include the incline");

      const filled = snapshotInPreview(driver, "stream", "light");
      driver.press(findRef(filled, /^Steer$/));
      driver.waitForText("Steered", 10_000);

      const steered = snapshotInPreview(driver, "stream", "light");
      assertCleanLayout(steered, "stream-steered");
      assertNonEditableTextPresent(steered, /^Steered$/i, "stream-steer-label");
      assertNonEditableTextPresent(steered, /Include the incline/, "stream-steer-text");
      const composerValue = normalizeText(
        editableFieldValue(steered, /Steer this turn|Reply/i, "stream-steer-composer"),
      );
      if (composerValue !== "" && !/^(?:Steer this turn|Reply)$/i.test(composerValue)) {
        throw new Error(`Expected composer input to clear after steering, got "${composerValue}"`);
      }
    },
  },
  {
    id: "activity-take-back",
    summary: "Take back one queued message, while the other one, the commands and the turn go on",
    run(driver) {
      const taken = /^Then add the new photos\./;
      const other = /^After that, translate the guide into Spanish/;
      for (const theme of ["light", "dark"] as const) {
        const running = openAndVerifyPreview(driver, "background", theme, "Stop turn");
        driver.press(findRef(running, /^2 messages queued, 3 background commands$/));
        driver.waitForText("Queued messages", 10_000);
        const listed = driver.snapshot();
        assertCleanLayout(listed, "take-back-listed");
        assertTextPresent(listed, other, "take-back-listed");

        const row = findNode(listed, taken);
        swipeRow(driver, row, "reveal");
        driver.waitForSelector('label="Take back"', 10_000);
        driver.press(findRef(driver.snapshot(), /^Take back$/));
        driver.waitForAbsent(rowSelector(row), 10_000);
        const left = driver.snapshot();
        assertCleanLayout(left, "take-back-left");
        findNode(left, other);
        findNode(left, /^Leave out the ferry stops\./);
        assertTextAbsent(left, /could not|already/i, "take-back-left");

        driver.press(findRef(left, /^Done$/));
        driver.waitForAbsent('label="Done"', 10_000);
        const after = snapshotInPreview(driver, "background", theme);
        assertCleanLayout(after, "take-back-after");
        assertTextPresent(after, /^1 message queued, 3 background commands$/, "take-back-after");
        assertTextPresent(after, WORKING, "take-back-turn-runs-on");
        assertTextPresent(after, /^Stop turn$/, "take-back-turn-runs-on");
      }
    },
  },
  {
    id: "activity-stop-one",
    summary: "Stop one of a subagent's background commands, while its other one and the turn go on",
    run(driver) {
      const stopped = "Stop command, Watching for broken links";
      for (const theme of ["dark", "light"] as const) {
        openAndVerifyPreview(driver, "background", theme, "Stop turn");
        const row = /^Check every link, In progress/;
        driver.press(findRef(reachAbove(driver, "background", theme, row, "up"), row));
        const all = /^Stop 2 background commands$/;
        const opened = reachAbove(driver, "background", theme, all, "down");
        assertCleanLayout(opened, "stop-one-opened");
        driver.press(findRef(opened, new RegExp(`^${stopped}$`)));
        driver.waitForAbsent(`label="${stopped}"`, 10_000);
        const after = snapshotInPreview(driver, "background", theme);
        assertCleanLayout(after, "stop-one-after");
        assertTextPresent(after, /^Watching for broken links, Stopped/, "stop-one-after");
        assertTextPresent(after, /^Watching the lift status, In progress/, "stop-one-sibling");
        assertTextPresent(after, /^Stop command, Watching the lift status$/, "stop-one-sibling");
        assertTextPresent(after, /^Check every link, In progress/, "stop-one-subagent");
        // The third one belongs to the turn itself, and can be out of sight on a small screen.
        assertTextPresent(after, /^2 messages queued, 2 background commands$/, "stop-one-counts");
        assertTextPresent(after, /^Stop turn$/, "stop-one-turn-runs-on");
      }
    },
  },
  {
    id: "delegate-open-and-back",
    summary:
      "Steer a delegate, find its parent as it was left, and stop all but the independent one",
    run(driver) {
      const row = /^Check the stops on line 4/;
      const parent = openAndVerifyPreview(driver, "delegates", "dark", "5 delegates");
      assertCleanLayout(parent, "delegate-parent");
      const before = topOf(parent, row, "delegate-parent");
      driver.press(findRef(parent, row));
      driver.waitForSelector('label="Stop turn"', 10_000);
      const opened = snapshotInPreview(driver, "delegates", "dark");
      assertCleanLayout(opened, "delegate-opened");
      driver.fill(findRef(opened, /Steer this turn/i, isEditableNode), "Name both platforms");
      driver.press(findRef(snapshotInPreview(driver, "delegates", "dark"), /^Steer$/));
      driver.waitForText("Steered", 10_000);

      // In the column of a wide screen, and else above its parent.
      driver.press(
        findRef(snapshotInPreview(driver, "delegates", "dark"), /^(Back|Close inspector)$/),
      );
      driver.waitForAbsent('label="Stop turn"', 10_000);
      const back = snapshotInPreview(driver, "delegates", "dark");
      assertCleanLayout(back, "delegate-back");
      assertHeld(before, back, row, "delegate-back");

      chooseFrom(driver, /^More for 5 delegates$/, /^Stop group/);
      // A delegate of the group runs Claude Code jobs, and the menu didn't say so.
      driver.waitForText("Stop this group?", 10_000);
      driver.press(findRef(driver.snapshot(), /^Cancel$/));
      driver.waitForAbsent('label="Stop this group?"', 10_000);
      assertTextPresent(
        snapshotInPreview(driver, "delegates", "dark"),
        /^Compare the station names, Waiting for you/,
        "delegate-stop-cancelled",
      );
      chooseFrom(driver, /^More for 5 delegates$/, /^Stop group/);
      driver.waitForText("Stop this group?", 10_000);
      driver.press(findRef(driver.snapshot(), /^Stop group$/));
      driver.waitForText("Write the summary, Stopped", 15_000);
      driver.waitForText("Check the stops on line 4, Stopped", 15_000);
      const stopped = snapshotInPreview(driver, "delegates", "dark");
      assertCleanLayout(stopped, "delegate-stopped");
      assertTextPresent(stopped, /^Compare the station names, Stopped/, "delegate-stopped");
      assertTextPresent(stopped, /^Keep the feed up to date, Independent/, "delegate-goes-on");
      assertTextAbsent(stopped, /^More for 5 delegates$/, "delegate-nothing-to-stop");
      assertTextAbsent(stopped, /^Waiting for you/, "delegate-asks-no-more");
    },
  },
  {
    id: "waits-stop",
    summary: "Stop one wait, keep the Claude Code jobs at the question, then agree to stop them",
    run(driver) {
      const jobs = /^Stop wait, Claude Code jobs$/;
      const question = "Stop all Claude Code jobs in this thread?";
      driver.press(findRef(openAndVerifyPreview(driver, "waits", "light", "Waiting"), /^3 waits$/));
      driver.waitForText("Stop wait, When Preview closes", 10_000);
      const opened = driver.snapshot();
      assertCleanLayout(opened, "waits-opened");
      driver.press(findRef(opened, /^Stop wait, When Preview closes$/));
      driver.waitForAbsent('label="Stop wait, When Preview closes"', 10_000);

      driver.press(findRef(driver.snapshot(), jobs));
      driver.waitForText(question, 10_000);
      driver.press(findRef(driver.snapshot(), /^Cancel$/));
      driver.waitForAbsent('label="Stop all jobs"', 10_000);
      const kept = driver.snapshot();
      assertTextPresent(kept, jobs, "waits-cancelled");
      driver.press(findRef(kept, jobs));
      driver.waitForText(question, 10_000);
      driver.press(findRef(driver.snapshot(), /^Stop all jobs$/));
      driver.waitForAbsent('label="Stop wait, Claude Code jobs"', 10_000);
      const left = driver.snapshot();
      assertTextPresent(left, /^Stop wait, 9:00 on weekdays$/, "waits-one-left");
      driver.press(findRef(left, /^Done$/));
      driver.waitForText("Waiting · 9:00 on weekdays", 10_000);
      const closed = snapshotInPreview(driver, "waits", "light");
      assertCleanLayout(closed, "waits-closed");
      assertTextPresent(closed, /^1 wait$/, "waits-closed");
    },
  },
  {
    id: "stream-read-back",
    summary: "Read back while a turn streams, without being moved, then return to the latest text",
    run(driver) {
      const reading = /Add the walking time to the route card/;
      const streaming = openAndVerifyPreview(driver, "stream", "dark", "riverside path is shorter");
      assertTextAbsent(streaming, /^Latest turn$/, "read-back-following");
      const { viewport } = streaming;
      const midX = viewport.width / 2;
      driver.swipe(midX, viewport.height * 0.4, midX, viewport.height * 0.55);
      driver.waitForText("Latest turn", 10_000);
      const paused = snapshotInPreview(driver, "stream", "dark");
      assertCleanLayout(paused, "read-back-paused");
      assertTextPresent(paused, /^Stop turn$/, "read-back-still-streaming");
      const before = topOf(paused, reading, "read-back-paused");

      assertHeld(before, snapshotInPreview(driver, "stream", "dark"), reading, "read-back-deltas");
      driver.waitForAbsent('label="Stop turn"', 60_000);
      const finished = snapshotInPreview(driver, "stream", "dark");
      assertHeld(before, finished, reading, "read-back-finished");
      assertTextAbsent(finished, WORKING, "read-back-finished");
      assertTextAbsent(finished, /17 minutes/, "read-back-finished");

      driver.press(findRef(finished, /^Latest turn$/));
      driver.waitForAbsent('label="Latest turn"', 10_000);
      driver.waitForText("17 minutes", 10_000);
      assertCleanLayout(snapshotInPreview(driver, "stream", "dark"), "read-back-returned");
    },
  },
  {
    id: "thread-rotate",
    summary:
      "Turn the device on each side and back, and keep the text's width and the reader's place",
    run(driver) {
      function turn(to: "portrait" | "landscape-left" | "landscape-right") {
        driver.rotate(to);
        const snapshot = snapshotInPreview(driver, "thread", "light");
        const { width, height } = snapshot.viewport;
        if (width > height !== (to !== "portrait")) throw new Error(`Expected ${to}`);
        return snapshot;
      }
      const reading = /^Put the next departure above the route map/;
      const opened = openAndVerifyPreview(driver, "thread", "light", "Checked the route card");
      const { hiddenContentAbove } = areaAround(opened, reading, "rotate-open");
      if (!hiddenContentAbove && opened.viewport.width < 600)
        throw new Error("Expected a thread longer than the screen");
      const rest = topOf(opened, reading, "rotate-open");
      const places = [
        () => {
          driver.scroll("up", 0.1);
          const near = topOf(
            snapshotInPreview(driver, "thread", "light"),
            reading,
            "rotate-near-end",
          );
          if (near <= rest) throw new Error("Expected the scroll to move the thread");
        },
        // The message above is cut off at the top edge there. On a folded iPhone Duo the list then holds
        // another turn on the way back than on the way there.
        () => bringTo(driver, "thread", reading, 263, 12),
      ];
      try {
        // An upright iPad shows the whole thread.
        for (const goTo of hiddenContentAbove ? places : [() => {}]) {
          goTo();
          const before = snapshotInPreview(driver, "thread", "light");
          const top = topOf(before, reading, "rotate-before");
          const width = widthAround(before, reading, "rotate-before");
          for (const side of ["landscape-left", "landscape-right"] as const) {
            turn(side);
            const back = turn("portrait");
            const context = `rotate-back-from-${side}`;
            assertCleanLayout(back, context);
            const now = widthAround(back, reading, context);
            if (now !== width)
              throw new Error(`Expected a width of ${width}, not ${now} (${context})`);
            assertHeld(top, back, reading, context);
          }
        }
      } catch (error) {
        try {
          driver.rotate("portrait");
        } catch (second) {
          console.warn(`Could not turn back upright: ${String(second)}`);
        }
        throw error;
      }
    },
  },
  {
    id: "stream-earlier-turns",
    summary: "Page back to the first turn while a turn streams, without being moved by later text",
    run(driver) {
      const reading = /How long is each walk/;
      openAndVerifyPreview(driver, "stream", "light", "riverside path is shorter");
      pageEarlierTurns(driver, "stream", /Which entrance has/, "stream-paging-first-page");
      const before = pageEarlierTurns(driver, "stream", reading, "stream-paging-last-page");
      const paged = snapshotInPreview(driver, "stream", "light");
      assertTextAbsent(paged, /^Earlier turns$/, "stream-paging-no-more");
      assertTextPresent(paged, /^Stop turn$/, "stream-paging-still-streaming");

      driver.waitForAbsent('label="Stop turn"', 60_000);
      const finished = snapshotInPreview(driver, "stream", "light");
      assertHeld(before, finished, reading, "stream-paging-finished");

      driver.scroll("top");
      driver.waitForText("Which streets around the station", 10_000);
    },
  },
  {
    id: "draft-persistence",
    summary:
      "Navigate from a drafted thread back to Threads, verify Draft badge, and restore draft",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "composer", "light", "Send");
      assertCleanLayout(initial, "draft-initial");
      const initialDraft = normalizeText(
        editableFieldValue(initial, /Reply/i, "draft-initial-value"),
      );
      if (
        !/Keep the station names on one line/i.test(initialDraft) ||
        !/larger departure times/i.test(initialDraft)
      ) {
        throw new Error(
          `Expected full multi-line draft before navigating back, got "${initialDraft}"`,
        );
      }

      if (hasText(initial, /^Back$/)) driver.press(findRef(initial, /^Back$/));
      else {
        // Beside the list, only another thread takes this one off the screen.
        const beside = showThreads(driver, "composer", "light");
        driver.press(findRef(beside, /^Choose a map style/));
        driver.waitForSelector('label="Submit answer"', 10_000);
        showThreads(driver, "composer", "light");
      }
      driver.waitForText("Wayfinder", 10_000);
      const listSnap = snapshotInPreview(driver, "composer", "light");
      assertCleanLayout(listSnap, "draft-list");
      assertTextPresent(
        listSnap,
        /Next departure on the route card.*Draft/i,
        "draft-row-indicator",
      );

      driver.press(findRef(listSnap, /Next departure on the route card/));
      driver.waitForText("Central Station", 10_000);
      const reopened = snapshotInPreview(driver, "composer", "light");
      assertCleanLayout(reopened, "draft-reopened");
      const restoredDraft = normalizeText(
        editableFieldValue(reopened, /Reply/i, "draft-restored-value"),
      );
      if (restoredDraft !== initialDraft) {
        throw new Error(
          `Expected restored draft to match initial draft ("${initialDraft}"), got "${restoredDraft}"`,
        );
      }
    },
  },
  {
    id: "prompts-private",
    summary: "Submit a dummy value in a private prompt and confirm it clears without leaking text",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "private", "dark", "Send privately");
      assertCleanLayout(initial, "private-initial");
      assertTextPresent(initial, /^Private request$/i, "private-initial-card");
      const disabledSend = findNode(initial, /^Send privately$/);
      if (disabledSend.enabled !== false) {
        throw new Error("Expected Send privately to report enabled=false before entry");
      }

      const secretField = findRef(initial, /Sample value/i, isEditableNode);
      driver.fill(secretField, "sample-dummy-token");

      const ready = snapshotInPreview(driver, "private", "dark");
      assertTextAbsent(ready, /sample-dummy-token/, "private-masked-before-submit");
      const enabledSend = findNode(ready, /^Send privately$/);
      if (enabledSend.enabled === false) {
        throw new Error("Expected Send privately to enable after entry");
      }
      driver.press(findRef(ready, /^Send privately$/));
      driver.waitForAbsent('label="Send privately"', 10_000);

      const resolved = snapshotInPreview(driver, "private", "dark");
      assertCleanLayout(resolved, "private-resolved");
      assertTextAbsent(resolved, /^Send privately$/, "private-resolved-cleared");
      assertTextAbsent(resolved, /^Private request$/i, "private-resolved-card-cleared");
      assertTextAbsent(resolved, /Use dummy text only/i, "private-resolved-reason-cleared");
      assertTextAbsent(resolved, /^Decline$/, "private-resolved-decline-cleared");
      assertTextAbsent(resolved, /Sample value/i, "private-resolved-field-cleared");
      assertTextAbsent(resolved, /sample-dummy-token/, "private-resolved-no-leak");
      assertTextPresent(resolved, /Reply/i, "private-resolved-thread");
    },
  },
  {
    id: "prompts-private-retry",
    summary: "Keep a dummy private value through collapsing and a failed send, then send it again",
    run(driver) {
      const secret = /sample-dummy-token/;
      const initial = openAndVerifyPreview(driver, "private-retry", "light", "Send privately");
      assertCleanLayout(initial, "retry-initial");
      driver.fill(findRef(initial, /^Sample key$/, isEditableNode), "sample-dummy-token");
      assertTextAbsent(snapshotInPreview(driver, "private-retry", "light"), secret, "retry-masked");

      const chip = collapsePrompt(
        driver,
        "private-retry",
        "light",
        /^Private request: /,
        /^(Sample key|Send privately)$/,
      );
      driver.press(chip);
      driver.waitForSelector('label="Send privately"', 10_000);
      driver.press(
        findRef(
          snapshotInPreview(driver, "private-retry", "light"),
          /^Send privately$/,
          (n) => n.enabled !== false,
        ),
      );
      driver.waitForText("Could not confirm that this arrived", 10_000);
      const failed = snapshotInPreview(driver, "private-retry", "light");
      assertCleanLayout(failed, "retry-failed");
      assertTextAbsent(failed, secret, "retry-failed-no-leak");

      driver.press(findRef(failed, /^Send privately$/, (n) => n.enabled !== false));
      driver.waitForAbsent('label="Send privately"', 10_000);
      const resolved = snapshotInPreview(driver, "private-retry", "light");
      assertCleanLayout(resolved, "retry-resolved");
      assertTextAbsent(resolved, /^Private request/, "retry-resolved");
      assertTextAbsent(resolved, secret, "retry-resolved-no-leak");
    },
  },
  {
    id: "thread-paging-and-disclosure",
    summary:
      "Open a work row's loaded text in the Inspector without a new request, page Earlier turns twice without moving, and return to Latest",
    run(driver) {
      for (const theme of ["dark", "light"] as const) readInlineThenInspect(driver, theme);

      pageEarlierTurns(driver, "thread", /useful offline/i, "paging-first-page");
      pageEarlierTurns(driver, "thread", /example for a transfer/i, "paging-second-page");

      driver.scroll("top");
      driver.waitForText("What should riders see first?", 10_000);
      const oldest = snapshotInPreview(driver, "thread", "light");
      assertTextAbsent(oldest, /^Earlier turns$/, "paging-no-more");

      driver.press(findRef(oldest, /^Latest turn$/));
      driver.waitForAbsent('label="Latest turn"', 10_000);
      driver.waitForText("Central Station at 8:16", 10_000);
      const backAtBottom = snapshotInPreview(driver, "thread", "light");
      assertCleanLayout(backAtBottom, "paging-returned-latest");
      assertTextAbsent(backAtBottom, /^Latest turn$/, "paging-latest-cleared");
      assertTextPresent(backAtBottom, /Central Station at 8:16/i, "paging-returned-latest");
    },
  },
  {
    id: "failure-retry",
    summary: "Read why a turn failed, then cancel, continue instead, and retry its message once",
    run(driver) {
      const times = (shown: Snapshot) =>
        shown.nodes.filter((n) => /^More for message, Add both lines/.test(n.label ?? "")).length;
      for (const theme of ["light", "dark"] as const) {
        const failed = openAndVerifyPreview(driver, "failure", theme, "Show technical details");
        assertCleanLayout(failed, "failure-initial");
        assertTextAbsent(failed, /429|\/home\//, "failure-hides-the-raw-error");
        assertTextPresent(failed, /^Waiting, because.*Retry it or send/, "failure-queue");
        if (times(failed) !== 1) throw new Error("Expected the message once (failure-initial)");
        driver.press(findRef(failed, /^Show technical details$/));
        driver.waitForText("429 usage_limit_reached", 10_000);
        const opened = snapshotInPreview(driver, "failure", theme);
        assertHeld(
          topOf(failed, /^Retry$/, "failure-details"),
          opened,
          /^Retry$/,
          "failure-details",
        );
        driver.press(findRef(opened, /^Hide technical details$/));
        driver.waitForAbsent('label="Hide technical details"', 10_000);

        const ask = () => {
          driver.press(findRef(snapshotInPreview(driver, "failure", theme), /^Retry$/));
          driver.waitForText("Retry this message?", 10_000);
          return driver.snapshot();
        };
        driver.press(findRef(ask(), /^Cancel$/));
        driver.waitForAbsent('label="Retry anyway"', 10_000);
        const cancelled = snapshotInPreview(driver, "failure", theme);
        assertTextPresent(cancelled, /^Retry$/, "failure-cancelled");
        assertTextAbsent(cancelled, /^(Working|Retrying…)$/, "failure-cancelled");

        driver.press(findRef(ask(), /^Continue instead$/));
        driver.waitForAbsent('label="Retry anyway"', 10_000);
        const written = snapshotInPreview(driver, "failure", theme);
        assertEditableValue(written, /./, /^Continue from where you stopped\./, "failure-continue");
        assertTextAbsent(written, /^Working$/, "failure-continue-sends-nothing");
        // The draft makes the composer taller, which moves the message above a small screen.
        driver.scroll("top");
        // The message's own menu asks the same. With a draft there, only Retry and Cancel are left.
        chooseFrom(driver, /^More for message, Add both lines/, /^Retry$/);
        driver.waitForText("Retry this message?", 10_000);
        const again = driver.snapshot();
        assertTextAbsent(again, /^Continue instead$/, "failure-keeps-the-draft");
        driver.press(findRef(again, /^Retry anyway$/));
        driver.waitForAbsent('label="Retry"', 10_000);
        driver.waitForText("This reply stays in the preview", 10_000);
        const sent = snapshotInPreview(driver, "failure", theme);
        assertCleanLayout(sent, "failure-retried");
        assertTextAbsent(sent, /^(Retry|Retrying…|Choose model)$/, "failure-retried");
        if (![1, 2].includes(times(sent)))
          throw new Error("Expected the message once more (failure-retried)");
      }
    },
  },
  {
    id: "failure-choose-model",
    summary: "Choose another model on a failure card, which sends nothing, then retry with it",
    run(driver) {
      const failed = openAndVerifyPreview(driver, "failure", "dark", "Choose model");
      driver.press(findRef(failed, /^Choose model$/));
      driver.waitForSelector('label="GPT-6.3 Mini"', 10_000);
      driver.press(findRef(driver.snapshot(), /^GPT-6.3 Mini$/));
      driver.waitForSelector('label="GPT-6.3 Mini" selected=true', 10_000);
      driver.press(findRef(driver.snapshot(), /^Done$/));
      driver.waitForAbsent('label="Done"', 10_000);
      const chosen = snapshotInPreview(driver, "failure", "dark");
      assertCleanLayout(chosen, "choose-model-chosen");
      assertTextPresent(chosen, /^Model and access, Codex, GPT-6.3 Mini, /, "choose-model-chosen");
      assertTextAbsent(chosen, /^Working$/, "choose-model-sends-nothing");

      driver.press(findRef(chosen, /^Retry$/));
      driver.waitForText("Retry this message?", 10_000);
      driver.press(findRef(driver.snapshot(), /^Retry anyway$/));
      driver.waitForAbsent('label="Retry"', 10_000);
      driver.waitForText("This reply stays in the preview", 10_000);
      const sent = snapshotInPreview(driver, "failure", "dark");
      assertTextPresent(sent, /^Model and access, Codex, GPT-6.3 Mini, /, "choose-model-retried");
    },
  },
  {
    id: "interrupted-confirm",
    summary: "Retry an interrupted turn whose question only the host knows, and agree to it",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "interrupted", "light", "Choose model");
      assertCleanLayout(initial, "interrupted-initial");
      assertTextPresent(initial, /^Not finished\. It was interrupted\.$/, "interrupted-initial");
      const ask = () => {
        driver.press(findRef(snapshotInPreview(driver, "interrupted", "light"), /^Retry$/));
        driver.waitForText("Lever is still checking", 10_000);
        return driver.snapshot();
      };
      driver.press(findRef(ask(), /^Cancel$/));
      driver.waitForAbsent('label="Retry anyway"', 10_000);
      // The question must not pass through the card, or the thread ends up behind the composer.
      assertHeld(
        topOf(initial, /^Retry$/, "interrupted-cancelled"),
        snapshotInPreview(driver, "interrupted", "light"),
        /^Retry$/,
        "interrupted-cancelled",
      );
      driver.press(findRef(ask(), /^Retry anyway$/));
      driver.waitForAbsent('label="Retry"', 10_000);
      driver.waitForText("This reply stays in the preview", 10_000);
      const sent = snapshotInPreview(driver, "interrupted", "light");
      assertCleanLayout(sent, "interrupted-retried");
      assertTextAbsent(sent, /^(Retry|Retrying…|Choose model)$/, "interrupted-retried");
    },
  },
  {
    id: "work-burst-and-paged-output",
    summary:
      "Open a folded burst to its failure, then page long output in the Inspector with a retry",
    run(driver) {
      for (const theme of ["light", "dark"] as const) {
        const resting = openAndVerifyPreview(driver, "work", theme, "26 steps");
        assertCleanLayout(resting, "burst-resting");
        assertTextPresent(resting, /^Replaying New Year’s Eve, In progress/, "burst-current-step");
        const folded = reachAbove(driver, "work", theme, /^26 steps, 1 failed$/, "up");
        assertTextAbsent(folded, /Exported the platform list/, "burst-folded");

        driver.press(findRef(folded, /^26 steps/));
        driver.waitForText("Exported the platform list", 10_000);
        const opened = snapshotInPreview(driver, "work", theme);
        assertCleanLayout(opened, "burst-open");
        driver.press(findRef(opened, /^Show 18 earlier steps, 1 failed$/));
        driver.waitForAbsent('label="Show 18 earlier steps, 1 failed"', 10_000);
        assertCleanLayout(snapshotInPreview(driver, "work", theme), "burst-all");

        driver.scrollTo('label="Exported the platform list, Done, Exporting platforms"');
        driver.scroll("down", 0.2);
        const listed = snapshotInPreview(driver, "work", theme);
        driver.press(findRef(listed, /^Exported the platform list/));
        driver.waitForText("Open in inspector", 10_000);
        const inline = snapshotInPreview(driver, "work", theme);
        driver.press(findRef(inline, /^Open in inspector$/));
        driver.waitForSelector('label="Jump to bottom"', 10_000);
        const first = driver.snapshot();
        assertCleanLayout(first, "paged-first");

        driver.press(findRef(first, /^Jump to bottom$/));
        driver.waitForText("Could not load this output.", 10_000);
        const refused = driver.snapshot();
        assertCleanLayout(refused, "paged-refused");
        driver.press(findRef(refused, /^Try again$/));
        driver.waitForAbsent('label="Try again"', 10_000);
        const more = driver.snapshot();
        driver.press(findRef(more, /^Jump to bottom$/));
        driver.waitForText("Sample read 1", 10_000);
        assertCleanLayout(driver.snapshot(), "paged-end");
      }
    },
  },
  {
    id: "thread-composer-menu",
    summary: "Change Effort, a switch, Mode and Model from the composer's sheet",
    run(driver) {
      const chip = /^Model and access, /;
      const initial = openAndVerifyPreview(driver, "thread", "dark", "Model and access");
      assertCleanLayout(initial, "composer-menu-initial");

      driver.press(findRef(initial, chip));
      driver.waitForSelector('label="Effort, High"', 10_000);
      const sheet = driver.snapshot();
      assertCleanLayout(sheet, "composer-menu-sheet");

      driver.press(findRef(sheet, /^Effort, High$/));
      driver.waitForSelector('label="Medium"', 10_000);
      driver.press(findRef(driver.snapshot(), /^Medium$/));
      driver.waitForSelector('label="Effort, Medium"', 10_000);

      driver.press(findRef(driver.snapshot(), /^Fast$/));
      driver.waitForAbsent('label="Fast, changing"', 10_000);

      driver.press(findRef(driver.snapshot(), /^Mode, Workspace write$/));
      driver.waitForSelector('label="Full access"', 10_000);
      driver.press(findRef(driver.snapshot(), /^Full access$/));
      driver.waitForSelector('label="Mode, Full access"', 10_000);

      driver.press(findRef(driver.snapshot(), /^Done$/));
      driver.waitForAbsent('label="Done"', 10_000);
      const fast = snapshotInPreview(driver, "thread", "dark");
      assertCleanLayout(fast, "composer-menu-switched");
      assertTextPresent(
        fast,
        /^Model and access, Codex, GPT-6.3, Medium, Fast, Full access$/,
        "composer-menu-switched",
      );
      driver.press(findRef(fast, chip));
      driver.waitForSelector('label="Effort, Medium"', 10_000);

      driver.press(findRef(driver.snapshot(), /^Claude Code$/));
      driver.waitForText("Choose a model to move this thread to Claude Code", 10_000);
      const browsed = driver.snapshot();
      assertCleanLayout(browsed, "composer-menu-browsed");
      assertTextPresent(browsed, /^Codex, in use$/, "composer-menu-browsing-changes-nothing");
      driver.press(findRef(browsed, /^Codex, in use$/));
      driver.waitForSelector('label="GPT-6.3 Mini"', 10_000);
      driver.press(findRef(driver.snapshot(), /^GPT-6.3 Mini$/));
      driver.waitForSelector('label="GPT-6.3 Mini" selected=true', 10_000);
      const chosen = driver.snapshot();
      assertSelected(chosen, /^GPT-6.3 Mini$/, "composer-menu-model");

      driver.press(findRef(chosen, /^Done$/));
      driver.waitForAbsent('label="Done"', 10_000);
      const updated = snapshotInPreview(driver, "thread", "dark");
      assertCleanLayout(updated, "composer-menu-updated");
      assertTextPresent(
        updated,
        /^Model and access, Codex, GPT-6.3 Mini, Medium, Full access$/,
        "composer-menu-updated",
      );
    },
  },
  {
    id: "suggestion-take",
    summary: "Put a suggested message into the composer, where it waits to be sent and stays away",
    run(driver) {
      const offer = /^Insert suggested message: Now add the night buses/;
      const offered = openAndVerifyPreview(driver, "timeline", "light", "Model and access");
      assertCleanLayout(offered, "suggestion-offered");
      driver.press(findRef(offered, offer));
      driver.waitForAbsent('label="Dismiss suggestion"', 10_000);

      const taken = snapshotInPreview(driver, "timeline", "light");
      assertCleanLayout(taken, "suggestion-taken");
      assertEditableValue(taken, /^Reply$/, /^Now add the night buses/, "suggestion-taken");
      assertTextAbsent(taken, /This reply stays in the preview/, "suggestion-not-sent");

      driver.fill(findRef(taken, /^Reply$/, isEditableNode), "");
      const cleared = snapshotInPreview(driver, "timeline", "light");
      assertTextAbsent(cleared, /^Now add the night buses/, "suggestion-cleared");
      assertTextAbsent(cleared, offer, "suggestion-stays-away");
    },
  },
  {
    id: "thread-access-change",
    summary:
      "Send nothing while access changes, hear of a refused change, and check one that never showed",
    run(driver) {
      const chip = /^Model and access, /;
      const underWay = "Changing access to Read only…";
      const isSend = ({ kind }: SnapshotNode) => kind === "button";
      const choose = (from: string, to: string) => {
        driver.press(findRef(snapshotInPreview(driver, "full-access", "dark"), chip));
        driver.waitForSelector(`label="Mode, ${from}"`, 10_000);
        driver.press(findRef(driver.snapshot(), new RegExp(`^Mode, ${from}$`)));
        driver.waitForSelector(`label="${to}"`, 10_000);
        driver.press(findRef(driver.snapshot(), new RegExp(`^${to}$`)));
        driver.press(findRef(driver.snapshot(), /^Done$/));
        driver.waitForAbsent('label="Done"', 10_000);
      };

      openAndVerifyPreview(driver, "full-access", "dark", "Model and access");
      choose("Full access", "Read only");
      driver.waitForText("Could not confirm the change of access to Read only", 30_000);
      const refused = snapshotInPreview(driver, "full-access", "dark");
      assertCleanLayout(refused, "access-refused");
      assertTextPresent(refused, /^Model and access, .*Full access$/, "access-refused");

      choose("Full access", "Read only");
      driver.fill(findRef(driver.snapshot(), /^Reply$/, isEditableNode), "List what is left");
      const changing = snapshotInPreview(driver, "full-access", "dark");
      assertTextPresent(changing, new RegExp(underWay), "access-changing");
      assertTextAbsent(changing, /Could not confirm/, "access-changing");
      if (findNode(changing, /^Send$/, isSend).enabled !== false)
        throw new Error("Expected Send to wait for the change of access");

      driver.waitForAbsent(`label="${underWay}"`, 30_000);
      const changed = snapshotInPreview(driver, "full-access", "dark");
      assertTextPresent(changed, /^Model and access, .*Read only$/, "access-changed");

      // The sample agrees to this one but never shows it, so the app has to ask for a fresh thread.
      choose("Read only", "Workspace write");
      driver.waitForAbsent('label="Changing access to Workspace write…"', 30_000);
      const checked = snapshotInPreview(driver, "full-access", "dark");
      assertTextPresent(checked, /^Model and access, .*Workspace write$/, "access-checked");
      driver.press(findRef(checked, /^Send$/, isSend));
      driver.waitForText("This reply stays in the preview", 10_000);
    },
  },
  {
    id: "turn-images",
    summary: "Retry a failed turn image, open the full-screen viewer, page, and close it again",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "images", "light", "anything left");
      assertCleanLayout(initial, "images-inline");
      driver.waitForSelector('label="Image 2 of 4, could not load"', 10_000);
      const failed = snapshotInPreview(driver, "images", "light");
      driver.press(findRef(failed, /^Image 2 of 4, could not load$/));
      driver.waitForAbsent('label="Image 2 of 4, could not load"', 10_000);

      const loaded = snapshotInPreview(driver, "images", "light");
      assertTextPresent(loaded, /^Model and access/, "images-composer-before-viewer");
      driver.press(findRef(loaded, /^Image 2 of 5$/));
      driver.waitForSelector('label="Share"', 10_000);
      const opened = driver.snapshot();
      assertTextPresent(opened, /^2 of 5$/, "images-viewer-counter");
      assertTextAbsent(opened, /^Model and access/, "images-viewer-covers-thread");

      const page = findNode(opened, /^Image 2 of 5$/);
      if (!page.rect) throw new Error("Expected a rect for the open image");
      const { x, y, width, height } = page.rect;
      driver.swipe(x + width * 0.8, y + height / 2, x + width * 0.2, y + height / 2);
      driver.waitForText("3 of 5", 10_000);

      driver.press(findRef(driver.snapshot(), /^Close$/));
      driver.waitForAbsent('label="Share"', 10_000);
      assertCleanLayout(snapshotInPreview(driver, "images", "light"), "images-closed");
    },
  },
  {
    id: "composer-attachments",
    summary:
      "Remove an attachment, keep the draft through a refused upload, send it, and attach photos",
    run(driver) {
      const quote = /^Quote, It holds on both\./;
      const text = /^Which of these fits the small screen\?$/;
      const initial = openAndVerifyPreview(driver, "attachments", "dark", "It holds on both.");
      assertCleanLayout(initial, "attachments-initial");
      assertTextPresent(initial, quote, "attachments-initial");
      assertTextPresent(initial, /^Image, Station\.png$/, "attachments-initial");
      assertTextPresent(initial, /^Add attachment$/, "attachments-initial");

      driver.press(findRef(initial, /^Remove It holds on both\.$/));
      driver.waitForAbsent('label="Remove It holds on both."', 10_000);
      const removed = snapshotInPreview(driver, "attachments", "dark");
      assertTextAbsent(removed, quote, "after removing the quote");
      assertTextPresent(removed, /^Image, Station\.png$/, "after removing the quote");
      assertTextPresent(removed, /^File, timetable\.pdf, 184 KB$/, "after removing the quote");
      assertCleanLayout(removed, "attachments-removed");

      // The sample refuses the first upload.
      driver.press(findRef(removed, /^Send$/));
      driver.waitForText("Too many attachments are waiting", 10_000);
      const refused = snapshotInPreview(driver, "attachments", "dark");
      assertEditableValue(refused, /^Reply/, text, "after the refusal");
      assertTextPresent(refused, /^Image, Station\.png$/, "after the refusal");
      assertTextPresent(refused, /^File, timetable\.pdf, 184 KB$/, "after the refusal");
      assertCleanLayout(refused, "attachments-refused");

      driver.press(findRef(refused, /^Send$/));
      driver.waitForAbsent('label="Remove Station.png"', 10_000);
      driver.waitForText("This reply stays in the preview", 15_000);
      const sent = snapshotInPreview(driver, "attachments", "dark");
      assertTextAbsent(sent, /^Remove /, "after sending");
      assertTextAbsent(sent, /^Too many attachments/, "after sending");
      assertNonEditableTextPresent(sent, text, "after sending");
      assertNonEditableTextPresent(sent, /^File, timetable\.pdf, 184 KB$/, "after sending");
      if (editableFieldValue(sent, /^Reply$/, "after sending") !== "")
        throw new Error("Expected an empty composer after sending");
      assertCleanLayout(sent, "attachments-sent");

      driver.press(findRef(sent, /^Add attachment$/));
      driver.waitForText("Photo library", 10_000);
      driver.press(findRef(driver.snapshot(), /^Photo library$/));
      driver.waitForText("Remove Station.png", 10_000);
      const attached = snapshotInPreview(driver, "attachments", "dark");
      findRef(attached, /^Send$/, (node) => node.enabled !== false);
      assertCleanLayout(attached, "attachments-picked");
    },
  },
  {
    id: "new-thread-copy",
    summary:
      "Start a thread in a copy of a branch, whose first answer is lost, and find its one thread",
    run(driver) {
      const scene = "new-place";
      const text = "Draw a map of the stations that stay open in winter.";
      const initial = openAndVerifyPreview(driver, scene, "light", "Use a copy");
      assertCleanLayout(initial, "place-initial");
      driver.press(findRef(initial, /^Message$/, isEditableNode));
      driver.waitForText("space", 10_000);
      const typing = snapshotInPreview(driver, scene, "light");
      driver.press(findRef(typing, /^Where to work, Project folder$/));
      driver.waitForText("All branches and saved copies…", 10_000);
      const menu = driver.snapshot();
      for (const row of [
        /^Work in the folder itself/,
        /^Current work/,
        /^Last commit/,
        /^origin\/main/,
      ])
        assertTextPresent(menu, row, "place-menu");
      driver.press(findRef(menu, /^All branches and saved copies…$/));
      driver.waitForText("Branch drawings", 10_000);
      driver.press(findRef(driver.snapshot(), /^Branch drawings/, (node) => node.kind !== "text"));
      driver.waitForText("Where to work, Copy of drawings", 10_000);
      const chosen = snapshotInPreview(driver, scene, "light");
      assertCleanLayout(chosen, "place-chosen");
      assertEditableValue(chosen, /^Message, copy of drawings$/, /^Draw a map/, "place-chosen");

      driver.press(findRef(chosen, /^Send$/), { settle: false });
      driver.waitForText("Copying Wayfinder…", 10_000);
      driver.waitForText("Could not confirm the new thread. Send again to check.", 20_000);
      const lost = snapshotInPreview(driver, scene, "light");
      assertEditableValue(lost, /^Message, copy of drawings$/, /^Draw a map/, "place-lost");
      assertCleanLayout(lost, "place-lost");

      driver.press(findRef(lost, /^Send$/));
      driver.waitForText("This reply stays in the preview", 15_000);
      const list = returnToThreads(driver, scene, "light");
      const rows = list.nodes.filter(
        (node) => node.kind === "button" && (node.label ?? "").startsWith(text.slice(0, 48)),
      );
      if (rows.length !== 1) throw new Error(`Expected one new thread, found ${rows.length}`);

      driver.press(findRef(list, /^New thread$/, (node) => node.kind === "button"));
      driver.waitForText("Start a thread", 10_000);
      const next = snapshotInPreview(driver, scene, "light");
      assertTextAbsent(next, /^Where to work/, "after the thread has started");
    },
  },
  {
    id: "new-thread-copy-cancel",
    summary: "Take a copy back while it is made, and send the kept message",
    run(driver) {
      const scene = "new-place";
      const initial = openAndVerifyPreview(driver, scene, "dark", "Use a copy");
      driver.press(findRef(initial, /^Where to work, Project folder$/));
      driver.waitForText("All branches and saved copies…", 10_000);
      driver.press(findRef(driver.snapshot(), /^Current work/, (node) => node.kind !== "text"));
      driver.waitForText("Where to work, Copy of current work", 10_000);
      const chosen = snapshotInPreview(driver, scene, "dark");
      assertTextPresent(chosen, /^Setup doesn’t run in a new copy: Install\./, "place-chosen");

      driver.press(findRef(chosen, /^Send$/), { settle: false });
      driver.waitForSelector('label="Cancel copy"', 10_000);
      driver.press(findRef(driver.snapshot(), /^Cancel copy$/), { settle: false });
      driver.waitForText("You cancelled the copy. Nothing was sent.", 10_000);
      const kept = snapshotInPreview(driver, scene, "dark");
      assertEditableValue(
        kept,
        /^Message, copy of current work$/,
        /^Draw a map/,
        "place-cancelled",
      );
      assertTextPresent(kept, /^Where to work, Copy of current work$/, "place-cancelled");
      assertCleanLayout(kept, "place-cancelled");

      driver.press(findRef(kept, /^Send$/));
      driver.waitForText("This reply stays in the preview", 25_000);
      assertTextAbsent(driver.snapshot(), /^Where to work/, "after sending");
    },
  },
  {
    id: "quote-into-message",
    summary: "Quote an answer, comment on it, and send both as one message",
    run(driver) {
      const comment = "Is this the slower walk?";
      const { answer } = history().at(-1)!;
      const message = composeMessage([{ text: answer, comment }], "");
      const passage = /^The next train leaves \*\*Central Station at 8:16\*\*/;
      for (const theme of ["light", "dark"] as const) {
        const initial = openAndVerifyPreview(driver, "thread", theme, "Quote answer, The next");
        assertTextAbsent(initial, /^Quote, /, "quote-initial");
        driver.press(findRef(initial, /^Quote answer, The next train/));
        driver.waitForText("Add a comment", 10_000);
        const quoted = snapshotInPreview(driver, "thread", theme);
        assertCleanLayout(quoted, "quote-added");

        driver.press(findRef(quoted, /^Quote, The next train.*, Add a comment$/));
        driver.waitForText("Comment on this quote", 10_000);
        const asked = driver.snapshot();
        const field = asked.nodes.find((n) => n.ref && n.kind === "text-field");
        if (!field?.ref) throw new Error("Expected a field for the comment (quote-asked)");
        driver.fill(field.ref, comment);
        driver.press(findRef(driver.snapshot(), /^Save$/));
        driver.waitForAbsent('label="Save"', 10_000);
        const commented = snapshotInPreview(driver, "thread", theme);
        assertCleanLayout(commented, "quote-commented");
        assertTextPresent(commented, /^Quote, The next train.*, Is this the slower/, "commented");

        driver.press(findRef(commented, /^Send$/));
        driver.waitForText("This reply stays in the preview", 10_000);
        const sent = snapshotInPreview(driver, "thread", theme);
        assertCleanLayout(sent, "quote-sent");
        assertTextAbsent(sent, /^Remove /, "quote-sent-tray-empty");
        assertTextAbsent(sent, /^> /, "quote-sent-without-marks");
        if (editableFieldValue(sent, /^Reply$/, "quote-sent") !== "")
          throw new Error("Expected an empty composer (quote-sent)");
        const said = findNode(sent, /^Is this the slower walk\?$/, (n) => n.rect !== undefined);
        const block = findNode(sent, passage, (n) => n.rect !== undefined);
        if (block.rect!.y >= said.rect!.y || block.rect!.x <= said.rect!.x) {
          throw new Error("Expected the passage set in above its comment (quote-sent)");
        }
        // The reply first, so that what an earlier run copied can't pass for this one's message.
        driver.press(findRef(sent, /^Copy answer, This reply stays/));
        driver.waitForAbsent('label="Copied"', 10_000);
        if (driver.clipboard().trim() === message) throw new Error("Expected the reply first");
        chooseFrom(driver, /^More for message, Is this the slower/, /^Copy message$/);
        if (driver.clipboard().trim() !== message)
          throw new Error("Expected the whole quote and its comment on the clipboard");
      }
    },
  },
  {
    id: "copy-whole-text",
    summary: "Copy a message and an answer the host cut, and be asked before only a part is copied",
    run(driver) {
      openAndVerifyPreview(driver, "queued", "dark", "Sample desktop");
      driver.scroll("top");
      const cut = snapshotInPreview(driver, "queued", "dark");
      assertCleanLayout(cut, "copy-initial");

      // The sample refuses to read this message until it is asked a second time.
      chooseFrom(driver, /^More for message, Rewrite these/, /^Copy message$/);
      driver.waitForText("Could not load the whole message", 10_000);
      driver.press(findRef(driver.snapshot(), /^Cancel$/));
      driver.waitForAbsent('label="Copy the start"', 10_000);
      snapshotInPreview(driver, "queued", "dark");
      chooseFrom(driver, /^More for message, Rewrite these/, /^Copy message$/);
      const message = driver.clipboard();
      if (!/Rewrite these stop names[^]*\nSample read \d+\s*$/.test(message)) {
        throw new Error("Expected the whole message on the clipboard, from start to end");
      }

      driver.scrollTo('label="Copy answer, Here is the whole list, one stop on…"');
      // It counts as visible as soon as it is on screen, even behind the dock.
      driver.scroll("down", 0.3);
      driver.press(findRef(snapshotInPreview(driver, "queued", "dark"), /^Copy answer, Here is/));
      driver.waitForAbsent('label="Copied"', 10_000);
      const answer = driver.clipboard();
      if (!/Here is the whole list[^]*\nSample read \d+\s*$/.test(answer)) {
        throw new Error("Expected the whole answer on the clipboard, from start to end");
      }
    },
  },
  {
    id: "threads-swipe-archive",
    summary:
      "Open a row with two actions, mark it unread, Archive, Undo, archive and restore in full",
    run(driver) {
      const name = /Compare two walking routes/;
      openAndVerifyPreview(driver, "threads", "light", "Sample desktop");
      const initial = showThreads(driver, "threads", "light");
      assertCleanLayout(initial, "swipe-initial");

      const before = findNode(initial, name);
      swipeRow(driver, before, "reveal");
      driver.waitForSelector('label="Unread"', 10_000);
      driver.waitForSelector('label="Archive"', 10_000);
      swipeRow(driver, before, "back");
      driver.waitForAbsent('label="Archive"', 10_000);

      // Takes a swipe action away. The very next swipe still has to open the row.
      chooseFrom(driver, name, /^Mark unread$/, "longPress");
      driver.waitForText("Working · Unread", 10_000);
      const row = findNode(snapshotInPreview(driver, "threads", "light"), name);
      swipeRow(driver, row, "reveal");
      driver.waitForSelector('label="Archive"', 10_000);
      driver.press(findRef(snapshotInPreview(driver, "threads", "light"), /^Archive$/));
      driver.waitForAbsent(rowSelector(row), 10_000);

      const afterArchive = snapshotInPreview(driver, "threads", "light");
      assertCleanLayout(afterArchive, "swipe-undo-offered");
      driver.press(findRef(afterArchive, /^Undo$/));
      driver.waitForSelector(rowSelector(row), 10_000);
      const undone = snapshotInPreview(driver, "threads", "light");
      assertTextAbsent(undone, /^Undo$/, "swipe-undone");

      swipeRow(driver, findNode(undone, name), "full");
      driver.waitForAbsent(rowSelector(row), 10_000);
      const archivedAgain = snapshotInPreview(driver, "threads", "light");
      driver.press(findRef(archivedAgain, /^(?:✓\s*)?Archived$/));
      driver.waitForSelector(rowSelector(row), 10_000);

      const inArchived = snapshotInPreview(driver, "threads", "light");
      assertCleanLayout(inArchived, "swipe-in-archived");
      const archivedRow = findNode(inArchived, name, (n) => n.label === row.label);
      swipeRow(driver, archivedRow, "full");
      driver.waitForAbsent(rowSelector(archivedRow), 10_000);

      const afterRestore = snapshotInPreview(driver, "threads", "light");
      driver.press(findRef(afterRestore, /^(?:✓\s*)?Current$/));
      driver.waitForSelector(rowSelector(row), 10_000);
      const backInCurrent = snapshotInPreview(driver, "threads", "light");
      assertCleanLayout(backInCurrent, "swipe-restored");
    },
  },
  {
    id: "thread-delete",
    summary: "Keep a thread at the question, then delete it from its menu and another from its row",
    run(driver) {
      const name = /^Find a calmer walk to the station/;
      const other = /^Next departure on the route card/;
      const opened = openAndVerifyPreview(driver, "thread-actions", "light", "Reply");
      assertCleanLayout(opened, "delete-initial");
      chooseFrom(driver, /^Thread actions$/, /^Delete$/);
      driver.waitForText("Delete this thread?", 10_000);
      driver.press(findRef(driver.snapshot(), /^Cancel$/));
      driver.waitForAbsent('label="Delete thread"', 10_000);
      assertTextPresent(
        snapshotInPreview(driver, "thread-actions", "light"),
        /^More for message, Put the quiet/,
        "delete-cancelled",
      );

      chooseFrom(driver, /^Thread actions$/, /^Delete$/);
      driver.waitForText("Delete this thread?", 10_000);
      driver.press(findRef(driver.snapshot(), /^Delete thread$/));
      driver.waitForAbsent(
        'label="More for message, Put the quiet walk first on the card."',
        10_000,
      );
      // Settles, because the thread is still on its way out.
      driver.scroll("top");
      const list = showThreads(driver, "thread-actions", "light");
      assertCleanLayout(list, "delete-left");
      assertTextAbsent(list, name, "delete-gone");
      assertSelected(list, /Current/, "delete-list");

      const row = findNode(list, other, (n) => n.kind === "button" && n.ref !== undefined);
      driver.longPress(row.ref!);
      driver.press(findRef(driver.snapshot(), /^Delete$/, (n) => n.kind === "button"));
      driver.waitForText("Delete this thread?", 10_000);
      driver.press(findRef(driver.snapshot(), /^Delete thread$/));
      driver.waitForAbsent(rowSelector(row), 10_000);
      const left = snapshotInPreview(driver, "thread-actions", "light");
      assertCleanLayout(left, "delete-row-gone");
      chooseSegment(driver, left, "Archived");
      const archived = snapshotInPreview(driver, "thread-actions", "light");
      assertTextAbsent(archived, name, "delete-not-archived");
      assertTextAbsent(archived, other, "delete-not-archived");
    },
  },
  {
    id: "thread-fork",
    summary: "Edit a message in a fork whose first answer is lost, and go back to the original",
    run(driver) {
      for (const theme of ["light", "dark"] as const) {
        openAndVerifyPreview(driver, "thread-actions", theme, "Reply");
        chooseFrom(driver, /^More for message, Put the quiet walk/, /^Edit in fork$/);
        driver.waitForText("From turn 4", 10_000);
        const forked = snapshotInPreview(driver, "thread-actions", theme);
        assertCleanLayout(forked, "fork-opened");
        assertTextAbsent(forked, /^It is first now/, "fork-leaves-the-message-out");
        assertEditableValue(
          forked,
          /^Reply$/,
          /^Put the quiet walk first on the card\.$/,
          "fork-draft",
        );

        driver.press(findRef(forked, /^From turn 4 · Find a calmer walk/));
        driver.waitForText("It is first now", 10_000);
        const original = snapshotInPreview(driver, "thread-actions", theme);
        assertTextAbsent(original, /^From turn/, "fork-original");
        const back = original.nodes.find((n) => n.ref && n.label === "Back");
        if (back?.ref) driver.press(back.ref);
        const list = showThreads(driver, "thread-actions", theme);
        assertCleanLayout(list, "fork-list");
        const forks = list.nodes.filter(
          (n) => n.kind === "button" && /^Fork · Find a calmer/.test(n.label ?? ""),
        );
        if (forks.length !== 1) throw new Error(`Expected one fork, found ${forks.length}`);
      }

      openAndVerifyPreview(driver, "thread-actions", "light", "Reply");
      chooseFrom(driver, /^More for reply, All 400 names/, /^Branch from here$/);
      driver.waitForText("From turn 3", 10_000);
      driver.press(findRef(driver.snapshot(), /^From turn 3 · Find a calmer walk/));
      // Only the original goes on after that turn.
      driver.waitForText("Put the quiet walk first", 10_000);
      const at = snapshotInPreview(driver, "thread-actions", "light");
      assertCleanLayout(at, "fork-original-turn");
      assertTextPresent(at, /^More for message, Rewrite these/, "fork-original-turn");
      // Away from the end, so it opened at the turn.
      assertTextPresent(at, /^Latest turn$/, "fork-original-turn");
    },
  },
  {
    id: "thread-finish-title",
    summary: "Mark a thread finished and active again, and have Lever write a new title",
    run(driver) {
      openAndVerifyPreview(driver, "thread-actions", "dark", "Reply");
      chooseFrom(driver, /^Thread actions$/, /^Mark finished$/);
      chooseFrom(driver, /^Thread actions$/, /^Mark active$/);
      chooseFrom(driver, /^Thread actions$/, /^Regenerate title$/);
      driver.waitForText("Quiet ways to the station", 10_000);
      const titled = snapshotInPreview(driver, "thread-actions", "dark");
      assertCleanLayout(titled, "finish-title");
      assertTextPresent(titled, /^Quiet ways to the station, Sample desktop/, "finish-title");
      assertTextAbsent(titled, /^(Dismiss|The title is the same)/, "finish-title");
      driver.press(findRef(titled, /^Thread actions$/));
      assertTextPresent(driver.snapshot(), /^Mark finished$/, "finish-active-again");
    },
  },
  {
    id: "projects-organize",
    summary:
      "Pin a project, change its icon, focus on it, and archive it after a refusal, then Undo",
    run(driver) {
      const plain = 'label="Field notes, project"';
      const pinned = 'label="Field notes, pinned, project"';
      const notes = /^Field notes, pinned, project$/;
      openAndVerifyPreview(driver, "projects", "light", "Sample desktop");
      chooseFrom(driver, /^Field notes, project$/, /^Pin project$/);
      driver.waitForSelector(pinned, 10_000);
      chooseFrom(driver, /^Wayfinder, pinned, project$/, /^Unpin project$/);
      driver.waitForSelector('label="Wayfinder, project"', 10_000);
      const ordered = snapshotInPreview(driver, "projects", "light");
      assertCleanLayout(ordered, "projects-pinned");
      if (
        topOf(ordered, notes, "projects-pinned") >=
        topOf(ordered, /^Wayfinder, project$/, "projects-pinned")
      )
        throw new Error("Expected the pinned project first (projects-pinned)");

      chooseFrom(driver, notes, /^Change icon/);
      driver.press(findRef(driver.snapshot(), /^Terminal$/));
      driver.waitForAbsent('label="Terminal"', 10_000);
      driver.waitForSelector(pinned, 10_000);
      chooseFrom(driver, notes, /^Change icon/);
      assertTextPresent(driver.snapshot(), /^✓ Terminal$/, "projects-icon");
      driver.press(findRef(driver.snapshot(), /^Cancel$/));
      driver.waitForAbsent('label="Cancel"', 10_000);

      chooseFrom(driver, notes, /^Focus on project$/);
      driver.waitForSelector('label="Projects, Field notes"', 10_000);
      const focused = snapshotInPreview(driver, "projects", "light");
      assertCleanLayout(focused, "projects-focused");
      assertTextAbsent(focused, /^Wayfinder, project$/, "projects-focused");
      chooseFrom(driver, /^Projects, Field notes$/, /^All projects$/);
      driver.waitForSelector('label="Wayfinder, project"', 10_000);

      const confirm = () => {
        driver.waitForText("Archive project?", 10_000);
        driver.press(findRef(driver.snapshot(), /^Archive project$/, (n) => n.kind === "button"));
      };
      chooseFrom(driver, notes, /^Archive project/);
      confirm();
      driver.waitForSelector('label="Review again"', 10_000);
      const refused = snapshotInPreview(driver, "projects", "light");
      assertCleanLayout(refused, "projects-refused");
      assertTextPresent(refused, notes, "projects-refused");
      driver.press(findRef(refused, /^Review again$/));
      confirm();
      driver.waitForSelector('label="Undo"', 10_000);
      const archived = snapshotInPreview(driver, "projects", "light");
      assertCleanLayout(archived, "projects-archived");
      assertTextAbsent(archived, notes, "projects-archived");
      driver.press(findRef(archived, /^Undo$/));
      driver.waitForSelector(pinned, 10_000);
      assertTextAbsent(
        snapshotInPreview(driver, "projects", "light"),
        /^(Undo|Review again)$/,
        "projects-undone",
      );
      driver.waitForAbsent(plain, 10_000);
    },
  },
  {
    id: "projects-add",
    summary: "Go through folders, create one whose answer is lost, and start a thread in it",
    run(driver) {
      openAndVerifyPreview(driver, "projects", "dark", "Sample desktop");
      chooseFrom(driver, /^Projects, All projects$/, /^Add project/);
      driver.waitForSelector('label="garden"', 10_000);
      driver.press(findRef(driver.snapshot(), /^Up one folder$/));
      driver.waitForSelector('label="Choose a subfolder"', 10_000);
      driver.press(findRef(driver.snapshot(), /^Projects$/, (n) => n.kind === "button"));
      driver.waitForSelector('label="garden"', 10_000);
      driver.press(findRef(driver.snapshot(), /^Create folder/));
      driver.waitForText("The new folder becomes a project", 10_000);
      driver.fill(findRef(driver.snapshot(), /^/, isEditableNode), "orchard");
      const typed = driver.snapshot();
      const buttons = { ...typed, nodes: Array.from(typed.nodes).reverse() };
      driver.press(findRef(buttons, /^Create folder$/, (n) => n.kind === "button"));
      driver.waitForText("Added “orchard”", 15_000);
      const added = snapshotInPreview(driver, "projects", "dark");
      assertCleanLayout(added, "projects-added");
      driver.press(findRef(added, /^New thread$/, (n) => n.kind === "button" && n.rect!.y > 300));
      driver.waitForSelector('label="Project, orchard"', 10_000);
      assertCleanLayout(snapshotInPreview(driver, "projects", "dark"), "projects-new-thread");
    },
  },
  {
    id: "project-action-run",
    summary: "Run a project's action, follow it from the thread, and stop another",
    run(driver) {
      const scene = "project-actions";
      const pane = (row: RegExp, shows: string) => {
        driver.press(findRef(driver.snapshot(), row));
        driver.waitForText(shows, 10_000);
        return driver.snapshot();
      };
      const choose = () => {
        driver.waitForSelector('label="Runs in, Choose where to run"', 10_000);
        chooseFrom(driver, /^Runs in, Choose where to run$/, /^Its project folder$/);
        driver.waitForSelector('label="Runs in, Its project folder"', 10_000);
      };
      const running = () =>
        driver.snapshot().nodes.filter((n) => n.kind === "button" && n.label === "Stop action");
      /** Within the pane, because a scroll of the screen can miss a sheet on an iPad. */
      const toEnd = (row: RegExp) => {
        const { x, y, width, height } = areaAround(driver.snapshot(), row, "action-pane");
        const middle = x + width / 2;
        for (let pass = 0; pass < 2; pass++)
          driver.swipe(middle, y + height * 0.8, middle, y + height * 0.2);
      };
      const access = "It runs once with your access and can change files outside this folder.";

      openAndVerifyPreview(driver, scene, "light", "Reply");
      chooseFrom(driver, /^Thread actions$/, /^Actions…$/);
      driver.waitForText("Build guide", 10_000);
      const review = pane(/^Test, Succeeded/, access);
      assertCleanLayout(review, "action-review");
      const run = findNode(review, /^Run action$/, (n) => n.kind === "button");
      if (run.enabled !== false) throw new Error("Run waits for a place (action-place)");
      choose();
      driver.press(findRef(driver.snapshot(), /^Run action$/));
      driver.waitForSelector('role=button label="Stop action"', 10_000);
      driver.press(findRef(driver.snapshot(), /^Close inspector$/));
      driver.waitForText("Test · Succeeded · 6s", 15_000);
      assertCleanLayout(snapshotInPreview(driver, scene, "light"), "action-notice");
      driver.press(findRef(driver.snapshot(), /^Details$/));
      driver.waitForText("Succeeded · 6s", 10_000);
      assertTextPresent(driver.snapshot(), /43 passed/, "action-output");

      driver.press(findRef(driver.snapshot(), /^Test, Succeeded/));
      pane(/^Format, /, access);
      choose();
      driver.press(findRef(driver.snapshot(), /^Run action$/));
      driver.waitForSelector('role=button label="Stop action"', 10_000);
      if (running().length !== 1) throw new Error("Expected one run (action-lost-reply)");
      assertTextAbsent(driver.snapshot(), /^(Run action|Could not confirm)/, "action-lost-reply");
      driver.waitForText("Succeeded · 6s", 15_000);
      driver.press(findRef(driver.snapshot(), /^Format, /));

      pane(/^Check links, Running/, "Stop action");
      driver.press(findRef(driver.snapshot(), /^Stop action$/));
      driver.waitForText("Stopped · 1m 15s", 10_000);
      driver.press(findRef(driver.snapshot(), /^Check links, Stopped/));

      pane(/^Install, /, access);
      driver.press(findRef(driver.snapshot(), /^Run action$/));
      driver.waitForText("Review again", 10_000);
      assertTextAbsent(driver.snapshot(), /^Run action$/, "action-changed");
      driver.press(findRef(driver.snapshot(), /^Review again$/));
      driver.waitForText("pnpm install --frozen-lockfile", 10_000);
      driver.press(findRef(driver.snapshot(), /^Run action$/));
      driver.waitForSelector('role=button label="Stop action"', 10_000);
      driver.press(findRef(driver.snapshot(), /^Install, /));

      // Its command fills the screen, and what may be run comes only after it.
      pane(/^Draw every station map/, "set -e");
      toEnd(/^Draw every station map/);
      driver.press(findRef(driver.snapshot(), /^Run action$/));
      driver.press(findRef(driver.snapshot(), /^Close inspector$/));
      driver.waitForText("Too many copies or actions are at work", 15_000);
      const told = snapshotInPreview(driver, scene, "light");
      assertCleanLayout(told, "action-refused-later");
      driver.press(findRef(told, /^Details$/));
      driver.waitForText("Not started", 10_000);
      toEnd(/^Draw every station map/);
      driver.waitForText("Its project folder: Not started. Too many copies", 10_000);
      driver.press(findRef(driver.snapshot(), /^Close inspector$/));
      driver.waitForAbsent('label="Close inspector"', 10_000);
      assertTextAbsent(driver.snapshot(), /Too many copies/, "action-refusal-read");
    },
  },
  {
    id: "project-notes-read",
    summary: "Read a project's notes, search them, and open the message one came from",
    run(driver) {
      const scene = "project-notes";
      openAndVerifyPreview(driver, scene, "dark", "Reply");
      chooseFrom(driver, /^Thread actions$/, /^Notes…$/);
      driver.waitForText("Decisions", 10_000);
      assertCleanLayout(driver.snapshot(), "notes-open");
      const search = (text: string) =>
        driver.fill(findRef(driver.snapshot(), /^Search notes$/, isEditableNode), text);
      search("NORTH buses");
      driver.waitForAbsent('label="Decisions"', 10_000);
      const found = driver.snapshot();
      assertTextPresent(found, /^Night buses leave from the north side/, "notes-found");
      assertTextAbsent(found, /^Central Station has/, "notes-found");
      search("snowplough");
      driver.waitForText("None of the 29 notes matches. Try another word.", 10_000);
      search("next departure");
      driver.waitForText("Decisions", 10_000);
      driver.press(findRef(driver.snapshot(), /^Reply 8 in Next departure/));
      // Hidden while the sheet still goes away.
      driver.waitForSelector('label="Thread actions"', 10_000);
      assertTextPresent(
        snapshotInPreview(driver, scene, "dark"),
        /^Put the next departure above the route map\.$/,
        "notes-source",
      );

      // The project's own menu opens the same pane, with or without a thread beside it.
      returnToThreads(driver, scene, "dark");
      chooseFrom(driver, /^Wayfinder, pinned, project$/, /^Notes…$/);
      driver.waitForText("Decisions", 10_000);
      driver.press(findRef(driver.snapshot(), /^Close inspector$/));
      driver.waitForAbsent('label="Close inspector"', 10_000);
    },
  },
  // Last, because agent-device 0.22 gives up its simulator reader when a scenario after this one types, and what it
  // reads the screen with from then on takes plain text for controls.
  {
    id: "changes-review",
    summary: "Go to a file's diff, load one that failed, filter by kind, and copy a diff",
    run(driver) {
      // A menu's cells carry the labels of their buttons, and a wide sheet's snapshot gives a header's label
      // to the view around its button.
      const button = (label: RegExp) => {
        const shown = driver.snapshot();
        const around = shown.nodes.filter((n) => label.test(n.label ?? "")).map((n) => n.index);
        const [found] = shown.nodes.filter(
          (n) =>
            n.kind === "button" &&
            (n.label ? label.test(n.label) : around.includes(n.parentIndex ?? -1)),
        );
        if (!found?.ref) throw new Error(`Expected a button matching ${label}`);
        return found.ref;
      };
      for (const theme of ["light", "dark"] as const) {
        const closed = openAndVerifyPreview(driver, "changes", theme, "8 changed files");
        driver.press(findRef(closed, /^8 changed files/));
        snapshotInPreview(driver, "changes", theme);
        driver.press(button(/^Open in inspector$/));
        driver.waitForSelector('label="Close inspector"', 10_000);
        driver.press(button(/^Go to file$/));
        driver.press(button(/^time\.ts, src\/departures$/));
        driver.waitForText("Added, line 2, export function minutesUntil", 10_000);
        const opened = driver.snapshot();
        assertCleanLayout(opened, "review-opened");
        assertTextPresent(opened, /^time\.ts, Added, 11 added/, "review-opened");
        assertTextPresent(opened, /^Added, line 2, export function minutesUntil/, "review-opened");

        driver.press(button(/^Go to file$/));
        driver.press(button(/^fares\.ts, src$/));
        driver.waitForText("Could not load this diff.", 10_000);
        driver.press(button(/^Try again$/));
        driver.waitForAbsent('label="Try again"', 10_000);
        assertTextPresent(driver.snapshot(), /^Added, line 13, /, "review-retried");

        driver.press(button(/^Changes options$/));
        driver.press(button(/^Deleted \(1\)$/));
        driver.waitForText("Deleted files only, 1 of 8", 10_000);
        const filtered = driver.snapshot();
        assertCleanLayout(filtered, "review-filtered");
        assertTextAbsent(filtered, /^fares\.ts, Modified, 1 added/, "review-filtered");
        driver.longPress(button(/^clock\.js, Deleted/));
        driver.waitForText("Copy diff", 10_000);
        driver.press(button(/^Copy diff$/));
        const copied = driver.clipboard();
        if (!copied.includes("@@ -1,6 +0,0 @@") || !copied.includes("-module.exports = { pad };"))
          throw new Error("Expected the whole diff on the clipboard, from start to end");

        driver.press(button(/^Close inspector$/));
        driver.waitForAbsent('label="Close inspector"', 10_000);
      }
    },
  },
];
