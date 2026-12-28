import path from "node:path";
import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath, unwrapExpression } from "../utils.ts";

function isAllowedPreviewFile(filename: string): boolean {
  return (
    isTestFile(filename) ||
    filename.includes("/apps/mobile/src/preview/") ||
    filename.endsWith("/apps/mobile/index.ts") ||
    filename.endsWith("/apps/mobile/app.config.ts") ||
    filename.includes("/scripts/")
  );
}

function targetsPreview(filename: string, source: string): boolean {
  if (/(?:^|\/)preview(?:\/|$)/.test(source)) return true;
  if (!source.startsWith(".")) return false;
  const resolved = normalizePath(path.posix.resolve(path.posix.dirname(filename), source));
  return resolved.includes("/apps/mobile/src/preview/");
}

function literalString(node: unknown): string | null {
  const expr = unwrapExpression(node);
  if (!expr) return null;
  if (expr.type === "Literal" && typeof expr.value === "string") return expr.value;
  if (expr.type === "TemplateLiteral" && expr.expressions.length === 0) {
    return expr.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

const IMPORT_MSG =
  "Simulator preview modules may only be imported from apps/mobile/index.ts or apps/mobile/src/preview/.";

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

    function checkSource(node: ESTree.Node, source: string | null) {
      if (source && targetsPreview(filename, source)) {
        context.report({ node, message: IMPORT_MSG });
      }
    }

    function checkStatic(
      node: ESTree.ImportDeclaration | ESTree.ExportNamedDeclaration | ESTree.ExportAllDeclaration,
    ) {
      const source = node.source?.value;
      if (typeof source === "string") checkSource(node.source!, source);
    }

    return {
      ImportDeclaration: checkStatic,
      ExportNamedDeclaration: checkStatic,
      ExportAllDeclaration: checkStatic,
      ImportExpression(node) {
        checkSource(node.source, literalString(node.source));
      },
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (callee?.type === "Identifier" && callee.name === "require") {
          checkSource(node.arguments[0] ?? node, literalString(node.arguments[0]));
        }
      },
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
