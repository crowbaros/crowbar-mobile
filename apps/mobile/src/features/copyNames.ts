import type { ProjectCopy } from "@crowbar/contracts";
import { visibleText } from "../components/ui/visibleText";

const NAMELESS = "Separate copy";
const SHORT = 6;

const told = (name: string, id: string) => `${name} · ${id.slice(0, SHORT)}`;

/** Copies by the names of their branches. Where two read the same, each has a part of its ID as well. */
export function copyNames(
  copies: readonly Pick<ProjectCopy, "id" | "branch">[],
): ReadonlyMap<string, string> {
  const plain = copies.map(({ id, branch }) => ({
    id,
    name: branch ? visibleText(branch) : NAMELESS,
  }));
  const alone = (value: string, of: readonly string[]) =>
    of.filter((other) => other === value).length === 1;
  const names = plain.map(({ name }) => name);
  const short = plain.map(({ id, name }) => told(name, id));
  return new Map(
    plain.map(({ id, name }, i) => {
      if (alone(name, names)) return [id, name];
      return [id, alone(short[i]!, short) ? short[i]! : `${name} · ${id}`];
    }),
  );
}

/** One that is not listed can be mistaken for one that is, so it always has a part of its ID. */
export const copyName = (id: string, copies: readonly ProjectCopy[] = []) =>
  copyNames(copies).get(id) ?? told(NAMELESS, id);
