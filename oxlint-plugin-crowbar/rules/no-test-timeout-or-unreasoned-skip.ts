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

function hasTruthyOptionKey(node: unknown, keys: ReadonlySet<string>): boolean {
  const expr = unwrapExpression(node);
  if (!expr || expr.type !== "ObjectExpression") return false;
  return expr.properties.some((prop) => {
    if (prop.type !== "Property") return false;
    const key = getPropertyName(prop.key);
    const val = unwrapExpression(prop.value);
    return key !== null && keys.has(key) && val?.type === "Literal" && val.value === true;
  });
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
        const root = chainRoot(node.callee);
        if (!root || !TEST_FUNCTIONS.has(root)) return;
        const [, second, third] = node.arguments;
        if (hasOptionKey(second, TIMEOUT_OPTIONS) || hasOptionKey(third, TIMEOUT_OPTIONS)) {
          context.report({ node, message: TIMEOUT_MESSAGE });
        }
        if (hasTruthyOptionKey(second, SKIP_OR_FOCUS) || hasTruthyOptionKey(third, SKIP_OR_FOCUS)) {
          const isOnly =
            hasTruthyOptionKey(second, new Set(["only"])) ||
            hasTruthyOptionKey(third, new Set(["only"]));
          reportUnlessQuarantined(node, !isOnly);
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
