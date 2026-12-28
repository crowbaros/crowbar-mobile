import { defineRule } from "@oxlint/plugins";
import { isTestFile, normalizePath } from "../utils.ts";

const COLOR_LITERAL =
  /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$|^(?:rgba?|hsla?)\s*\(/iu;

export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow raw hex/rgb/hsl color literals outside apps/mobile/src/design/tokens.ts.",
    },
  },
  create(context) {
    const filename = normalizePath(context.filename);
    if (
      isTestFile(filename) ||
      !filename.includes("/apps/mobile/src/") ||
      filename.endsWith("/apps/mobile/src/design/tokens.ts") ||
      filename.includes("/apps/mobile/src/preview/")
    ) {
      return {};
    }

    return {
      Literal(node) {
        if (typeof node.value !== "string") return;
        if (!COLOR_LITERAL.test(node.value.trim())) return;
        context.report({
          node,
          message:
            "Use semantic color tokens from apps/mobile/src/design/tokens.ts instead of raw color literals.",
        });
      },
    };
  },
});
