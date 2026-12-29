import type { Choice } from "@crowbar/contracts";

/** What an answer to a permission does. `lasting` lets the Agent do more than this one thing. */
type Meaning = "allow" | "lasting" | "refuse" | "other";

/**
 * The ids that Lever's harnesses send with a permission. v1 carries only an id and a label, so an id
 * that is not here stays neutral.
 */
const meanings: ReadonlyMap<string, Meaning> = new Map([
  ["once", "allow"],
  ["always", "lasting"],
  ["elsewhere", "other"],
  ["no", "refuse"],
  ["never", "refuse"],
  ["cancel", "refuse"],
]);

/** Codex keeps the id `once` for this one, although it holds until the session ends. */
const SESSION_GRANT = "Allow for this session";

const order: Record<Meaning, number> = { refuse: 0, other: 1, lasting: 1, allow: 2 };

function meaningOf({ id, label }: Choice): Meaning {
  return label === SESSION_GRANT ? "lasting" : (meanings.get(id) ?? "other");
}

/**
 * The answers from the quietest to the main one, which is what allows only this. Where nothing does,
 * no answer stands out. A harness puts a warning on the lines below a label.
 */
export function permissionAnswers(answers: readonly Choice[]) {
  const ranked = answers
    .map((answer) => ({ answer, meaning: meaningOf(answer) }))
    .sort((a, b) => order[a.meaning] - order[b.meaning]);
  const main = ranked.find(({ meaning }) => meaning === "allow");
  return ranked.map((entry) => {
    const { id, label } = entry.answer;
    const [title, ...rest] = label.trim().split("\n");
    const warning = rest.join("\n").trim();
    return {
      id,
      title: title!.trim(),
      main: entry === main,
      warning:
        warning || (id === "always" ? "The Agent may do this again without asking." : undefined),
    };
  });
}
