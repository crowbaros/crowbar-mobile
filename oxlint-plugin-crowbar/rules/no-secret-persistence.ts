import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath, unwrapExpression } from "../utils.ts";

const SINK_METHODS = new Set([
  "draft",
  "setItem",
  "setItemSync",
  "setItemAsync",
  "setParams",
  "log",
  "info",
  "warn",
  "error",
  "debug",
  "trace",
  "runSync",
  "runAsync",
  "execSync",
  "execAsync",
]);

const BARE_SINKS = new Set(["draft"]);

function mentionsSecretContext(text: string): boolean {
  return /\b(?:answer_secret|PrivateAnswer|privateValues|PrivateEntry|SecretAnswer|SecretField|secretValues|secretAnswer)\b|\btype\s*[!=]==?\s*["']secret["']|\bcase\s+["']secret["']\s*:/.test(
    text,
  );
}

function secretSinkName(callee: ESTree.Node): string | null {
  const expr = unwrapExpression(callee);
  if (!expr) return null;
  if (expr.type === "Identifier" && BARE_SINKS.has(expr.name)) {
    return expr.name;
  }
  if (expr.type === "MemberExpression") {
    const prop = getPropertyName(expr.property);
    if (prop && SINK_METHODS.has(prop)) return prop;
  }
  return null;
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Prevent persisting, drafting, or logging secret prompt answers.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (
      isTestFile(filename) ||
      !filename.includes("/apps/mobile/src/") ||
      filename.includes("/apps/mobile/src/preview/")
    ) {
      return {};
    }
    if (!mentionsSecretContext(context.sourceCode.text)) return {};

    return {
      CallExpression(node) {
        const sink = secretSinkName(node.callee);
        if (!sink) return;
        context.report({
          node: node.callee,
          message: `Do not call "${sink}" inside secret-handling code; private prompt values must remain memory-only and never be logged, drafted, or persisted.`,
        });
      },
    };
  },
});
