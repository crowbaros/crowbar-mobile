import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isIdentifier, isTestFile, unwrapExpression } from "../utils.ts";

const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);
const TIMERS = new Set(["setImmediate", "setTimeout"]);

const MESSAGE =
  "Polling loop in a test is scheduler-dependent. Await the explicit event, promise, or deterministic state milestone instead.";

type LoopNode = ESTree.ForStatement | ESTree.WhileStatement | ESTree.DoWhileStatement;

function isNode(value: unknown): value is ESTree.Node {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof (value as { type: unknown }).type === "string"
  );
}

function someDescendant(node: unknown, match: (node: ESTree.Node) => boolean): boolean {
  if (Array.isArray(node)) return node.some((child) => someDescendant(child, match));
  if (!isNode(node)) return false;
  if (match(node)) return true;
  if (FUNCTIONS.has(node.type)) return false;
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (someDescendant(value, match)) return true;
  }
  return false;
}

function executorUsesTimer(executor: unknown): boolean {
  const expr = unwrapExpression(executor);
  if (!expr) return false;
  if (expr.type === "Identifier") return TIMERS.has(expr.name);
  if (expr.type === "ArrowFunctionExpression" || expr.type === "FunctionExpression") {
    return someDescendant(
      expr.body,
      (child) => child.type === "Identifier" && TIMERS.has(child.name),
    );
  }
  return false;
}

function isTickWait(node: ESTree.Node): boolean {
  if (node.type !== "AwaitExpression") return false;
  const arg = unwrapExpression(node.argument);
  if (!arg) return false;
  if (arg.type === "CallExpression") {
    const callee = unwrapExpression(arg.callee);
    if (
      callee?.type === "MemberExpression" &&
      isIdentifier(callee.object, "Promise") &&
      getPropertyName(callee.property) === "resolve"
    ) {
      return true;
    }
    if (callee?.type === "Identifier" && TIMERS.has(callee.name)) {
      return true;
    }
  }
  if (arg.type === "NewExpression" && isIdentifier(arg.callee, "Promise")) {
    return executorUsesTimer(arg.arguments[0]);
  }
  return false;
}

function hasConditionalExit(body: ESTree.Node): boolean {
  return someDescendant(
    body,
    (node) =>
      node.type === "IfStatement" &&
      someDescendant(
        [node.consequent, node.alternate],
        (child) =>
          child.type === "ReturnStatement" ||
          child.type === "BreakStatement" ||
          child.type === "ThrowStatement",
      ),
  );
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow polling loops spinning on ticks/timers in tests.",
    },
  },
  create(context) {
    if (!isTestFile(context.filename)) return {};

    function check(loop: LoopNode) {
      if (!someDescendant(loop.body, isTickWait)) return;
      if (!hasConditionalExit(loop.body) && loop.test === null) return;
      context.report({ node: loop, message: MESSAGE });
    }

    return {
      ForStatement: check,
      WhileStatement: check,
      DoWhileStatement: check,
    };
  },
});
