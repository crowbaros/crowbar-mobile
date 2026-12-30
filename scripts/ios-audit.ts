import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setImmediate, setTimeout } from "node:timers/promises";
import { parseArgs } from "node:util";
import { scenes as allScenes } from "../apps/mobile/src/preview/scenes.ts";
import { renderAnnotatedImage, renderComparisonImage } from "./ios-audit/annotate.ts";
import {
  assertAnyPreviewMarker,
  assertConnecting,
  assertOrientation,
  assertPreviewSceneLoaded,
  assertPreviewSheetLoaded,
  assertSafeScreenName,
  capturePassed,
  collectOverlayBoxes,
  diffCaptures,
  evaluateLayout,
  failedCapture,
  orientationOf,
  parseAuditEnvelope,
  parseSnapshotEnvelope,
  parseTextSize,
  previewMarkerId,
  renderDiffReport,
  renderMarkdownReport,
  wasCaptured,
  withoutKeyboard,
  withoutScrollClipped,
  type AuditCapture,
  type ScreenDiff,
  type Sheet,
  type Snapshot,
} from "./ios-audit/checks.ts";

const APP_ID = "org.crowbaros.crowbar.dev";
const VALID_THEMES = new Set(["light", "dark"]);
/** A sheet hides the app behind it, and the preview's marker with it. */
const SHEETS: Record<string, Sheet> = {
  settings: { title: "Settings", shows: "Sample desktop, https://desktop.example.org" },
  model: { title: "Model and access", shows: "Codex, in use" },
  place: {
    title: "Where to work",
    shows: "Last commit, main, without edits that are not committed",
  },
  activity: { title: "Activity", shows: "Queued messages" },
  "add-project": { title: "Add project", shows: "Open this folder" },
};
type Steps = {
  readonly press: readonly RegExp[];
  readonly until: string;
  /** What they open is this sheet where a column has no room. */
  readonly sheet?: Sheet;
  /** They open more rows than agent-device reads, so only the start of the screen is checked. The report says so. */
  readonly mayBeCut?: boolean;
};
/** What a link can't do. The scene has to be up before these and still be up after them. */
const STEPS: Record<string, Steps> = {
  changes: {
    press: [/^8 changed files/, /^Open in inspector$/],
    until: "Line 1, import",
    sheet: { title: "8 changed files", shows: "Close inspector" },
  },
  "changes-long": {
    press: [/^4 changed files/, /^Open in inspector$/],
    until: "Line 1, stop(1",
    mayBeCut: true,
  },
  "projects-archived": { press: [/^Archived$/], until: "Restore project Winter guide" },
  commands: { press: [/^Reply$/], until: "/compact" },
  "project-actions": {
    press: [/^Thread actions$/, /^Actions…$/, /^Test, /],
    until: "It runs once with your access",
    sheet: { title: "Actions for Wayfinder", shows: "Close inspector" },
  },
  "project-notes": {
    press: [/^Thread actions$/, /^Notes…$/],
    until: "Decisions",
    sheet: { title: "Notes for Wayfinder", shows: "Close inspector" },
  },
  quotes: { press: [/^Show more$/], until: "Show less" },
  delegates: {
    press: [/^Keep the feed up to date, Independent, Next/],
    until: "The feed is up to date",
  },
  waits: {
    press: [/^3 waits$/],
    until: "Stop wait, 9:00 on weekdays",
    sheet: { title: "Activity", shows: "Stop wait, 9:00 on weekdays" },
  },
  failure: { press: [/^Show technical details$/], until: "Hide technical details" },
};
const ORIENTATIONS: Record<string, string> = { portrait: "portrait", landscape: "landscape-left" };

const usage = `pnpm ios:audit <capture|sweep|compare|report> [options] [-- <agent-device target args...>]

capture   Capture screenshot + snapshot + audit for the current screen.
          --screen <name> --out <dir> --agent-device <bin> -- <targetArgs...>
sweep     Open preview scenes across themes, capture, and run layout/a11y checks.
          [--scenes all|threads,thread,composer,catalog] [--themes light,dark]
          [--text-size <category>] [--orientation portrait|landscape]
          --out <dir> --agent-device <bin> -- <targetArgs...>
compare   Compare before/after capture directories and render annotated diffs.
          --before <dir> --after <dir> --out <dir> [--fail-on-regression]
report    Render report.md and annotated PNGs for an existing capture directory.
          --dir <dir> --out <dir>`;

function splitDashDash(argv: string[]): { own: string[]; forwarded: string[] } {
  const sep = argv.indexOf("--");
  if (sep === -1) return { own: argv, forwarded: [] };
  return { own: argv.slice(0, sep), forwarded: argv.slice(sep + 1) };
}

function runAgentDevice(bin: string, args: string[], forwarded: string[]): string {
  return execFileSync(bin, [...args, ...forwarded], {
    encoding: "utf8",
    timeout: 60_000,
    // A snapshot of a long list is several megabytes.
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function takeSnapshot(
  bin: string,
  forwarded: string[],
  { raw = false, mayBeCut = false } = {},
): Snapshot {
  const flags = raw ? ["--raw"] : [];
  const output = runAgentDevice(bin, ["snapshot", "--json", ...flags], forwarded);
  return parseSnapshotEnvelope(output, mayBeCut);
}

/** So that what fails now can't pass for an earlier success. */
function removeCapture(outDir: string, screen: string) {
  assertSafeScreenName(screen);
  for (const suffix of [".png", ".json", "-annotated.png"]) {
    fs.rmSync(path.join(outDir, screen + suffix), { force: true });
  }
}

function startReport(outDir: string): string {
  const reportPath = path.join(outDir, "report.md");
  fs.mkdirSync(outDir, { recursive: true });
  fs.rmSync(reportPath, { force: true });
  return reportPath;
}

async function captureScreen(input: {
  bin: string;
  forwarded: string[];
  screen: string;
  outDir: string;
  mayBeCut?: boolean;
  /** Throws unless the snapshot shows what this capture is for. */
  expect: (snapshot: Snapshot) => void;
}): Promise<AuditCapture> {
  const { mayBeCut } = input;
  removeCapture(input.outDir, input.screen);
  const snapshot = takeSnapshot(input.bin, input.forwarded, { mayBeCut });
  input.expect(snapshot);

  const pngPath = path.join(input.outDir, `${input.screen}.png`);
  const jsonPath = path.join(input.outDir, `${input.screen}.json`);
  const annotatedPath = path.join(input.outDir, `${input.screen}-annotated.png`);
  runAgentDevice(input.bin, ["screenshot", pngPath], input.forwarded);
  const auditRaw = runAgentDevice(input.bin, ["audit", "--json"], input.forwarded);

  const checks = evaluateLayout(snapshot, APP_ID);
  const { findings: found, limitations } = parseAuditEnvelope(auditRaw);
  const raw = takeSnapshot(input.bin, input.forwarded, { raw: true, mayBeCut });
  // It must not have become something else in the meantime, such as offline.
  input.expect(raw);
  const { findings, clippedByScrolling } = withoutScrollClipped(withoutKeyboard(found, raw), raw);
  const capture: AuditCapture = {
    screen: input.screen,
    viewport: snapshot.viewport,
    checks,
    findings,
    ...(clippedByScrolling.length > 0 ? { clippedByScrolling } : {}),
    ...(limitations.length > 0 ? { limitations } : {}),
  };

  await renderAnnotatedImage({
    pngPath,
    outPath: annotatedPath,
    boxes: collectOverlayBoxes(capture),
    passed: capturePassed(capture),
    title: input.screen,
    viewport: capture.viewport,
  });
  fs.writeFileSync(jsonPath, JSON.stringify(capture, null, 2) + "\n", "utf8");
  return capture;
}

function pressLabel(bin: string, forwarded: string[], label: RegExp) {
  const find = () =>
    takeSnapshot(bin, forwarded).nodes.find((n) => n.ref && label.test(n.label ?? ""));
  let node = find();
  // A thread opens at its end, and at a large text size what is above that can be out of sight.
  for (let scrolls = 0; !node && scrolls < 4; scrolls++) {
    runAgentDevice(bin, ["scroll", "up", "0.3", "--settle"], forwarded);
    node = find();
  }
  if (!node?.ref) throw new Error(`Found nothing to press for ${label}.`);
  try {
    runAgentDevice(bin, ["press", `@${node.ref.replace(/^@/, "")}`, "--settle"], forwarded);
  } catch (error) {
    if (!node.rect) throw error;
    // On an iPad on its side, it takes the bar at the top for something that covers the whole screen. If this is
    // covered after all, what it opens doesn't come, and the scene fails.
    const { x, y, width, height } = node.rect;
    const center = [x + width / 2, y + height / 2].map((at) => String(Math.round(at)));
    runAgentDevice(bin, ["press", ...center, "--settle"], forwarded);
  }
}

function assertShows(snapshot: Snapshot, start: string) {
  if (!snapshot.nodes.some((node) => node.label?.startsWith(start)))
    throw new Error(`Expected "${start}" on screen.`);
}

/** `wait text` doesn't look at a snapshot that was cut. */
async function waitToShow(bin: string, forwarded: string[], start: string, tries = 5) {
  const snapshot = takeSnapshot(bin, forwarded, { mayBeCut: true });
  if (snapshot.nodes.some((node) => node.label?.startsWith(start))) return;
  if (tries === 1) throw new Error(`Expected "${start}" on screen.`);
  await setTimeout(2000);
  await waitToShow(bin, forwarded, start, tries - 1);
}

/** A scene that fails is a failure in the report, and the next one still gets its turn. */
async function captureScene(input: {
  bin: string;
  forwarded: string[];
  scene: string;
  theme: string;
  screen: string;
  outDir: string;
  orientation?: string;
}): Promise<AuditCapture> {
  const { bin, forwarded, scene, theme, screen, outDir, orientation } = input;
  const sheet = SHEETS[scene];
  const steps = STEPS[scene];
  function show(name: string) {
    // Held, because a turn that keeps writing never settles.
    const url = `crowbar-dev://preview/${name}/${theme}/held`;
    runAgentDevice(bin, ["open", APP_ID, url], forwarded);
    runAgentDevice(bin, ["wait", "stable", "400", "10000"], forwarded);
  }
  removeCapture(outDir, screen);
  try {
    if (sheet) {
      // Proves that no earlier sheet is up, so the one that follows came from this link.
      show("threads");
      assertPreviewSceneLoaded(takeSnapshot(bin, forwarded), "threads", theme, true);
    }
    show(scene);
    if (sheet) runAgentDevice(bin, ["wait", "text", sheet.shows, "10000"], forwarded);
    if (steps) {
      assertPreviewSceneLoaded(takeSnapshot(bin, forwarded), scene, theme, true);
      for (const label of steps.press) pressLabel(bin, forwarded, label);
      if (steps.mayBeCut) await waitToShow(bin, forwarded, steps.until);
      else {
        runAgentDevice(bin, ["wait", "text", steps.until, "10000"], forwarded);
        runAgentDevice(bin, ["wait", "stable", "400", "10000"], forwarded);
      }
    }
    return await captureScreen({
      bin,
      forwarded,
      screen,
      outDir,
      mayBeCut: steps?.mayBeCut,
      expect(snapshot) {
        const marker = previewMarkerId(scene, theme, true);
        const marked = snapshot.nodes.some((n) => n.identifier === marker);
        const covering = marked || steps?.mayBeCut ? null : steps?.sheet;
        if (sheet ?? covering) assertPreviewSheetLoaded(snapshot, (sheet ?? covering)!);
        // The marker or the sheet's bar can be past the cut. What has to show below then proves the scene.
        else if (!steps?.mayBeCut) assertPreviewSceneLoaded(snapshot, scene, theme, true);
        if (steps) assertShows(snapshot, steps.until);
        if (scene === "reconnecting") assertConnecting(snapshot);
        if (orientation) assertOrientation(snapshot, orientation);
      },
    });
  } catch (error) {
    await stopIfInterrupted();
    const capture = failedCapture(screen, error instanceof Error ? error.message : String(error));
    fs.writeFileSync(
      path.join(outDir, `${screen}.json`),
      JSON.stringify(capture, null, 2) + "\n",
      "utf8",
    );
    console.error(`FAILED ${screen}: ${capture.checks[0]!.detail}`);
    return capture;
  }
}

let interrupted = false;

/** Ctrl+C ends the command under way too, and this script hears of it only once it waits. */
async function stopIfInterrupted() {
  await setImmediate();
  if (interrupted) throw new Error("The sweep was interrupted.");
}

type Setting = {
  readonly args: string[];
  readonly read: () => string;
  readonly value: string;
};

/** Sets the simulator up for a sweep, and puts back what it found, whatever happens in between. */
async function withDeviceSettings(
  input: { bin: string; forwarded: string[]; textSize?: string; orientation?: string },
  scenes: readonly (() => Promise<void>)[],
) {
  const { bin, forwarded, textSize, orientation } = input;
  const undo: Setting[] = [];
  const readTextSize = () =>
    parseTextSize(runAgentDevice(bin, ["settings", "text-size", "--json"], forwarded));
  const readOrientation = () => orientationOf(takeSnapshot(bin, forwarded, { mayBeCut: true }));
  /** Trusts what the simulator says afterwards, not that the command went through. */
  function apply({ args, read, value }: Setting) {
    runAgentDevice(bin, args, forwarded);
    const now = read();
    if (now !== value) throw new Error(`Asked for ${value} (${args[0]}), but it is ${now}.`);
  }
  async function change(from: Setting, to: Setting) {
    await stopIfInterrupted();
    undo.push(from);
    apply(to);
  }
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => (interrupted = true));
  }
  try {
    if (textSize) {
      const size = (value: string): Setting => ({
        args: ["settings", "text-size", value],
        read: readTextSize,
        value,
      });
      await change(size(readTextSize()), size(textSize));
    }
    if (orientation) {
      const side = (value: string): Setting => ({
        args: ["orientation", ORIENTATIONS[value]!],
        read: readOrientation,
        value,
      });
      const before = readOrientation();
      if (before !== orientation) await change(side(before), side(orientation));
    }
    for (const scene of scenes) {
      await stopIfInterrupted();
      await scene();
    }
    await stopIfInterrupted();
  } finally {
    for (const setting of undo.reverse()) await restore(() => apply(setting));
  }
}

/** Another Ctrl+C ends this command as well, and the simulator may still be busy with the last one. */
async function restore(apply: () => void, tries = 12) {
  try {
    apply();
  } catch (error) {
    if (tries > 1) {
      await setTimeout(3000);
      return restore(apply, tries - 1);
    }
    process.exitCode = 1;
    console.error(`Could not restore the simulator: ${String(error)}`);
  }
}

function loadCaptures(dir: string, label: string): Map<string, AuditCapture> {
  if (!fs.existsSync(dir)) {
    throw new Error(`${label} directory does not exist: ${dir}`);
  }
  const out = new Map<string, AuditCapture>();
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith(".json")) continue;
    const capture = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as AuditCapture;
    assertSafeScreenName(capture.screen);
    out.set(capture.screen, capture);
  }
  if (out.size === 0) {
    throw new Error(`${label} directory contains no audit capture JSON files: ${dir}`);
  }
  return out;
}

async function main() {
  const { own, forwarded } = splitDashDash(process.argv.slice(2));
  const { values, positionals } = parseArgs({
    args: own,
    options: {
      screen: { type: "string" },
      scenes: { type: "string" },
      themes: { type: "string", default: "light,dark" },
      "text-size": { type: "string" },
      orientation: { type: "string" },
      out: { type: "string" },
      dir: { type: "string" },
      before: { type: "string" },
      after: { type: "string" },
      "agent-device": { type: "string", default: "agent-device" },
      "fail-on-regression": { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });

  const [command] = positionals;
  if (values.help || !command) {
    console.log(usage);
    return;
  }

  const bin = values["agent-device"]!;

  if (command === "capture") {
    if (!values.screen || !values.out) throw new Error("capture requires --screen and --out.");
    const outDir = path.resolve(values.out);
    const reportPath = startReport(outDir);
    const capture = await captureScreen({
      bin,
      forwarded,
      screen: values.screen,
      outDir,
      expect: (snapshot) => assertAnyPreviewMarker(snapshot, allScenes),
    });
    fs.writeFileSync(reportPath, renderMarkdownReport([capture]), "utf8");
    const failures = capture.checks.filter((c) => !c.pass).length + capture.findings.length;
    console.log(`Captured ${capture.screen}: ${failures} issue(s). Report: ${reportPath}`);
    if (failures > 0) process.exitCode = 1;
    return;
  }

  if (command === "sweep") {
    if (!values.out) throw new Error("sweep requires --out.");
    const outDir = path.resolve(values.out);
    const chosenScenes =
      values.scenes === "all"
        ? [...allScenes]
        : values.scenes
          ? values.scenes
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : ["threads", "thread", "composer", "permission", "question", "offline", "catalog"];
    if (chosenScenes.length === 0) throw new Error("sweep requires at least one scene.");
    for (const s of chosenScenes) {
      if (!(allScenes as readonly string[]).includes(s)) {
        throw new Error(`Unknown preview scene: ${s}`);
      }
    }
    const themes = values
      .themes!.split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
    if (themes.length === 0) throw new Error("sweep requires at least one theme.");
    for (const theme of themes) {
      if (!VALID_THEMES.has(theme)) {
        throw new Error(`Unknown theme "${theme}". Expected: light, dark.`);
      }
    }
    const { orientation } = values;
    if (orientation !== undefined && !(orientation in ORIENTATIONS)) {
      throw new Error(`Unknown orientation "${orientation}". Expected: portrait, landscape.`);
    }
    const textSize = values["text-size"];
    const captures: AuditCapture[] = [];
    const reportPath = startReport(outDir);
    const planned = chosenScenes.flatMap((scene) =>
      themes.map((theme) => {
        const screen = [scene, theme, textSize, orientation].filter(Boolean).join("-");
        return { scene, theme, screen };
      }),
    );
    for (const { screen } of planned) removeCapture(outDir, screen);

    await withDeviceSettings(
      { bin, forwarded, textSize, orientation },
      planned.map(({ scene, theme, screen }) => async () => {
        captures.push(
          await captureScene({ bin, forwarded, scene, theme, screen, outDir, orientation }),
        );
      }),
    );

    fs.writeFileSync(reportPath, renderMarkdownReport(captures), "utf8");
    const totalFailures = captures.reduce(
      (sum, c) => sum + c.checks.filter((item) => !item.pass).length + c.findings.length,
      0,
    );
    console.log(
      `Swept ${captures.length} screen(s): ${totalFailures} total issue(s). Report: ${reportPath}`,
    );
    if (totalFailures > 0) process.exitCode = 1;
    return;
  }

  if (command === "compare") {
    if (!values.before || !values.after || !values.out) {
      throw new Error("compare requires --before, --after, and --out.");
    }
    const beforeDir = path.resolve(values.before);
    const afterDir = path.resolve(values.after);
    const outDir = path.resolve(values.out);
    const beforeMap = loadCaptures(beforeDir, "--before");
    const afterMap = loadCaptures(afterDir, "--after");
    fs.mkdirSync(outDir, { recursive: true });
    const diffs: ScreenDiff[] = [];

    const allScreens = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort();
    for (const screen of allScreens) {
      const before = beforeMap.get(screen);
      const after = afterMap.get(screen) ?? failedCapture(screen, "missing in --after");
      const baseline: AuditCapture = before ?? {
        screen,
        viewport: after.viewport,
        checks: [],
        findings: [],
      };
      diffs.push(diffCaptures(baseline, after));
      const outPath = path.join(outDir, `${screen}-diff.png`);
      fs.rmSync(outPath, { force: true });
      if (!wasCaptured(baseline) || !wasCaptured(after)) continue;
      const beforePng = path.join(beforeDir, `${screen}.png`);
      const afterPng = path.join(afterDir, `${screen}.png`);
      if (fs.existsSync(beforePng) && fs.existsSync(afterPng)) {
        await renderComparisonImage({
          beforePng,
          afterPng,
          outPath,
          beforeBoxes: collectOverlayBoxes(baseline),
          afterBoxes: collectOverlayBoxes(after),
          afterPassed: capturePassed(after),
          screen,
          beforeViewport: baseline.viewport,
          afterViewport: after.viewport,
        });
      }
    }

    const reportPath = path.join(outDir, "report.md");
    fs.writeFileSync(reportPath, renderDiffReport(diffs), "utf8");
    const regressions = diffs.reduce((sum, d) => sum + d.regressions.length, 0);
    console.log(
      `Compared ${diffs.length} screen(s): ${regressions} regression(s). Report: ${reportPath}`,
    );
    if (values["fail-on-regression"] && regressions > 0) process.exitCode = 1;
    return;
  }

  if (command === "report") {
    if (!values.dir || !values.out) throw new Error("report requires --dir and --out.");
    const dir = path.resolve(values.dir);
    const outDir = path.resolve(values.out);
    const captures = [...loadCaptures(dir, "--dir").values()];
    fs.mkdirSync(outDir, { recursive: true });
    for (const capture of captures) {
      const pngPath = path.join(dir, `${capture.screen}.png`);
      const outPath = path.join(outDir, `${capture.screen}-annotated.png`);
      fs.rmSync(outPath, { force: true });
      if (wasCaptured(capture) && fs.existsSync(pngPath)) {
        await renderAnnotatedImage({
          pngPath,
          outPath,
          boxes: collectOverlayBoxes(capture),
          passed: capturePassed(capture),
          title: capture.screen,
          viewport: capture.viewport,
        });
      }
    }
    const reportPath = path.join(outDir, "report.md");
    fs.writeFileSync(reportPath, renderMarkdownReport(captures), "utf8");
    console.log(`Rendered report for ${captures.length} screen(s): ${reportPath}`);
    return;
  }

  throw new Error(`Unknown command: ${command}\n\n${usage}`);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
