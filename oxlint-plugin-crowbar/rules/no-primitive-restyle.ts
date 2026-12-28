import { defineRule, type ESTree } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath, unwrapExpression } from "../utils.ts";

const OWNED_PRIMITIVES = new Set([
  "Action",
  "Button",
  "Card",
  "Copy",
  "Field",
  "Notice",
  "Page",
  "Row",
  "Surface",
]);

const CHROME_KEYS = new Set([
  "backgroundColor",
  "borderColor",
  "borderWidth",
  "borderRadius",
  "shadowColor",
  "shadowOpacity",
]);

function checkStyleExpr(node: ESTree.Node | null, report: (bad: ESTree.Node, key: string) => void) {
  const expr = unwrapExpression(node);
  if (!expr) return;
  if (expr.type === "ArrayExpression") {
    for (const el of expr.elements) {
      if (el) checkStyleExpr(el, report);
    }
    return;
  }
  if (expr.type !== "ObjectExpression") return;
  for (const prop of expr.properties) {
    if (prop.type !== "Property") continue;
    const key = getPropertyName(prop.key);
    if (key && CHROME_KEYS.has(key)) report(prop, key);
  }
}

export default defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Prevent ad-hoc chrome restyling of design-system primitives in feature screens.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (isTestFile(filename) || !filename.includes("/apps/mobile/src/features/")) return {};

    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !OWNED_PRIMITIVES.has(node.name.name)) return;
        const componentName = node.name.name;
        for (const attr of node.attributes) {
          if (attr.type !== "JSXAttribute" || attr.name.name !== "style") continue;
          if (!attr.value || attr.value.type !== "JSXExpressionContainer") continue;
          checkStyleExpr(attr.value.expression, (bad, key) => {
            context.report({
              node: bad,
              message: `${componentName} owns its visual chrome; add a semantic variant in components/ui/ instead of overriding "${key}".`,
            });
          });
        }
      },
    };
  },
});
