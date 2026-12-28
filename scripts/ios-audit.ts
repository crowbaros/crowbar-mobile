import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { scenes as allScenes } from "../apps/mobile/src/preview/scenes.ts";
import { renderAnnotatedImage, renderComparisonImage } from "./ios-audit/annotate.ts";
import {
  assertAnyPreviewMarker,
  assertPreviewSceneLoaded,
  assertSafeScreenName,
  capturePassed,
  collectOverlayBoxes,
  diffCaptures,
  evaluateLayout,
  parseAuditEnvelope,
  parseSnapshotEnvelope,
  renderDiffReport,
  renderMarkdownReport,
  type AuditCapture,
  type ScreenDiff,
} from "./ios-audit/checks.ts";

const APP_ID = "org.crowbaros.crowbar.dev";
const VALID_THEMES = new Set(["light", "dark"]);

const usage = `pnpm ios:audit <capture|sweep|compare|report> [options] [-- <agent-device target args...>]

capture   Capture screenshot + snapshot + audit for the current screen.
          --screen <name> --out <dir> --agent-device <bin> -- <targetArgs...>
sweep     Open preview scenes across themes, capture, and run layout/a11y checks.
          [--scenes threads,thread,composer,catalog] [--themes light,dark]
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

async function captureScreen(input: {
  bin: string;
  forwarded: string[];
  screen: string;
  outDir: string;
  expectedPreview?: { readonly scene: string; readonly theme: string };
}): Promise<AuditCapture> {
  assertSafeScreenName(input.screen);
  const snapshotRaw = runAgentDevice(input.bin, ["snapshot", "--json"], input.forwarded);
  const snapshot = parseSnapshotEnvelope(snapshotRaw);
  if (input.expectedPreview) {
    assertPreviewSceneLoaded(snapshot, input.expectedPreview.scene, input.expectedPreview.theme);
  } else {
    assertAnyPreviewMarker(snapshot, allScenes);
  }

  fs.mkdirSync(input.outDir, { recursive: true });
  const pngPath = path.join(input.outDir, `${input.screen}.png`);
  const jsonPath = path.join(input.outDir, `${input.screen}.json`);
  const annotatedPath = path.join(input.outDir, `${input.screen}-annotated.png`);
  for (const stale of [pngPath, jsonPath, annotatedPath]) {
    if (fs.existsSync(stale)) fs.rmSync(stale, { force: true });
  }

  runAgentDevice(input.bin, ["screenshot", pngPath], input.forwarded);
  const auditRaw = runAgentDevice(input.bin, ["audit", "--json"], input.forwarded);

  const checks = evaluateLayout(snapshot, APP_ID);
  const { findings, limitations } = parseAuditEnvelope(auditRaw);
  const capture: AuditCapture = {
    screen: input.screen,
    viewport: snapshot.viewport,
    checks,
    findings,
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
    const chosenScenes = values.scenes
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
    const captures: AuditCapture[] = [];

    for (const scene of chosenScenes) {
      for (const theme of themes) {
        const url = `crowbar-dev://preview/${scene}/${theme}`;
        runAgentDevice(bin, ["open", APP_ID, url], forwarded);
        runAgentDevice(bin, ["wait", "stable", "400", "10000"], forwarded);
        const capture = await captureScreen({
          bin,
          forwarded,
          screen: `${scene}-${theme}`,
          outDir,
          expectedPreview: { scene, theme },
        });
        captures.push(capture);
      }
    }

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
