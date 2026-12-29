/** Two letters that stand for a name: its capitals or words' initials, or else how it starts. */
export function monogram(name: string) {
  const words = name.trim().split(/[\s_-]+/);
  // By code point, because half an emoji is not a letter.
  const starts = words.flatMap((word) => [...word].slice(0, 1));
  const capitals = name.match(/[A-Z]/g) ?? [];
  const [first = "", second = ""] =
    words.length > 1 ? starts : capitals.length > 1 ? capitals : [...words[0]!];
  return first.toUpperCase() + second;
}
