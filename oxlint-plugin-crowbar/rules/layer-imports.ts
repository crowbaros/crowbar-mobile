import path from "node:path";
import { defineRule, type ESTree } from "@oxlint/plugins";
import { isTestFile, normalizePath, unwrapExpression } from "../utils.ts";

const NODE_BUILTINS = new Set([
  "assert",
  "buffer",
  "child_process",
  "crypto",
  "events",
  "fs",
  "http",
  "https",
  "module",
  "net",
  "os",
  "path",
  "process",
  "sqlite",
  "stream",
  "timers",
  "url",
  "util",
  "worker_threads",
]);

function resolveTarget(filename: string, source: string): string {
  if (!source.startsWith(".")) return source;
  return normalizePath(path.posix.resolve(path.posix.dirname(filename), source));
}

function checkImport(filename: string, source: string): string | null {
  const resolved = resolveTarget(filename, source);

  if (filename.includes("/packages/contracts/src/")) {
    if (source === "zod") return null;
    if (source.startsWith(".") && resolved.includes("/packages/contracts/src/")) return null;
    return `packages/contracts must stay pure (zod and sibling modules in contracts/src only); cannot import "${source}".`;
  }

  if (filename.includes("/packages/client-runtime/src/")) {
    if (
      source === "react" ||
      source === "react-native" ||
      source.startsWith("expo") ||
      source.startsWith("@react-navigation/") ||
      source.startsWith("node:") ||
      NODE_BUILTINS.has(source.split("/")[0] ?? "") ||
      resolved.includes("/apps/")
    ) {
      return `packages/client-runtime is platform-agnostic; inject a port instead of importing "${source}".`;
    }
    return null;
  }

  if (filename.includes("/apps/mobile/src/design/")) {
    if (
      /\/apps\/mobile\/src\/(?:components\/ui|native|layout|features|router|preview)(?:\/|$)/.test(
        resolved,
      )
    ) {
      return `design/ is the lowest mobile layer and cannot import "${source}".`;
    }
    return null;
  }

  if (filename.includes("/apps/mobile/src/components/ui/")) {
    if (/\/apps\/mobile\/src\/(?:native|layout|features|router|preview)(?:\/|$)/.test(resolved)) {
      return `components/ui/ cannot depend on higher app layers ("${source}").`;
    }
    return null;
  }

  if (filename.includes("/apps/mobile/src/native/")) {
    if (/\/apps\/mobile\/src\/(?:layout|features|router|preview)(?:\/|$)/.test(resolved)) {
      return `native/ ports cannot depend on layout, features, router, or preview ("${source}").`;
    }
    return null;
  }

  if (filename.includes("/apps/mobile/src/layout/")) {
    if (/\/apps\/mobile\/src\/(?:features|router|preview)(?:\/|$)/.test(resolved)) {
      return `layout/ cannot import feature screens, router, or preview modules ("${source}").`;
    }
    return null;
  }

  if (filename.includes("/apps/mobile/src/features/")) {
    if (
      /\/apps\/mobile\/src\/(?:native|preview)(?:\/|$)/.test(resolved) ||
      /\/apps\/mobile\/modules(?:\/|$)/.test(resolved) ||
      /\/apps\/mobile\/src\/router\/App(?:\.tsx?)?$/.test(resolved) ||
      source === "expo-sqlite" ||
      source.startsWith("expo-sqlite/") ||
      source === "expo-secure-store" ||
      source.startsWith("expo-secure-store/")
    ) {
      return `features/ must go through layout/session or components/ui instead of importing "${source}" directly.`;
    }
  }
  return null;
}

function literalString(node: unknown): string | null {
  const expr = unwrapExpression(node);
  return expr?.type === "Literal" && typeof expr.value === "string" ? expr.value : null;
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Enforce downward dependency boundaries across packages and mobile layers.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (isTestFile(filename)) return {};

    function reportIfBad(node: ESTree.Node, source: string | null) {
      if (!source) return;
      const violation = checkImport(filename, source);
      if (violation) context.report({ node, message: violation });
    }

    function inspectStatic(
      node: ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration | ESTree.ExportAllDeclaration,
    ) {
      const source = node.source?.value;
      if (typeof source === "string") reportIfBad(node.source!, source);
    }

    return {
      ImportDeclaration: inspectStatic,
      ExportNamedDeclaration: inspectStatic,
      ExportAllDeclaration: inspectStatic,
      ImportExpression(node) {
        reportIfBad(node.source, literalString(node.source));
      },
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (callee?.type === "Identifier" && callee.name === "require") {
          reportIfBad(node.arguments[0] ?? node, literalString(node.arguments[0]));
        }
      },
    };
  },
});
