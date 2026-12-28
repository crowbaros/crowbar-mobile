import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const mobileRoot = fileURLToPath(new URL("..", import.meta.url));
const requireFromMobile = createRequire(path.join(mobileRoot, "package.json"));
const requireFromExpo = createRequire(requireFromMobile.resolve("expo/package.json"));
const babel: {
  transformFileSync: (file: string, options: Record<string, unknown>) => unknown;
} = requireFromExpo("@babel/core");
const babelPresetExpoPath = requireFromExpo.resolve("babel-preset-expo");

type CompilerLoc = { readonly start?: { readonly line?: number } } | null;

type CompilerEvent = {
  readonly kind: string;
  readonly detail?: {
    readonly options?: {
      readonly category?: string;
      readonly reason?: string;
      readonly loc?: CompilerLoc;
      readonly details?: readonly { readonly loc?: CompilerLoc }[];
    };
  };
};

const metroCaller = {
  name: "metro",
  bundler: "metro",
  platform: "ios",
  isDev: false,
  isServer: false,
  isNodeModule: false,
  supportsStaticESM: true,
  supportsReactCompiler: true,
};

const sourceFiles = fs
  .readdirSync(path.join(mobileRoot, "src"), { recursive: true })
  .map(String)
  .filter((file) => /\.tsx?$/.test(file) && !/\.(test\.tsx?|d\.ts)$/.test(file))
  .map((file) => `src/${file.split(path.sep).join("/")}`)
  .sort();

function compilerCheck(file: string): { bailouts: string[]; shadowsGlobalSymbol: boolean } {
  const events: CompilerEvent[] = [];
  const transformed = babel.transformFileSync(path.join(mobileRoot, file), {
    babelrc: false,
    configFile: false,
    cwd: mobileRoot,
    presets: [
      [
        babelPresetExpoPath,
        {
          "react-compiler": {
            logger: {
              logEvent: (_: string, event: CompilerEvent) => events.push(event),
            },
          },
        },
      ],
    ],
    caller: metroCaller,
    code: true,
  }) as { code?: string } | null;
  const code = transformed?.code ?? "";
  const shadowsGlobalSymbol =
    /\b_[^.\s]+\.Symbol\.for\("react\.memo_cache_sentinel"\)/.test(code) ||
    /\b(?:function|const|let|var|class)\s+Symbol\b/.test(code);
  const bailouts = events
    .filter((event) => event.kind === "CompileError" || event.kind === "CompileSkip")
    .map((event) => {
      const line =
        (event.detail?.options?.loc ?? event.detail?.options?.details?.[0]?.loc)?.start?.line ??
        "?";
      return `line ${line}: ${event.detail?.options?.category ?? event.kind} ${event.detail?.options?.reason ?? ""}`.trim();
    });
  return { bailouts, shadowsGlobalSymbol };
}

test("Expo React Compiler compiles every mobile source file with zero bailouts and never shadows global Symbol", () => {
  assert.ok(sourceFiles.length > 0, "expected mobile source files to exist");
  const failures: string[] = [];
  for (const file of sourceFiles) {
    const { bailouts, shadowsGlobalSymbol } = compilerCheck(file);
    if (bailouts.length > 0) {
      failures.push(`${file}:\n  ${bailouts.join("\n  ")}`);
    }
    if (shadowsGlobalSymbol) {
      failures.push(
        `${file}:\n  shadows global Symbol (breaks React Compiler Symbol.for("react.memo_cache_sentinel"))`,
      );
    }
  }
  assert.deepEqual(failures, [], `React Compiler failures:\n${failures.join("\n")}`);
});

test("React Compiler emits compiler-runtime memoization when enabled and omits it when disabled", () => {
  const sample = path.join(mobileRoot, "src/features/Markdown.tsx");
  const transform = (supportsReactCompiler: boolean) => {
    const result = babel.transformFileSync(sample, {
      babelrc: false,
      configFile: false,
      cwd: mobileRoot,
      presets: [babelPresetExpoPath],
      caller: { ...metroCaller, supportsReactCompiler },
      code: true,
    }) as { code?: string } | null;
    return result?.code ?? "";
  };
  assert.match(transform(true), /react\/compiler-runtime/);
  assert.doesNotMatch(transform(false), /react\/compiler-runtime/);
});
