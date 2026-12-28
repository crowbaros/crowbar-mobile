import { defineRule } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath } from "../utils.ts";

const RAW_PRIMITIVES = new Set([
  "Pressable",
  "TouchableOpacity",
  "TouchableHighlight",
  "TouchableWithoutFeedback",
  "Button",
  "Text",
  "TextInput",
]);

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow raw Pressable/Text/TextInput imports inside feature screens.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (isTestFile(filename) || !filename.includes("/apps/mobile/src/features/")) return {};

    return {
      ImportDeclaration(node) {
        if (node.source.value !== "react-native") return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportNamespaceSpecifier") {
            context.report({
              node: specifier,
              message:
                'Use explicit named imports from "react-native" and compose design-system primitives from components/ui/.',
            });
            continue;
          }
          if (specifier.type !== "ImportSpecifier") continue;
          const imported = getPropertyName(specifier.imported);
          if (imported && RAW_PRIMITIVES.has(imported)) {
            context.report({
              node: specifier,
              message: `Import a design-system primitive from components/ui/ instead of raw react-native ${imported}.`,
            });
          }
        }
      },
    };
  },
});
