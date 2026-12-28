import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath } from "../utils.ts";

function isAllowedPreviewFile(filename: string): boolean {
  return (
    isTestFile(filename) ||
    filename.includes("/apps/mobile/src/preview/") ||
    filename.endsWith("/apps/mobile/index.ts") ||
    filename.endsWith("/apps/mobile/app.config.ts") ||
    filename.includes("/scripts/")
  );
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Prevent simulator preview code or flags from leaking into production paths.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (isAllowedPreviewFile(filename)) return {};

    function checkImport(
      node: ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration | ESTree.ExportAllDeclaration,
    ) {
      const source = node.source?.value;
      if (typeof source !== "string") return;
      if (/(?:^|\/)preview(?:\/|$)/.test(source)) {
        context.report({
          node: node.source!,
          message:
            "Simulator preview modules may only be imported from apps/mobile/index.ts or apps/mobile/src/preview/.",
        });
      }
    }

    return {
      ImportDeclaration: checkImport,
      ExportNamedDeclaration: checkImport,
      ExportAllDeclaration: checkImport,
      MemberExpression(node) {
        const prop = getPropertyName(node.property);
        if (prop === "EXPO_PUBLIC_CROWBAR_PREVIEW") {
          context.report({
            node,
            message:
              "EXPO_PUBLIC_CROWBAR_PREVIEW may only be checked in apps/mobile/index.ts, app.config.ts, preview/, or scripts/.",
          });
        }
      },
    };
  },
});
