import assert from "node:assert/strict";
import test from "node:test";
import { CommandKind, type Command } from "@crowbar/contracts";
import { insertion, matching, typedName, wordAt } from "../src/features/commandMenu.ts";

const nothing = { quotes: false, files: false };
const command = (kind: CommandKind, name: string): Command => ({
  kind,
  name,
  description: "",
  hint: null,
});
const everyKind = CommandKind.options.map((kind) => command(kind, `re-${kind}`));
const befores = ["", " ", "Please ", "Erst\n", "a\t", "b\u00a0", "c\u3000", "👩‍🚀 "];
const afters = ["", " ", " before lunch", "\nthen stop", "\u3000d"];

test("a slash in a path, an address or another word never opens the menu", () => {
  const words = ["/tmp/foo", "https://x/re", "//re", "a/re", "(/re", "/re+", "x$re", "@re", "/"];
  for (const word of words) {
    for (const before of befores) {
      for (const after of afters) {
        const text = before + word + after;
        for (let at = 0; at <= text.length; at++) {
          const found = wordAt(text, at);
          if (word !== "/") assert.equal(found, null, JSON.stringify([text, at]));
          else assert.equal(found !== null, at === before.length + 1, JSON.stringify([text, at]));
        }
      }
    }
  }
});

test("a pick changes only the word at the caret, closes the menu, and fits where it stands", () => {
  for (const sigil of ["/", "$"]) {
    for (const before of befores) {
      for (const after of afters) {
        const typed = sigil + "re";
        const text = before + typed + after;
        for (let at = before.length + 1; at <= before.length + typed.length; at++) {
          const word = wordAt(text, at);
          assert.ok(word);
          const offered = matching(everyKind, word, nothing);
          const alone = !(before + after).trim();
          assert.deepEqual(
            new Set(offered.map(({ kind }) => kind)),
            new Set(sigil === "$" ? ["skill"] : alone ? CommandKind.options : ["slash", "skill"]),
          );
          for (const pick of offered) {
            const { from, to, text: added } = insertion(text, word, pick);
            const next = text.slice(0, from) + added + text.slice(to);
            assert.equal(next, before + typedName(pick) + " " + after.replace(/^ /, ""));
            assert.equal(wordAt(next, from + added.length), null);
          }
        }
      }
    }
  }
});

test("what is staged beside a draft leaves out the commands that would lose it", () => {
  const word = wordAt("/re", 3)!;
  const kinds = (staged: typeof nothing) =>
    matching(everyKind, word, staged)
      .map(({ kind }) => kind)
      .sort();
  assert.deepEqual(kinds({ quotes: true, files: false }), ["skill"]);
  assert.deepEqual(kinds({ quotes: false, files: true }), ["skill", "slash"]);
});
