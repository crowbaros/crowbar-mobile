import { defineRule, type ESTree } from "@oxlint/plugins";
import { isTestFile, normalizePath } from "../utils.ts";

function checkImport(filename: string, source: string): string | null {
  if (filename.includes("/packages/contracts/src/")) {
    if (source !== "zod" && !source.startsWith(".")) {
      return `packages/contracts must stay pure (zod and sibling modules only); cannot import "${source}".`;
    }
    return null;
  }
  if (filename.includes("/packages/client-runtime/src/")) {
    if (
      source === "react" ||
      source === "react-native" ||
      source.startsWith("expo") ||
      source.startsWith("@react-navigation/") ||
      source.startsWith("node:")
    ) {
      return `packages/client-runtime is platform-agnostic; inject a port instead of importing "${source}".`;
    }
    return null;
  }
  if (filename.includes("/apps/mobile/src/design/")) {
    if (/(?:^|\/)(?:features|layout|router|native|preview|components\/ui)(?:\/|$)/.test(source)) {
      return `design/ is the lowest mobile layer and cannot import "${source}".`;
    }
    return null;
  }
  if (filename.includes("/apps/mobile/src/components/ui/")) {
    if (/(?:^|\/)(?:features|layout|router|preview)(?:\/|$)/.test(source)) {
      return `components/ui/ cannot depend on higher app layers ("${source}").`;
    }
    return null;
  }
  if (filename.includes("/apps/mobile/src/layout/")) {
    if (/(?:^|\/)(?:features|preview)(?:\/|$)/.test(source)) {
      return `layout/ cannot import feature screens or preview modules ("${source}").`;
    }
    return null;
  }
  if (filename.includes("/apps/mobile/src/features/")) {
    if (
      /^\.\.?\/(?:.*\/)?(?:native|preview|modules)(?:\/|$)/.test(source) ||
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

    function inspect(
      node: ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration | ESTree.ExportAllDeclaration,
    ) {
      const source = node.source?.value;
      if (typeof source !== "string") return;
      const violation = checkImport(filename, source);
      if (violation) context.report({ node: node.source!, message: violation });
    }

    return {
      ImportDeclaration: inspect,
      ExportNamedDeclaration: inspect,
      ExportAllDeclaration: inspect,
    };
  },
});
