import type { Command } from "@crowbar/contracts";

const SPACE = /\s/;
/** What Lever takes for the name of a `/` command. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
/**
 * A skill's name can be in any script. An amount or a path is left out, because asking for the list
 * can start a harness. A skill whose name starts with a digit is still among those after a `/`.
 */
const SKILL = /^[^\p{Nd}/\\][^/\\]*$/u;

/** The word at the caret, if it can name a command. Offsets are UTF-16, as in the editor. */
export interface Word {
  readonly sigil: "/" | "$";
  readonly from: number;
  readonly to: number;
  /** What is typed after the sigil, up to the caret. */
  readonly query: string;
  /** The rest of the word, after the caret. */
  readonly tail: string;
  /** Nothing else is in the draft. */
  readonly alone: boolean;
}

/** What waits beside the draft, and so goes out with it. */
export interface Staged {
  readonly quotes: boolean;
  readonly files: boolean;
}

/** The whole word has to be a name, so a path or an address never counts. */
export function wordAt(text: string, at: number): Word | null {
  if (at < 0 || at > text.length) return null;
  let from = at;
  while (from > 0 && !SPACE.test(text[from - 1]!)) from--;
  let to = at;
  while (to < text.length && !SPACE.test(text[to]!)) to++;
  const sigil = text[from];
  if (from === at || (sigil !== "/" && sigil !== "$")) return null;
  const name = text.slice(from + 1, to);
  if (name && !(sigil === "/" ? NAME : SKILL).test(name)) return null;
  return {
    sigil,
    from,
    to,
    query: text.slice(from + 1, at),
    tail: text.slice(at, to),
    alone: !text.slice(0, from).trim() && !text.slice(to).trim(),
  };
}

export const typedName = ({ kind, name }: Pick<Command, "kind" | "name">) =>
  (kind === "skill" ? "$" : "/") + name;

/** Desktop Lever's order: the name before the description, and a start before a middle. */
function score(query: string, { name, description }: Command) {
  const wanted = query.toLowerCase();
  if (!wanted) return 0;
  function rank(text: string, base: number) {
    const lower = text.toLowerCase();
    if (lower === wanted) return base;
    if (lower.startsWith(wanted)) return base + 2;
    let at = lower.indexOf(wanted);
    if (at < 0) return Infinity;
    for (; at >= 0; at = lower.indexOf(wanted, at + 1)) {
      if (!/[a-z0-9]/.test(lower[at - 1]!)) return base + 4;
    }
    return base + 6;
  }
  function inOrder() {
    let at = -1;
    const lower = name.toLowerCase();
    return Array.from(wanted).every((letter) => (at = lower.indexOf(letter, at + 1)) >= 0);
  }
  return Math.min(rank(name, 0), rank(description, 20), inOrder() ? 100 : Infinity);
}

/** The last rank that still matches the start of a name, or of a part of one. */
const PART_START = 4;

function offered({ kind }: Command, { sigil, alone }: Word, staged: Staged) {
  if (kind === "skill") return true;
  // The host reads a message with a quote as prose, where only a skill still counts.
  if (sigil === "$" || staged.quotes) return false;
  // The other kinds have to be the whole message. The harness runs them without reading files.
  return kind === "slash" || (alone && !staged.files);
}

/**
 * A pick replaces the whole word, so what follows the caret has to belong to a name. Otherwise it is
 * text that the name was typed in front of, without a space, and the pick would take it along.
 */
function endsInName(commands: readonly Command[], { query, tail }: Word) {
  const whole = (query + tail).toLowerCase();
  return !tail || commands.some(({ name }) => name.toLowerCase().startsWith(whole));
}

/** Best first. In a sentence only the start of a name counts, because there a path is likelier. */
export function matching(commands: readonly Command[], word: Word, staged: Staged): Command[] {
  const seen = new Set<string>();
  const choices = commands.filter((command) => {
    const name = typedName(command);
    if (seen.has(name) || !offered(command, word, staged)) return false;
    seen.add(name);
    return true;
  });
  if (!endsInName(choices, word)) return [];
  return choices
    .map((command) => ({ command, rank: score(word.query, command) }))
    .filter(({ rank }) => rank <= (word.alone ? 100 : PART_START))
    .sort((a, b) => a.rank - b.rank)
    .map(({ command }) => command);
}

/** Takes in a space that follows, so the caret always ends up after exactly one. */
export function insertion(text: string, { from, to }: Word, command: Command) {
  const spaced = text[to] === " ";
  return { from, to: spaced ? to + 1 : to, text: typedName(command) + " " };
}

/** The command that the draft starts with, and what follows its name. */
function typed(commands: readonly Command[], draft: string) {
  const head = /^\s*([/$]\S+)(\s?)/.exec(draft);
  if (!head) return undefined;
  const [start, name, space] = head;
  const command = commands.find((item) => typedName(item) === name);
  return command && { name, command, spaced: space !== "", rest: draft.slice(start.length).trim() };
}

/**
 * Why the draft must not go out with what is attached: its command would run and the harness never
 * see the files, which are gone from the phone by then. With a quote the host reads it as prose.
 */
export function heldBack(commands: readonly Command[], draft: string, staged: Staged) {
  const found = staged.files && !staged.quotes ? typed(commands, draft) : undefined;
  if (!found) return undefined;
  const { name, rest } = found;
  const { kind } = found.command;
  const runs =
    kind === "planning" || kind === "speed"
      ? ["", "on", "off"].includes(rest)
      : kind !== "slash" && kind !== "skill" && !rest;
  if (!runs) return undefined;
  return `${name} can’t take attachments. Remove them first.`;
}

/** What the draft's own command still takes, or why it would not run. */
export function commandNote(
  commands: readonly Command[],
  draft: string,
  staged: Staged,
): string | undefined {
  const found = typed(commands, draft);
  if (!found) return undefined;
  const { name, rest, spaced } = found;
  const { kind, hint } = found.command;
  if (staged.quotes)
    return kind === "skill" ? undefined : `With a quote, ${name} goes out as plain text.`;
  if (rest && (kind === "compact" || kind === "context" || kind === "limits"))
    return `${name} works only as the whole message.`;
  if (rest && (kind === "planning" || kind === "speed"))
    return ["on", "off"].some((choice) => choice.startsWith(rest))
      ? undefined
      : `Send ${name} alone, or with on or off.`;
  return spaced && !rest && hint ? `${name} ${hint}` : undefined;
}
