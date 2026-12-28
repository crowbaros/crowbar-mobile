import { defineRule } from "@oxlint/plugins";
import { getPropertyName, isIdentifier, isTestFile, unwrapExpression } from "../utils.ts";

const WALL_CLOCK_CALLS = new Set([
  "Date.now",
  "performance.now",
  "process.hrtime",
  "process.hrtime.bigint",
]);

const MESSAGE =
  "Wall-clock reading in a test makes assertions depend on runner load. Inject a fixed timestamp or deterministic clock instead.";

function memberPath(node: unknown): string | null {
  const expr = unwrapExpression(node);
  if (!expr) return null;
  if (expr.type === "Identifier") return expr.name;
  if (expr.type !== "MemberExpression") return null;
  const obj = memberPath(expr.object);
  const prop = getPropertyName(expr.property);
  return obj && prop ? `${obj}.${prop}` : null;
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow Date.now(), new Date(), performance.now(), and process.hrtime in tests.",
    },
  },
  create(context) {
    if (!isTestFile(context.filename)) return {};

    return {
      CallExpression(node) {
        const path = memberPath(node.callee);
        if (path && WALL_CLOCK_CALLS.has(path)) {
          context.report({ node, message: MESSAGE });
        }
      },
      NewExpression(node) {
        if (node.arguments.length === 0 && isIdentifier(node.callee, "Date")) {
          context.report({ node, message: MESSAGE });
        }
      },
    };
  },
});
