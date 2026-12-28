import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, unwrapExpression } from "../utils.ts";

const TIMER_MODULES = new Set(["node:timers/promises", "timers/promises"]);
const TIMER_FUNCTIONS = new Set(["setTimeout", "setInterval"]);

const MESSAGE =
  "Real-time waits make tests slow and flaky. Drive mock.timers with tick() or await a deterministic event/promise instead.";

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow real-time waits (setTimeout, setInterval, timers/promises.setTimeout) in tests.",
    },
  },
  create(context) {
    if (!isTestFile(context.filename)) return {};

    let drivesMockTimers = false;
    const timerCalls: ESTree.Node[] = [];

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
        const expr = unwrapExpression(node.callee);
        if (!expr) return;
        if (expr.type === "MemberExpression" && !expr.computed) {
          const prop = getPropertyName(expr.property);
          if (prop === "tick") {
            drivesMockTimers = true;
            return;
          }
          if (prop && TIMER_FUNCTIONS.has(prop)) {
            timerCalls.push(expr);
          }
          return;
        }
        if (expr.type === "Identifier" && TIMER_FUNCTIONS.has(expr.name)) {
          timerCalls.push(expr);
        }
      },
      "Program:exit"() {
        if (drivesMockTimers) return;
        for (const call of timerCalls) {
          context.report({ node: call, message: MESSAGE });
        }
      },
    };
  },
});
