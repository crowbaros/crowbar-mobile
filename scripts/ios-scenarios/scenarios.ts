import { execFileSync } from "node:child_process";
import {
  evaluateLayout,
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
  readonly type: (text: string) => void;
  readonly waitForText: (pattern: string, timeoutMs?: number) => void;
};

export type Scenario = {
  readonly id: string;
  readonly summary: string;
  readonly run: (driver: ScenarioDriver) => void;
};

function findRef(
  snapshot: Snapshot,
  pattern: RegExp,
  predicate?: (n: SnapshotNode) => boolean,
): string {
  const node = snapshot.nodes.find(
    (item) => item.ref && pattern.test(item.label ?? "") && (predicate ? predicate(item) : true),
  );
  if (!node?.ref) {
    throw new Error(`Could not find interactive element matching ${pattern}`);
  }
  return node.ref.startsWith("@") ? node.ref : `@${node.ref}`;
}

function assertCleanLayout(snapshot: Snapshot, context: string): void {
  const failures = evaluateLayout(snapshot, APP_ID).filter((c) => !c.pass);
  if (failures.length > 0) {
    const detail = failures.map((f) => `${f.name}: ${f.detail}`).join("; ");
    throw new Error(`Layout check failed (${context}): ${detail}`);
  }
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
    type(text) {
      run(["type", text]);
    },
    waitForText(pattern, timeoutMs = 10_000) {
      run(["wait", "text", pattern, String(timeoutMs)], timeoutMs + 5000);
    },
  };
}

export const scenarios: readonly Scenario[] = [
  {
    id: "threads-filter",
    summary: "Switch between Current and Archived threads cleanly",
    run(driver) {
      driver.openScene("threads", "light", { waitText: "Sample desktop" });
      const before = driver.snapshot();
      assertCleanLayout(before, "threads-current");
      driver.press(findRef(before, /Archived/));
      const archived = driver.snapshot();
      assertCleanLayout(archived, "threads-archived");
      driver.press(findRef(archived, /Current/));
      assertCleanLayout(driver.snapshot(), "threads-current-again");
    },
  },
  {
    id: "composer-keyboard",
    summary: "Focus seeded multiline draft and keep input & Send reachable",
    run(driver) {
      driver.openScene("composer", "dark", { waitText: "Send" });
      const initial = driver.snapshot();
      assertCleanLayout(initial, "composer-initial");
      const inputRef = findRef(
        initial,
        /Reply/i,
        (n) => n.editable === true || n.kind === "text-field",
      );
      driver.press(inputRef);
      const focused = driver.snapshot();
      assertCleanLayout(focused, "composer-focused");
      findRef(focused, /^Send$/);
    },
  },
  {
    id: "stream-steer-stop",
    summary: "Stop a live streaming turn cleanly without layout errors",
    run(driver) {
      driver.openScene("stream", "light", { waitText: "Stop" });
      const streaming = driver.snapshot();
      assertCleanLayout(streaming, "stream-running");
      driver.press(findRef(streaming, /^Stop$/));
      const stopped = driver.snapshot();
      assertCleanLayout(stopped, "stream-stopped");
    },
  },
  {
    id: "prompts-permission",
    summary: "Answer a permission request and verify the prompt clears",
    run(driver) {
      driver.openScene("permission", "dark", { waitText: "Allow once" });
      const initial = driver.snapshot();
      assertCleanLayout(initial, "permission-initial");
      driver.press(findRef(initial, /^Allow once$/));
      const resolved = driver.snapshot();
      assertCleanLayout(resolved, "permission-resolved");
    },
  },
  {
    id: "prompts-question",
    summary: "Select an option and submit a structured question prompt",
    run(driver) {
      driver.openScene("question", "light", { waitText: "Submit answer" });
      const initial = driver.snapshot();
      assertCleanLayout(initial, "question-initial");
      const choice = initial.nodes.find(
        (n) =>
          n.ref &&
          n.hittable === true &&
          n.kind === "button" &&
          n.label &&
          !/^(Options|Submit answer|Send|Back)$/i.test(n.label),
      );
      if (!choice?.ref) throw new Error("Could not find a selectable question option");
      driver.press(choice.ref);
      const selected = driver.snapshot();
      driver.press(findRef(selected, /^Submit answer$/));
      assertCleanLayout(driver.snapshot(), "question-resolved");
    },
  },
  {
    id: "offline-and-reconnecting",
    summary: "Verify offline saved threads and reconnecting transition back to Live",
    run(driver) {
      driver.openScene("offline", "light", { waitText: "Machine offline" });
      assertCleanLayout(driver.snapshot(), "offline");
      driver.openScene("reconnecting", "dark", { waitText: "Live" });
      assertCleanLayout(driver.snapshot(), "reconnected-live");
    },
  },
  {
    id: "catalog-themes",
    summary: "Verify Component Catalog renders cleanly in both Light and Dark",
    run(driver) {
      driver.openScene("catalog", "light", { waitText: "Component catalog" });
      assertCleanLayout(driver.snapshot(), "catalog-light");
      driver.openScene("catalog", "dark", { waitText: "Component catalog" });
      assertCleanLayout(driver.snapshot(), "catalog-dark");
    },
  },
];
