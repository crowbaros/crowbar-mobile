import type { SearchMatch, Thread } from "@crowbar/contracts";
import type { ThreadIndex } from "./content";
import { threadTitle } from "./threadTitle";

/**
 * What was found, by thread within each page, so that another page never adds rows above the reader.
 * A match whose thread is archived, or not here any more, is left out, and so is one that has
 * left the only project that is searched, `within`.
 */
export function groupMatches(
  pages: readonly (readonly SearchMatch[])[],
  { threads, projects }: ThreadIndex,
  within: string | null = null,
) {
  const shown = ({ archived, project }: Thread) =>
    !archived && (within === null || project === within);
  const current = new Map(threads.flatMap((row) => (shown(row) ? [[row.id, row]] : [])));
  const names = new Map(projects.map(({ id, name }) => [id, name]));
  return pages.flatMap((page, i) => {
    const groups = new Map<string, SearchMatch[]>();
    for (const match of page) {
      if (!current.has(match.thread)) continue;
      const group = groups.get(match.thread) ?? [];
      group.push(match);
      groups.set(match.thread, group);
    }
    return Array.from(groups, ([id, matches]) => {
      const thread = current.get(id)!;
      const project = thread.project === null ? undefined : names.get(thread.project);
      const title = [threadTitle(thread), project].filter(Boolean).join(" · ");
      return { key: `${i}:${id}`, title, thread: threadTitle(thread), matches };
    });
  });
}
