import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

type Case = {
  name: string;
  rule: string;
  filename: string;
  code: string;
  valid: boolean;
};

const cases: Case[] = [
  {
    name: "layer-imports allows contracts importing zod",
    rule: "crowbar/layer-imports",
    filename: "packages/contracts/src/sample.ts",
    code: 'import { z } from "zod";\nexport const x = z.string();\n',
    valid: true,
  },
  {
    name: "layer-imports rejects client-runtime importing react-native",
    rule: "crowbar/layer-imports",
    filename: "packages/client-runtime/src/sample.ts",
    code: 'import { View } from "react-native";\nexport const x = View;\n',
    valid: false,
  },
  {
    name: "layer-imports rejects features importing native/",
    rule: "crowbar/layer-imports",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import { createAuth } from "../native/auth";\nexport const x = createAuth;\n',
    valid: false,
  },
  {
    name: "no-feature-device-branching rejects Platform in features",
    rule: "crowbar/no-feature-device-branching",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import { Platform } from "react-native";\nexport const ios = Platform.OS === "ios";\n',
    valid: false,
  },
  {
    name: "no-feature-device-branching allows Platform in layout",
    rule: "crowbar/no-feature-device-branching",
    filename: "apps/mobile/src/layout/Shell.tsx",
    code: 'import { Platform } from "react-native";\nexport const ios = Platform.OS === "ios";\n',
    valid: true,
  },
  {
    name: "no-ambiguous-detail-navigation rejects navigate('Thread')",
    rule: "crowbar/no-ambiguous-detail-navigation",
    filename: "apps/mobile/src/features/Threads.tsx",
    code: 'navigation.navigate("Thread", { id: "1" });\n',
    valid: false,
  },
  {
    name: "no-ambiguous-detail-navigation allows selectThread helper",
    rule: "crowbar/no-ambiguous-detail-navigation",
    filename: "apps/mobile/src/features/Threads.tsx",
    code: 'selectThread(navigation, "1");\n',
    valid: true,
  },
  {
    name: "no-manual-memo rejects useMemo in mobile src",
    rule: "crowbar/no-manual-memo",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import { useMemo } from "react";\nexport function f(x: number) { return useMemo(() => x + 1, [x]); }\n',
    valid: false,
  },
  {
    name: "no-manual-memo rejects use no memo directive",
    rule: "crowbar/no-manual-memo",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'export function f() { "use no memo"; return 1; }\n',
    valid: false,
  },
  {
    name: "no-unreasoned-state-sync rejects bare useEffect",
    rule: "crowbar/no-unreasoned-state-sync",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import { useEffect } from "react";\nexport function f() { useEffect(() => {}, []); }\n',
    valid: false,
  },
  {
    name: "no-unreasoned-state-sync allows reasoned suppression",
    rule: "crowbar/no-unreasoned-state-sync",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import { useEffect } from "react";\nexport function f() {\n  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- subscribe to external native listener\n  useEffect(() => {}, []);\n}\n',
    valid: true,
  },
  {
    name: "no-low-value-comments rejects divider comments",
    rule: "crowbar/no-low-value-comments",
    filename: "apps/mobile/src/features/Sample.ts",
    code: "// -------- helpers --------\nexport const x = 1;\n",
    valid: false,
  },
  {
    name: "require-suppression-reason rejects unreasoned oxlint-disable",
    rule: "crowbar/require-suppression-reason",
    filename: "apps/mobile/src/features/Sample.ts",
    code: "// oxlint-disable-next-line no-console\nconsole.log(1);\n",
    valid: false,
  },
  {
    name: "require-suppression-reason allows suppression with -- reason",
    rule: "crowbar/require-suppression-reason",
    filename: "apps/mobile/src/features/Sample.ts",
    code: "// oxlint-disable-next-line no-console -- CLI output\nconsole.log(1);\n",
    valid: true,
  },
  {
    name: "no-hermes-unsupported-apis rejects Array#toSorted",
    rule: "crowbar/no-hermes-unsupported-apis",
    filename: "apps/mobile/src/features/Sample.ts",
    code: "export const s = [3, 1, 2].toSorted();\n",
    valid: false,
  },
  {
    name: "no-raw-colors rejects hex literal in features",
    rule: "crowbar/no-raw-colors",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'export const c = "#080D12";\n',
    valid: false,
  },
  {
    name: "no-raw-colors allows hex literal in design/tokens.ts",
    rule: "crowbar/no-raw-colors",
    filename: "apps/mobile/src/design/tokens.ts",
    code: 'export const canvas = "#080D12";\n',
    valid: true,
  },
  {
    name: "no-raw-ui-primitives rejects Pressable in features",
    rule: "crowbar/no-raw-ui-primitives",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import { Pressable } from "react-native";\nexport const P = Pressable;\n',
    valid: false,
  },
  {
    name: "no-primitive-restyle rejects backgroundColor on Action in features",
    rule: "crowbar/no-primitive-restyle",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'export const x = <Action style={{ backgroundColor: c.accent }} title="Go" onPress={() => {}} />;\n',
    valid: false,
  },
  {
    name: "no-secret-persistence rejects drafting inside answer_secret file",
    rule: "crowbar/no-secret-persistence",
    filename: "apps/mobile/src/features/Prompts.tsx",
    code: 'export function PrivateAnswer(machine: { draft: (k: string, v: string) => void }) { machine.draft("k", "v"); }\n',
    valid: false,
  },
  {
    name: "no-preview-in-production rejects preview import in features",
    rule: "crowbar/no-preview-in-production",
    filename: "apps/mobile/src/features/Sample.ts",
    code: 'import { scenes } from "../preview/scenes";\nexport const s = scenes;\n',
    valid: false,
  },
  {
    name: "no-real-time-wait-in-tests rejects setTimeout in tests",
    rule: "crowbar/no-real-time-wait-in-tests",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: "export const f = () => setTimeout(() => {}, 10);\n",
    valid: false,
  },
  {
    name: "no-polling-loop-in-tests rejects while await Promise.resolve loop",
    rule: "crowbar/no-polling-loop-in-tests",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: "export async function f(ready: () => boolean) { while (!ready()) { await Promise.resolve(); } }\n",
    valid: false,
  },
  {
    name: "no-wall-clock-in-tests rejects Date.now() in tests",
    rule: "crowbar/no-wall-clock-in-tests",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: "export const now = () => Date.now();\n",
    valid: false,
  },
  {
    name: "no-test-timeout-or-unreasoned-skip rejects test.skip without quarantine",
    rule: "crowbar/no-test-timeout-or-unreasoned-skip",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: 'test.skip("broken", () => {});\n',
    valid: false,
  },
  {
    name: "no-test-timeout-or-unreasoned-skip allows quarantined test.skip",
    rule: "crowbar/no-test-timeout-or-unreasoned-skip",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: '// quarantine: #42 awaiting upstream fix\ntest.skip("broken", () => {});\n',
    valid: true,
  },
  {
    name: "layer-imports rejects contracts escaping via relative path",
    rule: "crowbar/layer-imports",
    filename: "packages/contracts/src/sample.ts",
    code: 'export { Client } from "../../client-runtime/src/client";\n',
    valid: false,
  },
  {
    name: "layer-imports rejects native importing features",
    rule: "crowbar/layer-imports",
    filename: "apps/mobile/src/native/sample.ts",
    code: 'import { Threads } from "../features/Threads";\nexport const x = Threads;\n',
    valid: false,
  },
  {
    name: "layer-imports rejects client-runtime importing bare fs",
    rule: "crowbar/layer-imports",
    filename: "packages/client-runtime/src/sample.ts",
    code: 'import fs from "fs";\nexport const x = fs;\n',
    valid: false,
  },
  {
    name: "no-preview-in-production rejects require() of preview",
    rule: "crowbar/no-preview-in-production",
    filename: "apps/mobile/src/features/Sample.ts",
    code: 'export const p = () => require("../preview/Preview");\n',
    valid: false,
  },
  {
    name: "no-preview-in-production rejects dynamic import() of preview",
    rule: "crowbar/no-preview-in-production",
    filename: "apps/mobile/src/features/Sample.ts",
    code: 'export const p = () => import("../preview/host");\n',
    valid: false,
  },
  {
    name: "no-feature-device-branching rejects namespace react-native import",
    rule: "crowbar/no-feature-device-branching",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import * as RN from "react-native";\nexport const x = RN.Platform.OS;\n',
    valid: false,
  },
  {
    name: "no-ambiguous-detail-navigation rejects object-form navigate({ name: 'Thread' })",
    rule: "crowbar/no-ambiguous-detail-navigation",
    filename: "apps/mobile/src/features/Threads.tsx",
    code: 'navigation.navigate({ name: "Thread", params: { id: "1" } });\n',
    valid: false,
  },
  {
    name: "no-primitive-restyle rejects StyleSheet.create chrome passed to primitive",
    rule: "crowbar/no-primitive-restyle",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import { StyleSheet } from "react-native";\nconst s = StyleSheet.create({ box: { backgroundColor: "red" } });\nexport const x = <Action style={s.box} title="Go" onPress={() => {}} />;\n',
    valid: false,
  },
  {
    name: "no-secret-persistence rejects setItemAsync when handling prompt.type === 'secret'",
    rule: "crowbar/no-secret-persistence",
    filename: "apps/mobile/src/features/Prompts.tsx",
    code: 'export function f(prompt: { type: string }, store: { setItemAsync: (k: string, v: string) => void }) { if (prompt.type === "secret") store.setItemAsync("k", "v"); }\n',
    valid: false,
  },
  {
    name: "no-polling-loop-in-tests rejects while loop awaiting new Promise(r => setTimeout(r, 10))",
    rule: "crowbar/no-polling-loop-in-tests",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: "export async function f(ready: () => boolean) { while (!ready()) { await new Promise((r) => setTimeout(r, 10)); } }\n",
    valid: false,
  },
  {
    name: "no-real-time-wait-in-tests rejects setTimeout even when an unrelated tick() exists",
    rule: "crowbar/no-real-time-wait-in-tests",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: 'test("bad", () => { const x = { tick() {} }; x.tick(); setTimeout(() => {}, 10); });\n',
    valid: false,
  },
  {
    name: "no-real-time-wait-in-tests allows setTimeout inside a test with mock.timers.enable",
    rule: "crowbar/no-real-time-wait-in-tests",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: 'test("good", (t) => { t.mock.timers.enable({ apis: ["setTimeout"] }); setTimeout(() => {}, 10); t.mock.timers.tick(10); });\n',
    valid: true,
  },
  {
    name: "no-test-timeout-or-unreasoned-skip rejects string skip, t.skip(), and first-arg timeout",
    rule: "crowbar/no-test-timeout-or-unreasoned-skip",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: 'test("a", { skip: "later" }, () => {});\n',
    valid: false,
  },
  {
    name: "no-test-timeout-or-unreasoned-skip rejects t.skip() without quarantine",
    rule: "crowbar/no-test-timeout-or-unreasoned-skip",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: 'test("a", (t) => { t.skip("later"); });\n',
    valid: false,
  },
  {
    name: "no-test-timeout-or-unreasoned-skip rejects first-arg timeout option",
    rule: "crowbar/no-test-timeout-or-unreasoned-skip",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: "test({ timeout: 500 }, () => {});\n",
    valid: false,
  },
  {
    name: "no-test-timeout-or-unreasoned-skip rejects template-literal skip option",
    rule: "crowbar/no-test-timeout-or-unreasoned-skip",
    filename: "packages/client-runtime/test/sample.test.ts",
    code: 'test("a", { skip: `later` }, () => {});\n',
    valid: false,
  },
  {
    name: "layer-imports rejects any Node builtin such as dns in client-runtime",
    rule: "crowbar/layer-imports",
    filename: "packages/client-runtime/src/sample.ts",
    code: 'import dns from "dns";\nexport const x = dns;\n',
    valid: false,
  },
  {
    name: "no-preview-in-production rejects static template-literal dynamic import",
    rule: "crowbar/no-preview-in-production",
    filename: "apps/mobile/src/features/Sample.ts",
    code: "export const p = () => import(`../preview/host`);\n",
    valid: false,
  },
  {
    name: "no-primitive-restyle catches bottom-of-file StyleSheet.create",
    rule: "crowbar/no-primitive-restyle",
    filename: "apps/mobile/src/features/Sample.tsx",
    code: 'import { StyleSheet } from "react-native";\nexport const x = <Action style={s.box} title="Go" onPress={() => {}} />;\nconst s = StyleSheet.create({ box: { backgroundColor: "red" } });\n',
    valid: false,
  },
  {
    name: "no-secret-persistence covers the module that holds the values",
    rule: "crowbar/no-secret-persistence",
    filename: "apps/mobile/src/features/privateValues.ts",
    code: 'import type { SecretField } from "@crowbar/contracts";\nexport function privateValues(fields: SecretField[]) { console.log(fields); }\n',
    valid: false,
  },
  {
    name: "no-secret-persistence catches case 'secret': handlers",
    rule: "crowbar/no-secret-persistence",
    filename: "apps/mobile/src/features/Prompts.tsx",
    code: 'export function f(kind: string) { switch (kind) { case "secret": console.log("leak"); } }\n',
    valid: false,
  },
];

test("oxlint-plugin-crowbar enforces all custom architectural, UI, security, and test rules", () => {
  const repoRoot = path.resolve(import.meta.dirname, "../..");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "crowbar-oxlint-"));
  try {
    const configPath = path.join(tmpDir, ".oxlintrc.json");
    const pluginPath = path.join(repoRoot, "oxlint-plugin-crowbar", "index.ts");
    const overrides: Array<{ files: string[]; rules: Record<string, string> }> = [];
    const targetFiles: string[] = [];

    for (const [index, item] of cases.entries()) {
      const target = path.join(tmpDir, `case-${index}`, item.filename);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, item.code, "utf8");
      overrides.push({
        files: [`case-${index}/**`],
        rules: { [item.rule]: "error" },
      });
      targetFiles.push(target);
    }

    fs.writeFileSync(
      configPath,
      JSON.stringify({
        jsPlugins: [pluginPath],
        rules: {},
        overrides,
      }),
      "utf8",
    );

    const oxlintBin = path.join(repoRoot, "node_modules", ".bin", "oxlint");
    const run = spawnSync(
      oxlintBin,
      ["--threads", "1", "--format", "json", "--config", configPath, ...targetFiles],
      { cwd: repoRoot, encoding: "utf8" },
    );

    assert.ok(
      run.stdout.trim().startsWith("{"),
      `oxlint failed to emit JSON:\n${run.stderr}\n${run.stdout}`,
    );
    const parsed = JSON.parse(run.stdout) as {
      diagnostics: Array<{ filename?: string; code?: string; message: string; severity?: string }>;
      number_of_files: number;
    };
    assert.equal(parsed.number_of_files, cases.length);

    const byCase = new Map<number, typeof parsed.diagnostics>();
    for (const diag of parsed.diagnostics) {
      if (diag.severity === "warning") continue;
      const match = /case-(\d+)[\\/]/.exec(diag.filename ?? "");
      assert.ok(match, `unexpected diagnostic filename: ${diag.filename}`);
      const idx = Number(match[1]);
      const list = byCase.get(idx) ?? [];
      list.push(diag);
      byCase.set(idx, list);
    }

    for (const [index, item] of cases.entries()) {
      const diags = byCase.get(index) ?? [];
      if (item.valid) {
        assert.equal(
          diags.length,
          0,
          `expected "${item.name}" to pass, got: ${diags.map((d) => `${d.code}: ${d.message}`).join("; ")}`,
        );
      } else {
        assert.ok(
          diags.length > 0,
          `expected "${item.name}" (${item.rule}) to report an error, but it passed`,
        );
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
