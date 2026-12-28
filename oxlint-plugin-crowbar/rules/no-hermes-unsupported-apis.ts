import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath } from "../utils.ts";

const UNSUPPORTED_GLOBAL_APIS = new Map([
  ["Intl.Segmenter", "Use a portable character iteration instead."],
]);

const UNSUPPORTED_METHODS = new Map([
  ["toSorted", "Hermes does not implement Array#toSorted; copy first with [...arr].sort(...)."],
  ["toReversed", "Hermes does not implement Array#toReversed; copy first with [...arr].reverse()."],
  ["toSpliced", "Hermes does not implement Array#toSpliced; copy first then splice."],
]);

function globalApiPath(node: ESTree.Node): string | null {
  if (node.type === "Identifier") return node.name;
  if (node.type !== "MemberExpression") return null;
  const object = globalApiPath(node.object);
  const prop = getPropertyName(node.property);
  if (object === null || prop === null) return null;
  return ["globalThis", "global", "window"].includes(object) ? prop : `${object}.${prop}`;
}

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow JS APIs unsupported by Hermes in mobile and shared runtime code.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (
      isTestFile(filename) ||
      (!filename.includes("/apps/mobile/src/") && !filename.includes("/packages/"))
    ) {
      return {};
    }

    function check(node: ESTree.CallExpression | ESTree.NewExpression) {
      const path = globalApiPath(node.callee);
      const globalMsg = path ? UNSUPPORTED_GLOBAL_APIS.get(path) : undefined;
      if (globalMsg) {
        context.report({
          node: node.callee,
          message: `Hermes does not implement ${path}. ${globalMsg}`,
        });
        return;
      }
      if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return;
      const name = getPropertyName(node.callee.property);
      const methodMsg = name ? UNSUPPORTED_METHODS.get(name) : undefined;
      if (methodMsg) context.report({ node: node.callee.property, message: methodMsg });
    }

    return { CallExpression: check, NewExpression: check };
  },
});
