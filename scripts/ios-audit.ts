import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { parseArgs } from "node:util";
import { scenes as allScenes } from "../apps/mobile/src/preview/scenes.ts";
import { renderAnnotatedImage, renderComparisonImage } from "./ios-audit/annotate.ts";
import {
  assertAnyPreviewMarker,
  assertPreviewSceneLoaded,
  assertPreviewSheetLoaded,
  assertSafeScreenName,
  capturePassed,
  collectOverlayBoxes,
  diffCaptures,
  evaluateLayout,
  failedCapture,
  parseAuditEnvelope,
  parseSnapshotEnvelope,
  parseTextSize,
  renderDiffReport,
  renderMarkdownReport,
  withoutScrollClipped,
  type AuditCapture,
  type ScreenDiff,
  type Snapshot,
} from "./ios-audit/checks.ts";

const APP_ID = "org.crowbaros.crowbar.dev";
const VALID_THEMES = new Set(["light", "dark"]);
/** A sheet hides the app behind it, and the preview's marker with it. Its title says that it is up. */
const SHEET_TITLES: Record<string, string> = { settings: "Settings", model: "Model and access" };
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
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function takeSnapshot(bin: string, forwarded: string[], ...flags: string[]): Snapshot {
  return parseSnapshotEnvelope(runAgentDevice(bin, ["snapshot", "--json", ...flags], forwarded));
}

async function captureScreen(input: {
  bin: string;
  forwarded: string[];
  screen: string;
  outDir: string;
  /** Throws unless the snapshot shows what this capture is for. */
  expect: (snapshot: Snapshot) => void;
}): Promise<AuditCapture> {
  assertSafeScreenName(input.screen);
  const snapshot = takeSnapshot(input.bin, input.forwarded);
  input.expect(snapshot);

  fs.mkdirSync(input.outDir, { recursive: true });
  const pngPath = path.join(input.outDir, `${input.screen}.png`);
  const jsonPath = path.join(input.outDir, `${input.screen}.json`);
  const annotatedPath = path.join(input.outDir, `${input.screen}-annotated.png`);
  runAgentDevice(input.bin, ["screenshot", pngPath], input.forwarded);
  const auditRaw = runAgentDevice(input.bin, ["audit", "--json"], input.forwarded);

  const checks = evaluateLayout(snapshot, APP_ID);
  const { findings: found, limitations } = parseAuditEnvelope(auditRaw);
  const { findings, clippedByScrolling } = withoutScrollClipped(
    found,
    takeSnapshot(input.bin, input.forwarded, "--raw"),
  );
  const capture: AuditCapture = {
    screen: input.screen,
    viewport: snapshot.viewport,
    checks,
    findings,
    ...(clippedByScrolling.length > 0 ? { clippedByScrolling } : {}),
    ...(limitations.length > 0 ? { limitations } : {}),
  };

  fs.writeFileSync(jsonPath, JSON.stringify(capture, null, 2) + "\n", "utf8");
  await renderAnnotatedImage({
    pngPath,
    outPath: annotatedPath,
    boxes: collectOverlayBoxes(capture),
    passed: capturePassed(capture),
    title: input.screen,
    viewport: capture.viewport,
  });
  return capture;
}

/** A scene that fails is a failure in the report, and the next one still gets its turn. */
async function captureScene(input: {
  bin: string;
  forwarded: string[];
  scene: string;
  theme: string;
  screen: string;
  outDir: string;
}): Promise<AuditCapture> {
  const { bin, forwarded, scene, theme, screen, outDir } = input;
  const sheetTitle = SHEET_TITLES[scene];
  function show(name: string) {
    // Held, because a turn that keeps writing never settles.
    const url = `crowbar-dev://preview/${name}/${theme}/held`;
    runAgentDevice(bin, ["open", APP_ID, url], forwarded);
    runAgentDevice(bin, ["wait", "stable", "400", "10000"], forwarded);
  }
  assertSafeScreenName(screen);
  for (const suffix of [".png", ".json", "-annotated.png"]) {
    fs.rmSync(path.join(outDir, screen + suffix), { force: true });
  }
  try {
    if (sheetTitle) {
      // Proves that no earlier sheet is up, so the one that follows came from this link.
      show("threads");
      assertPreviewSceneLoaded(takeSnapshot(bin, forwarded), "threads", theme, true);
    }
    show(scene);
    return await captureScreen({
      bin,
      forwarded,
      screen,
      outDir,
      expect: (snapshot) =>
        sheetTitle
          ? assertPreviewSheetLoaded(snapshot, scene, sheetTitle)
          : assertPreviewSceneLoaded(snapshot, scene, theme, true),
    });
  } catch (error) {
    const capture = failedCapture(screen, error instanceof Error ? error.message : String(error));
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(outDir, `${screen}.json`),
      JSON.stringify(capture, null, 2) + "\n",
      "utf8",
    );
    console.error(`FAILED ${screen}: ${capture.checks[0]!.detail}`);
    return capture;
  }
}

/** Sets the simulator up for a sweep, and puts back what it found, whatever happens in between. */
async function withDeviceSettings(
  input: { bin: string; forwarded: string[]; textSize?: string; orientation?: string },
  scenes: readonly (() => Promise<void>)[],
) {
  const { bin, forwarded, textSize, orientation } = input;
  const undo: string[][] = [];
  function set(args: string[], previous: string[]) {
    undo.push(previous);
    runAgentDevice(bin, args, forwarded);
  }
  // Ctrl+C reaches agent-device too, which ends the command under way. The sweep then stops itself.
  let interrupted = false;
  process.on("SIGINT", () => (interrupted = true));
  try {
    if (textSize) {
      const raw = runAgentDevice(bin, ["settings", "text-size", "--json"], forwarded);
      set(["settings", "text-size", textSize], ["settings", "text-size", parseTextSize(raw)]);
    }
    if (orientation) {
      const { width, height } = takeSnapshot(bin, forwarded).viewport;
      const before = width > height ? "landscape" : "portrait";
      set(["orientation", ORIENTATIONS[orientation]!], ["orientation", ORIENTATIONS[before]!]);
    }
    for (const scene of scenes) {
      await scene();
      await setImmediate();
      if (interrupted) throw new Error("The sweep was interrupted.");
    }
  } finally {
    for (const args of undo.reverse()) {
      try {
        runAgentDevice(bin, args, forwarded);
      } catch (error) {
        process.exitCode = 1;
        console.error(`Could not restore "${args.join(" ")}": ${String(error)}`);
      }
    }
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
    const capture = await captureScreen({
      bin,
      forwarded,
      screen: values.screen,
      outDir: path.resolve(values.out),
      expect: (snapshot) => assertAnyPreviewMarker(snapshot, allScenes),
    });
    const reportPath = path.join(path.resolve(values.out), "report.md");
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

    await withDeviceSettings(
      { bin, forwarded, textSize, orientation },
      chosenScenes.flatMap((scene) =>
        themes.map((theme) => async () => {
          const screen = [scene, theme, textSize, orientation].filter(Boolean).join("-");
          captures.push(await captureScene({ bin, forwarded, scene, theme, screen, outDir }));
        }),
      ),
    );

    const reportPath = path.join(outDir, "report.md");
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
      const after = afterMap.get(screen);
      if (!after) {
        diffs.push({
          screen,
          beforeFailures: before
            ? before.checks.filter((c) => !c.pass).length + before.findings.length
            : 0,
          afterFailures: 1,
          regressions: [`missing capture in after: ${screen}`],
          fixed: [],
          unchanged: [],
        });
        continue;
      }
      const baseline: AuditCapture = before ?? {
        screen,
        viewport: after.viewport,
        checks: [],
        findings: [],
      };
      diffs.push(diffCaptures(baseline, after));
      const beforePng = path.join(beforeDir, `${screen}.png`);
      const afterPng = path.join(afterDir, `${screen}.png`);
      if (fs.existsSync(beforePng) && fs.existsSync(afterPng)) {
        await renderComparisonImage({
          beforePng,
          afterPng,
          outPath: path.join(outDir, `${screen}-diff.png`),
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
      if (fs.existsSync(pngPath)) {
        await renderAnnotatedImage({
          pngPath,
          outPath: path.join(outDir, `${capture.screen}-annotated.png`),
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
