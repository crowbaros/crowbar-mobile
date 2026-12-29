/** Two letters that stand for a name: its capitals or words' initials, or else how it starts. */
export function monogram(name: string) {
  const words = name.trim().split(/[\s_-]+/);
  const starts = words.map((word) => word.charAt(0)).join("");
  const capitals = name.replace(/[^A-Z]/g, "");
  const letters = words.length > 1 ? starts : capitals.length > 1 ? capitals : words[0]!;
  return letters.charAt(0).toUpperCase() + letters.charAt(1);
}
