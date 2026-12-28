import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath, unwrapExpression } from "../utils.ts";

const EFFECT_HOOKS = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect"]);

const MESSAGE =
  "Reconsider this effect: derive values in render, handle actions in event handlers, or reset state by key. Keep an effect only to sync with an external system (listener, native handle, navigation, connection) and state why via `// oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- <reason>`.";

function isEffectCall(node: ESTree.CallExpression): boolean {
  const expr = unwrapExpression(node.callee);
  if (!expr) return false;
  if (expr.type === "Identifier") return EFFECT_HOOKS.has(expr.name);
  if (expr.type === "MemberExpression" && !expr.computed) {
    const prop = getPropertyName(expr.property);
    return prop !== null && EFFECT_HOOKS.has(prop);
  }
  return false;
}

export default defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description: "Require every React effect hook to state what external system it syncs with.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (isTestFile(filename) || !filename.includes("/apps/mobile/src/")) return {};
    return {
      CallExpression(node) {
        if (isEffectCall(node)) context.report({ node, message: MESSAGE });
      },
    };
  },
});
