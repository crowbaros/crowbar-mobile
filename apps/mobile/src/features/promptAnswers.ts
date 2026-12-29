import type { Choice } from "@crowbar/contracts";

/**
 * The labels that Lever and its harnesses put on allowing one thing, once. The id is no proof of
 * that: `once` also comes with grants for a turn or a session, and with what can't be undone. So
 * whatever is not here stays neutral.
 */
const ALLOW_ONCE: ReadonlySet<string> = new Set(["allow", "allow once"]);

const REFUSALS: ReadonlySet<string> = new Set(["no", "never", "cancel"]);

/**
 * The answers from the quietest to the main one, which is what allows only this. Where nothing does,
 * no answer stands out. A harness puts a warning on the lines below a label.
 */
export function permissionAnswers(answers: readonly Choice[]) {
  const read = answers.map(({ id, label }) => {
    const [first, ...rest] = label.trim().split("\n");
    const title = first!.trim();
    const warning = rest.join("\n").trim();
    const plain = id === "once" && !warning && ALLOW_ONCE.has(title.toLowerCase());
    return {
      id,
      title,
      rank: plain ? 2 : REFUSALS.has(id) ? 0 : 1,
      warning:
        warning || (id === "always" ? "The Agent may do this again without asking." : undefined),
    };
  });
  read.sort((a, b) => a.rank - b.rank);
  return read.map(({ rank, ...answer }) => ({ ...answer, main: rank === 2 }));
}
