import type { Command } from "@crowbar/contracts";

/** White space as the host's language counts it, which differs from `\s` in two characters. */
const SPACE = "[\\t-\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const HEAD = new RegExp(`^${SPACE}*(/[a-z]+)(?!${SPACE.replace("[", "[^")})`, "i");
const GAPS = new RegExp(`${SPACE}+`);

const alone = new Set(["/compact", "/context", "/limits"]);

/**
 * Why a text must not go out with files: the host runs these itself, the Model never gets the files,
 * and they are gone from the phone then. The text alone decides, as a list can lack a command. Only
 * for an argument that Lever's `/plan` and `/fast` refuse does it matter whose command it is. Codex
 * refuses it whatever its list says, which leaves out a command that can't be used at the moment.
 */
export function heldBack(
  text: string,
  offered: readonly Command[] = [],
  /** The program that would get the message, if the host has named it. */
  program?: string,
): string | undefined {
  const typed = HEAD.exec(text)?.[1];
  if (!typed) return undefined;
  const [, ...rest] = text.split(GAPS).filter(Boolean);
  // The host reads the case and the lines of `/fast` alone loosely.
  const fast = typed.toLowerCase() === "/fast";
  const name = fast ? "/fast" : typed;
  const held = `${name} can’t take attachments. Remove them first.`;
  if (alone.has(name)) return rest.length === 0 ? held : undefined;
  if (!fast && name !== "/plan") return undefined;

  const last = rest.at(-1) ?? typed;
  const oneLine = !text.slice(text.indexOf(typed), text.lastIndexOf(last)).includes("\n");
  const [choice = ""] = fast ? rest.map((word) => word.toLowerCase()) : rest;
  const clear = rest.length <= 1 && ["", "on", "off"].includes(choice);
  if (clear && (fast || oneLine)) return held;
  const kind = fast ? "speed" : "planning";
  const own =
    program === "codex" || offered.some((item) => item.kind === kind && `/${item.name}` === name);
  return oneLine && own ? held : undefined;
}
