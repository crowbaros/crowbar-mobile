import assert from "node:assert/strict";
import test from "node:test";
import type { Command, CommandKind } from "@crowbar/contracts";
import { heldBack } from "../src/standing.ts";

const command = (kind: CommandKind, name: string): Command => ({
  kind,
  name,
  description: "",
  hint: null,
});
const codex = [command("planning", "plan"), command("speed", "fast")];
/** Another harness can use the same names for something of its own. */
const other = [command("slash", "plan"), command("slash", "fast"), command("slash", "compact")];
const lists = [undefined, [], codex, other];
const programs = [undefined, "codex", "claude-code"];

/** The host at 761d06e011: `Extras::prepare`, `toggle` and `TypedSwitch::read`. */
test("files hold back exactly what the host takes for one of its own commands", () => {
  const names = ["/compact", "/context", "/limits", "/plan", "/fast"];
  const own = [
    ...names,
    ...["/plan", "/fast"].flatMap((name) => [`${name} on`, `${name} off`, `${name}\t \u00a0on`]),
    ...["/FAST Off", "/Fast", "/fast\non", "/fast\n\n OFF", "/plan\ron", "/plan\u0085on"],
  ];
  for (const text of own) {
    for (const [before, after] of [
      ["", ""],
      ["\n ", " \r\n"],
      ["\u3000", "\u0085"],
    ]) {
      for (const list of lists)
        for (const program of programs)
          assert.ok(
            heldBack(before + text + after, list, program),
            JSON.stringify(before + text + after),
          );
    }
  }
  const prose = [
    ...[
      "",
      " ",
      "/",
      "compact",
      "Please /compact",
      "/compacted",
      "/compact/",
      "/compact.",
      "/planner",
    ],
    ...["/Compact", "/PLAN", "/PLAN on", "/compact now", "/limits\nand more", "/context 5"],
    // A line break makes a sentence of these, though not of `/fast on`.
    ...["/plan\non", "/plan\non the card", "/fast\nthe route card", "/fast on\nplease"],
    // The host does not count this as white space.
    ...["\ufeff/compact", "/plan\ufeffon"],
  ];
  for (const text of prose)
    for (const list of lists)
      for (const program of programs)
        assert.equal(heldBack(text, list, program), undefined, JSON.stringify(text));
});

test("an argument that the host refuses is held only where the command is known to be Lever's own", () => {
  for (const text of [
    "/plan the route card",
    "/plan On",
    "/plan on now",
    "/fast yes",
    "/FAST a b",
  ]) {
    assert.ok(heldBack(text, codex), text);
    assert.equal(heldBack(text, codex, "claude-code"), undefined, text);
    for (const list of [undefined, [], other]) {
      assert.ok(heldBack(text, list, "codex"), text);
      for (const program of [undefined, "claude-code"])
        assert.equal(heldBack(text, list, program), undefined, text);
    }
  }
});
