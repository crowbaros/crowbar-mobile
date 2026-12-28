import type { ESTree } from "@oxlint/plugins";

export function unwrapExpression(node: unknown): ESTree.Node | null {
  let current = node as ESTree.Node | null | undefined;
  while (current) {
    if (
      current.type === "TSAsExpression" ||
      current.type === "TSNonNullExpression" ||
      current.type === "TSTypeAssertion" ||
      current.type === "TSSatisfiesExpression" ||
      current.type === "ChainExpression"
    ) {
      current = (current as { expression: ESTree.Node }).expression;
      continue;
    }
    return current;
  }
  return null;
}

export function getPropertyName(node: unknown): string | null {
  const expr = unwrapExpression(node);
  if (!expr) return null;
  if (expr.type === "Identifier") return expr.name;
  if (expr.type === "Literal" && typeof expr.value === "string") return expr.value;
  if (expr.type === "TemplateLiteral" && expr.expressions.length === 0) {
    return expr.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

export function isIdentifier(node: unknown, name: string): boolean {
  const expr = unwrapExpression(node);
  return expr !== null && expr.type === "Identifier" && expr.name === name;
}

export function normalizePath(filename: string): string {
  return filename.replaceAll("\\", "/");
}

export function isTestFile(filename: string): boolean {
  const normalized = normalizePath(filename);
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(normalized);
}
