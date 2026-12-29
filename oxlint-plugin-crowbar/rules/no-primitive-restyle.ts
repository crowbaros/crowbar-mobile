import { defineRule, type ESTree } from "@oxlint/plugins";
import {
  getPropertyName,
  isIdentifier,
  isTestFile,
  normalizePath,
  unwrapExpression,
} from "../utils.ts";

const OWNED_PRIMITIVES = new Set([
  "Action",
  "Button",
  "Card",
  "ComposerBar",
  "Copy",
  "DisclosureRow",
  "Field",
  "GroupedItemFrame",
  "HeaderMenuButton",
  "IconButton",
  "ListChoiceRow",
  "ListRow",
  "ListSection",
  "MenuPill",
  "Notice",
  "Page",
  "PromptCard",
  "Row",
  "SectionHeader",
  "SegmentedControl",
  "SFSymbol",
  "StatusDot",
  "StatusPill",
  "Surface",
  "ActionToast",
  "SwipeableRow",
]);

const CHROME_KEYS = new Set([
  "backgroundColor",
  "borderColor",
  "borderWidth",
  "borderRadius",
  "shadowColor",
  "shadowOpacity",
]);

function chromeKeysInObject(
  expr: ESTree.ObjectExpression,
): Array<{ node: ESTree.Node; key: string }> {
  const hits: Array<{ node: ESTree.Node; key: string }> = [];
  for (const prop of expr.properties) {
    if (prop.type !== "Property") continue;
    const key = getPropertyName(prop.key);
    if (key && CHROME_KEYS.has(key)) hits.push({ node: prop, key });
  }
  return hits;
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

    const sheetChrome = new Map<string, Map<string, string>>();
    const pendingStyles: Array<{ componentName: string; expr: ESTree.Node }> = [];

    function checkStyleExpr(
      node: ESTree.Node | null,
      report: (bad: ESTree.Node, key: string) => void,
    ) {
      const expr = unwrapExpression(node);
      if (!expr) return;
      if (expr.type === "ArrayExpression") {
        for (const el of expr.elements) {
          if (el) checkStyleExpr(el, report);
        }
        return;
      }
      if (expr.type === "ObjectExpression") {
        for (const hit of chromeKeysInObject(expr)) report(hit.node, hit.key);
        return;
      }
      if (expr.type === "MemberExpression" && !expr.computed) {
        const obj = unwrapExpression(expr.object);
        const prop = getPropertyName(expr.property);
        if (obj?.type === "Identifier" && prop) {
          const badKey = sheetChrome.get(obj.name)?.get(prop);
          if (badKey) report(expr, badKey);
        }
      }
    }

    return {
      VariableDeclarator(node) {
        if (node.id.type !== "Identifier" || !node.init) return;
        const init = unwrapExpression(node.init);
        if (
          !init ||
          init.type !== "CallExpression" ||
          init.callee.type !== "MemberExpression" ||
          !isIdentifier(init.callee.object, "StyleSheet") ||
          getPropertyName(init.callee.property) !== "create"
        ) {
          return;
        }
        const arg = unwrapExpression(init.arguments[0]);
        if (!arg || arg.type !== "ObjectExpression") return;
        const entries = new Map<string, string>();
        for (const prop of arg.properties) {
          if (prop.type !== "Property") continue;
          const styleKey = getPropertyName(prop.key);
          const styleObj = unwrapExpression(prop.value);
          if (!styleKey || !styleObj || styleObj.type !== "ObjectExpression") continue;
          const [firstHit] = chromeKeysInObject(styleObj);
          if (firstHit) entries.set(styleKey, firstHit.key);
        }
        if (entries.size > 0) sheetChrome.set(node.id.name, entries);
      },
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !OWNED_PRIMITIVES.has(node.name.name)) return;
        const componentName = node.name.name;
        for (const attr of node.attributes) {
          if (attr.type !== "JSXAttribute" || attr.name.name !== "style") continue;
          if (!attr.value || attr.value.type !== "JSXExpressionContainer") continue;
          if (attr.value.expression.type === "JSXEmptyExpression") continue;
          pendingStyles.push({ componentName, expr: attr.value.expression });
        }
      },
      "Program:exit"() {
        for (const { componentName, expr } of pendingStyles) {
          checkStyleExpr(expr, (bad, key) => {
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
