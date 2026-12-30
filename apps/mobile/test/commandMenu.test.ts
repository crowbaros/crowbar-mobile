import assert from "node:assert/strict";
import test from "node:test";
import { CommandKind, type Command } from "@crowbar/contracts";
import { heldBack, insertion, matching, typedName, wordAt } from "../src/features/commandMenu.ts";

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

test("a skill can have a name in any script", () => {
  for (const name of ["発表", "заметки", "über-prüfung"]) {
    const word = wordAt(`Use $${name}`, 6)!;
    assert.equal(matching([command("skill", name)], word, nothing).length, 1, name);
  }
});

test("a path, an address, an amount or another word never opens the menu", () => {
  const names = ["/tmp/foo", "https://x/re", "//re", "a/re", "(/re", "/re+", "x$re", "@re", "/"];
  const words = [...names, "$20", "$1,000.50", "$２０", "$foo/bar"];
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

test("a pick never takes text along that is not part of a name", () => {
  const listed = [command("slash", "review"), command("skill", "release-notes")];
  const tails = [
    "please",
    ", please",
    "，请不要删除这句话。",
    "—keep-🧑🏼‍🚀!",
    "/$other",
    "view",
    "lease-notes",
  ];
  for (const sigil of ["/", "$"]) {
    for (const before of befores) {
      for (const tail of tails) {
        const text = `${before}${sigil}re${tail} now`;
        const at = before.length + 3;
        const word = wordAt(text, at);
        const offered = word ? matching(listed, word, nothing) : [];
        const names = listed.filter((item) => sigil === "/" || item.kind === "skill");
        const known = names.some(({ name }) => name.startsWith("re" + tail));
        assert.equal(offered.length > 0, known, text);
        for (const pick of offered) {
          const { from, to, text: added } = insertion(text, word!, pick);
          const next = text.slice(0, from) + added + text.slice(to);
          assert.equal(next, `${before}${typedName(pick)} now`);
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
  const files = { quotes: false, files: true };
  assert.deepEqual(kinds(files), ["skill", "slash"]);
  // Files can also join a command that is there already, or was typed without the menu.
  for (const item of everyKind) {
    const name = typedName(item);
    const loses = !kinds(files).includes(item.kind);
    const held = (draft: string, staged = files) =>
      heldBack(everyKind, draft, staged) !== undefined;
    for (const draft of [name, `\n${name} `]) assert.equal(held(draft), loses, draft);
    const switches = item.kind === "planning" || item.kind === "speed";
    assert.equal(held(`${name} on`), switches, name);
    // These run no command, so the files arrive.
    assert.equal(held(`${name} the route card`), false);
    assert.equal(held(name, { quotes: true, files: true }), false);
    assert.equal(held(name, nothing), false);
  }
});
