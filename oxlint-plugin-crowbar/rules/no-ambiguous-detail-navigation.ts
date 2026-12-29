import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, unwrapExpression } from "../utils.ts";

const DETAIL_ROUTES = new Set(["Thread"]);

const MESSAGE =
  'Ambiguous `navigate("Thread", ...)` pushes or updates in place depending on the top route. Use explicit helpers in router/navigation.ts (selectThread / replaceNewWithThread).';

function calleeName(callee: ESTree.Node): string | null {
  const expr = unwrapExpression(callee);
  if (!expr) return null;
  if (expr.type === "Identifier") return expr.name;
  if (expr.type === "MemberExpression" && !expr.computed) {
    return getPropertyName(expr.property);
  }
  return null;
}

function targetRouteName(arg: unknown): string | null {
  const expr = unwrapExpression(arg);
  if (!expr) return null;
  if (expr.type === "Literal" && typeof expr.value === "string") return expr.value;
  if (expr.type === "ObjectExpression") {
    for (const prop of expr.properties) {
      if (prop.type !== "Property") continue;
      if (getPropertyName(prop.key) !== "name") continue;
      const val = unwrapExpression(prop.value);
      if (val?.type === "Literal" && typeof val.value === "string") return val.value;
    }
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
        const routeName = targetRouteName(node.arguments[0]);
        if (!routeName || !DETAIL_ROUTES.has(routeName)) return;
        context.report({ node, message: MESSAGE });
      },
    };
  },
});
