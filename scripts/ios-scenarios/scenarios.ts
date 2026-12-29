import { execFileSync } from "node:child_process";
import {
  assertPreviewSceneLoaded,
  evaluateLayout,
  keyboardRect,
  parseSnapshotEnvelope,
  type Snapshot,
  type SnapshotNode,
} from "../ios-audit/checks.ts";

const APP_ID = "org.crowbaros.crowbar.dev";

export type ScenarioDriver = {
  readonly openScene: (
    scene: string,
    theme: "light" | "dark",
    options?: { readonly waitText?: string },
  ) => void;
  readonly snapshot: () => Snapshot;
  readonly press: (ref: string) => void;
  readonly waitForText: (pattern: string, timeoutMs?: number) => void;
  readonly waitForAbsent: (selector: string, timeoutMs?: number) => void;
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
    (item) => pattern.test(item.label ?? "") && (predicate ? predicate(item) : true),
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

function isEditableNode(node: SnapshotNode): boolean {
  if (node.editable !== undefined) return node.editable;
  return (
    node.kind === "text-field" ||
    node.kind === "text-view" ||
    node.type === "TextField" ||
    node.type === "TextView"
  );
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

function assertCleanLayout(snapshot: Snapshot, context: string): void {
  const failures = evaluateLayout(snapshot, APP_ID).filter((c) => !c.pass);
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
    press(ref) {
      run(["press", ref.startsWith("@") ? ref : `@${ref}`, "--settle"]);
    },
    waitForText(pattern, timeoutMs = 10_000) {
      run(["wait", "text", pattern, String(timeoutMs)], timeoutMs + 5000);
    },
    waitForAbsent(selector, timeoutMs = 10_000) {
      run(["wait", "absent", selector, String(timeoutMs)], timeoutMs + 5000);
    },
  };
}

export const scenarios: readonly Scenario[] = [
  {
    id: "threads-filter",
    summary: "Switch between Current and Archived threads and verify selection changes",
    run(driver) {
      const before = openAndVerifyPreview(driver, "threads", "light", "Sample desktop");
      assertCleanLayout(before, "threads-current");
      assertSelected(before, /Current/, "threads-current");

      driver.press(findRef(before, /Archived/));
      const archived = snapshotInPreview(driver, "threads", "light");
      assertCleanLayout(archived, "threads-archived");
      assertSelected(archived, /Archived/, "threads-archived");

      driver.press(findRef(archived, /Current/));
      const restored = snapshotInPreview(driver, "threads", "light");
      assertCleanLayout(restored, "threads-current-again");
      assertSelected(restored, /Current/, "threads-current-again");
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
    },
  },
  {
    id: "stream-stop",
    summary: "Stop a live streaming turn and verify stopped state on the thread",
    run(driver) {
      const streaming = openAndVerifyPreview(driver, "stream", "light", "Stop");
      assertCleanLayout(streaming, "stream-running");
      assertTextPresent(streaming, /^Stop$/, "stream-running");

      driver.press(findRef(streaming, /^Stop$/));
      driver.waitForAbsent('label="Stop"', 10_000);
      const stopped = snapshotInPreview(driver, "stream", "light");
      assertCleanLayout(stopped, "stream-stopped");
      assertTextAbsent(stopped, /^Stop$/, "stream-stopped");
      assertTextPresent(stopped, /^stopped$/i, "stream-stopped");
      assertTextPresent(stopped, /Reply/i, "stream-stopped-thread");
    },
  },
  {
    id: "prompts-permission",
    summary: "Answer a permission request and verify the prompt clears while staying in the thread",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "permission", "dark", "Allow once");
      assertCleanLayout(initial, "permission-initial");
      assertTextPresent(initial, /^Allow once$/, "permission-initial");

      driver.press(findRef(initial, /^Allow once$/));
      driver.waitForAbsent('label="Allow once"', 10_000);
      const resolved = snapshotInPreview(driver, "permission", "dark");
      assertCleanLayout(resolved, "permission-resolved");
      assertTextAbsent(resolved, /^Allow once$/, "permission-resolved");
      assertTextPresent(resolved, /Reply/i, "permission-resolved-thread");
    },
  },
  {
    id: "prompts-question",
    summary: "Select an option, submit a question prompt, and verify it clears in the thread",
    run(driver) {
      const initial = openAndVerifyPreview(driver, "question", "light", "Submit answer");
      assertCleanLayout(initial, "question-initial");
      const choice = initial.nodes.find(
        (n) =>
          n.ref &&
          n.hittable === true &&
          n.kind === "button" &&
          n.label &&
          !/^(Options|Thread actions|Submit answer|Send|Back|Earlier turns|Latest turn|Model,.*|Effort,.*|Mode,.*|Harness,.*)$/i.test(
            n.label,
          ),
      );
      if (!choice?.ref || !choice.label) {
        throw new Error("Could not find a selectable question option");
      }
      const choiceLabel = choice.label.replace(/^✓\s*/, "");
      driver.press(choice.ref);
      const selected = snapshotInPreview(driver, "question", "light");
      assertSelected(
        selected,
        new RegExp(choiceLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        "question-selected",
      );

      driver.press(findRef(selected, /^Submit answer$/));
      driver.waitForAbsent('label="Submit answer"', 10_000);
      const resolved = snapshotInPreview(driver, "question", "light");
      assertCleanLayout(resolved, "question-resolved");
      assertTextAbsent(resolved, /^Submit answer$/, "question-resolved");
      assertTextPresent(resolved, /Reply/i, "question-resolved-thread");
    },
  },
  {
    id: "offline-and-reconnecting",
    summary: "Verify offline saved turns and reconnecting transition back to Live",
    run(driver) {
      const offline = openAndVerifyPreview(driver, "offline", "light", "Machine offline");
      assertCleanLayout(offline, "offline");
      assertTextPresent(offline, /Machine offline/i, "offline");
      assertTextPresent(
        offline,
        /Check the route card|useful offline|Central Station|next departure/i,
        "offline-saved-turn",
      );
      assertEditableValue(
        offline,
        /Draft saved on this device/i,
        /Keep the station names on one line/i,
        "offline-draft-text",
      );

      const live = openAndVerifyPreview(driver, "reconnecting", "dark", "Live");
      assertCleanLayout(live, "reconnected-live");
      assertTextPresent(live, /Sample desktop · Live/, "reconnected-live");
      assertTextAbsent(live, /Connecting/, "reconnected-live");
    },
  },
  {
    id: "catalog-themes",
    summary: "Verify Component Catalog renders cleanly and toggles Light / Dark",
    run(driver) {
      const light = openAndVerifyPreview(driver, "catalog", "light", "Component catalog");
      assertCleanLayout(light, "catalog-light");
      assertSelected(light, /^(?:✓\s*)?Light$/, "catalog-light");

      driver.press(findRef(light, /^(?:✓\s*)?Dark$/));
      const toggled = snapshotInPreview(driver, "catalog", "light");
      assertCleanLayout(toggled, "catalog-toggled-dark");
      assertSelected(toggled, /^(?:✓\s*)?Dark$/, "catalog-toggled-dark");
    },
  },
];
