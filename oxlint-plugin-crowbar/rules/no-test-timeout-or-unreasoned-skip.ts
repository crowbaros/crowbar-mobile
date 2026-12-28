import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, unwrapExpression } from "../utils.ts";

const TEST_FUNCTIONS = new Set(["describe", "it", "suite", "test"]);
const SKIP_OR_FOCUS = new Set(["only", "skip", "todo"]);
const TIMEOUT_OPTIONS = new Set(["timeout", "retry"]);
const QUARANTINE_PATTERN =
  /quarantine:\s*#\d+|https:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/\d+/u;

const TIMEOUT_MESSAGE =
  "Per-test timeouts/retries hide non-deterministic waits. Remove the override and await the deterministic milestone.";
const SKIP_MESSAGE =
  "Focused tests are banned, and skipped tests require a tracking issue comment above: `// quarantine: #123 <why>`.";

function chainRoot(node: unknown): string | null {
  const expr = unwrapExpression(node);
  if (!expr) return null;
  if (expr.type === "Identifier") return expr.name;
  if (expr.type === "MemberExpression") return chainRoot(expr.object);
  if (expr.type === "CallExpression") return chainRoot(expr.callee);
  return null;
}

function hasOptionKey(node: unknown, keys: ReadonlySet<string>): boolean {
  const expr = unwrapExpression(node);
  if (!expr || expr.type !== "ObjectExpression") return false;
  return expr.properties.some(
    (prop) => prop.type === "Property" && keys.has(getPropertyName(prop.key) ?? ""),
  );
}

function enabledOptionKey(node: unknown, keys: ReadonlySet<string>): string | null {
  const expr = unwrapExpression(node);
  if (!expr || expr.type !== "ObjectExpression") return null;
  for (const prop of expr.properties) {
    if (prop.type !== "Property") continue;
    const key = getPropertyName(prop.key);
    if (!key || !keys.has(key)) continue;
    const val = unwrapExpression(prop.value);
    if (
      val?.type === "Literal" &&
      (val.value === true || (typeof val.value === "string" && val.value.length > 0))
    ) {
      return key;
    }
    if (
      val?.type === "TemplateLiteral" &&
      val.expressions.length === 0 &&
      (val.quasis[0]?.value.cooked ?? "").length > 0
    ) {
      return key;
    }
  }
  return null;
}

function enclosingStatement(node: ESTree.Node): ESTree.Node {
  let current: ESTree.Node = node;
  while (current.parent && !/(?:Statement|Declaration)$/u.test(current.type)) {
    current = current.parent;
  }
  return current;
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow per-test timeouts/retries, .only, and unreasoned .skip/.todo in tests.",
    },
  },
  create(context) {
    if (!isTestFile(context.filename)) return {};

    function reportUnlessQuarantined(node: ESTree.Node, allowQuarantine: boolean) {
      if (allowQuarantine) {
        const comments = context.sourceCode.getCommentsBefore(enclosingStatement(node));
        if (comments.some((c) => QUARANTINE_PATTERN.test(c.value))) return;
      }
      context.report({ node, message: SKIP_MESSAGE });
    }

    return {
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (callee?.type === "MemberExpression" && !callee.computed) {
          const prop = getPropertyName(callee.property);
          if (prop === "skip" || prop === "todo") {
            const obj = unwrapExpression(callee.object);
            if (
              obj?.type === "Identifier" &&
              (obj.name === "t" || obj.name === "ctx" || obj.name === "context")
            ) {
              reportUnlessQuarantined(node, true);
              return;
            }
          }
        }

        const root = chainRoot(node.callee);
        if (!root || !TEST_FUNCTIONS.has(root)) return;
        for (const arg of node.arguments.slice(0, 3)) {
          if (hasOptionKey(arg, TIMEOUT_OPTIONS)) {
            context.report({ node, message: TIMEOUT_MESSAGE });
            break;
          }
        }
        for (const arg of node.arguments.slice(0, 3)) {
          const match = enabledOptionKey(arg, SKIP_OR_FOCUS);
          if (match) {
            reportUnlessQuarantined(node, match !== "only");
            break;
          }
        }
      },
      MemberExpression(node) {
        const prop = getPropertyName(node.property);
        if (!prop || !SKIP_OR_FOCUS.has(prop)) return;
        const root = chainRoot(node.object);
        if (!root || !TEST_FUNCTIONS.has(root)) return;
        reportUnlessQuarantined(node, prop !== "only");
      },
    };
  },
});
