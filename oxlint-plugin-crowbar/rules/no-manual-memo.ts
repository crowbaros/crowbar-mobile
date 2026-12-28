import { defineRule, type ESTree } from "@oxlint/plugins";
import { isTestFile, normalizePath } from "../utils.ts";

const MANUAL_MEMO = new Set(["useCallback", "useMemo", "memo"]);
const MEMO_DIRECTIVES = new Set(["use memo", "use no memo", "use no forget"]);

function memoCallName(callee: ESTree.Node): string | null {
  if (callee.type === "Identifier") {
    return MANUAL_MEMO.has(callee.name) ? callee.name : null;
  }
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "React" &&
    callee.property.type === "Identifier" &&
    MANUAL_MEMO.has(callee.property.name)
  ) {
    return callee.property.name;
  }
  return null;
}

export default defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description: "Disallow manual memoization and memo directives in React Compiler files.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (isTestFile(filename) || !filename.includes("/apps/mobile/src/")) return {};

    return {
      ExpressionStatement(node) {
        if (typeof node.directive !== "string" || !MEMO_DIRECTIVES.has(node.directive)) return;
        context.report({
          node,
          message: `Drop "${node.directive}": fix the code so the React Compiler compiles it cleanly instead of overriding it.`,
        });
      },
      CallExpression(node) {
        const name = memoCallName(node.callee);
        if (!name) return;
        context.report({
          node: node.callee,
          message: `Drop ${name}: Expo React Compiler memoizes apps/mobile/src automatically.`,
        });
      },
    };
  },
});
