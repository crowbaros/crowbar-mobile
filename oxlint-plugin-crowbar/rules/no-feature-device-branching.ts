import { defineRule } from "@oxlint/plugins";
import { getPropertyName, isTestFile, normalizePath } from "../utils.ts";

const BANNED_IMPORTS = new Set(["Platform", "Dimensions", "useWindowDimensions"]);

const MESSAGE =
  "Feature screens must not branch on Platform, Dimensions, or window width. Put adaptive layout or platform splits in layout/ or components/ui/ (see docs/internals/layout-and-navigation.md).";

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow Platform, Dimensions, and useWindowDimensions inside feature screens.",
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
                'Do not namespace-import "react-native" in features/; use named imports so device/primitive guardrails can verify usage.',
            });
            continue;
          }
          if (specifier.type !== "ImportSpecifier") continue;
          const imported = getPropertyName(specifier.imported);
          if (imported && BANNED_IMPORTS.has(imported)) {
            context.report({ node: specifier, message: MESSAGE });
          }
        }
      },
    };
  },
});
