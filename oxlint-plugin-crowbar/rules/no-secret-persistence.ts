import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath, unwrapExpression } from "../utils.ts";

const SINK_METHODS = new Set([
  "draft",
  "setItem",
  "setItemSync",
  "log",
  "info",
  "warn",
  "error",
  "debug",
  "runSync",
  "execSync",
]);

function mentionsSecretContext(text: string): boolean {
  return /\b(?:answer_secret|PrivateAnswer|secretValues|secretAnswer)\b/.test(text);
}

function isSecretSink(callee: ESTree.Node): string | null {
  const expr = unwrapExpression(callee);
  if (!expr || expr.type !== "MemberExpression") return null;
  const prop = getPropertyName(expr.property);
  if (!prop || !SINK_METHODS.has(prop)) return null;
  return prop;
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
        const sink = isSecretSink(node.callee);
        if (!sink) return;
        context.report({
          node: node.callee,
          message: `Do not call "${sink}" inside secret-handling code; private prompt values must remain memory-only and never be logged, drafted, or persisted.`,
        });
      },
    };
  },
});
