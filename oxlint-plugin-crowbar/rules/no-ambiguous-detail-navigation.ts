import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, unwrapExpression } from "../utils.ts";

const DETAIL_ROUTES = new Set(["Thread"]);

const MESSAGE =
  'Ambiguous `navigate("Thread", ...)` pushes or updates in place depending on the top route. Use explicit helpers in router/navigation.ts (selectThread / openThread).';

function calleeName(callee: ESTree.Node): string | null {
  const expr = unwrapExpression(callee);
  if (!expr) return null;
  if (expr.type === "Identifier") return expr.name;
  if (expr.type === "MemberExpression" && !expr.computed) {
    return getPropertyName(expr.property);
  }
  return null;
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow ambiguous navigate() calls to detail routes.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (calleeName(node.callee) !== "navigate") return;
        const first = unwrapExpression(node.arguments[0]);
        if (!first || first.type !== "Literal" || typeof first.value !== "string") return;
        if (!DETAIL_ROUTES.has(first.value)) return;
        context.report({ node, message: MESSAGE });
      },
    };
  },
});
