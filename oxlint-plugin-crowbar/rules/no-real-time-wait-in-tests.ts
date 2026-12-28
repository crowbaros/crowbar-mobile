import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, unwrapExpression } from "../utils.ts";

const TIMER_MODULES = new Set(["node:timers/promises", "timers/promises"]);
const TIMER_FUNCTIONS = new Set(["setTimeout", "setInterval"]);
const TEST_FUNCTIONS = new Set(["it", "test"]);

const MESSAGE =
  "Real-time waits make tests slow and flaky. Enable mock.timers in this test and drive it with tick(), or await a deterministic event/promise instead.";

function chainRoot(node: unknown): string | null {
  const expr = unwrapExpression(node);
  if (!expr) return null;
  if (expr.type === "Identifier") return expr.name;
  if (expr.type === "MemberExpression") return chainRoot(expr.object);
  if (expr.type === "CallExpression") return chainRoot(expr.callee);
  return null;
}

function enclosingTestCall(node: ESTree.Node): ESTree.CallExpression | null {
  let current = node.parent;
  while (current) {
    if (current.type === "CallExpression") {
      const root = chainRoot(current.callee);
      if (root && TEST_FUNCTIONS.has(root)) return current;
    }
    current = current.parent;
  }
  return null;
}

function isMockTimersEnable(callee: unknown): boolean {
  const expr = unwrapExpression(callee);
  if (!expr || expr.type !== "MemberExpression" || expr.computed) return false;
  if (getPropertyName(expr.property) !== "enable") return false;
  const obj = unwrapExpression(expr.object);
  if (!obj || obj.type !== "MemberExpression" || obj.computed) return false;
  return getPropertyName(obj.property) === "timers";
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow real-time waits (setTimeout, setInterval, timers/promises.setTimeout) in tests unless mock.timers is enabled in that test.",
    },
  },
  create(context) {
    if (!isTestFile(context.filename)) return {};

    const mockedTests = new Set<ESTree.CallExpression>();
    const pending: Array<{ node: ESTree.Node; scope: ESTree.CallExpression | null }> = [];

    return {
      ImportDeclaration(node) {
        if (!TIMER_MODULES.has(node.source.value)) return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportNamespaceSpecifier") {
            context.report({ node: specifier, message: MESSAGE });
          } else if (specifier.type === "ImportSpecifier") {
            const imported = getPropertyName(specifier.imported);
            if (imported && TIMER_FUNCTIONS.has(imported)) {
              context.report({ node: specifier, message: MESSAGE });
            }
          }
        }
      },
      CallExpression(node) {
        if (isMockTimersEnable(node.callee)) {
          const scope = enclosingTestCall(node);
          if (scope) mockedTests.add(scope);
          return;
        }
        const expr = unwrapExpression(node.callee);
        if (!expr) return;
        if (expr.type === "Identifier" && TIMER_FUNCTIONS.has(expr.name)) {
          pending.push({ node: expr, scope: enclosingTestCall(node) });
          return;
        }
        if (expr.type === "MemberExpression" && !expr.computed) {
          const prop = getPropertyName(expr.property);
          if (prop && TIMER_FUNCTIONS.has(prop)) {
            pending.push({ node: expr, scope: enclosingTestCall(node) });
          }
        }
      },
      "Program:exit"() {
        for (const entry of pending) {
          if (entry.scope && mockedTests.has(entry.scope)) continue;
          context.report({ node: entry.node, message: MESSAGE });
        }
      },
    };
  },
});
