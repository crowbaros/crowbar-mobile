import type { Thread } from "@crowbar/contracts";
import type { MenuItem } from "../components/ui";
import { threadTitle } from "./threadTitle";

type ThreadMenuId =
  | "rename"
  | "retitle"
  | "mark_unread"
  | "fork"
  | "origin"
  | "finish"
  | "archive"
  | "delete";

type Item = MenuItem & { readonly id: ThreadMenuId };

export interface ThreadMenuState {
  readonly place: "header" | "row";
  readonly operate: boolean;
  /** Something keeps every change from being asked for, such as no connection. */
  readonly held: boolean;
  /** The host deletes, forks, titles and finishes threads for this app. */
  readonly advanced: boolean;
  /** Messages wait to go out after the running turn. */
  readonly queued: boolean;
  /** A message or a change is on its way to the thread. */
  readonly underWay: boolean;
  readonly forking: boolean;
  readonly deleting: boolean;
  /** The reply that Fork goes through, where that is known. */
  readonly reply?: string;
  /** The thread this one was forked from, if the list has it. */
  readonly original?: Pick<Thread, "title">;
}

/** The desktop's order and groups. What can't be done now stays in its place, dimmed. */
export function threadMenu(thread: Thread, state: ThreadMenuState): Item[] {
  const { place, operate, held, advanced, queued, underWay, forking, deleting } = state;
  const { archived, details, history } = thread;
  const inHeader = place === "header";
  const waits = thread.pending.length > 0 || thread.desktop_waiting.length > 0;
  const busy = thread.working || waits;
  const unread = thread.unread && !inHeader;
  const noTurns = history?.turns === 0;
  const change = (item: Item, disabled = false): Item => ({
    ...item,
    disabled: held || deleting || disabled,
  });
  // Without a section between two groups that have one, iOS draws a line on both sides.
  const group = "_divider";
  const stops = busy || queued ? "Stop and archive" : "Archive";
  const from = history?.fork_of;
  const origin: Item[] =
    from && state.original
      ? [
          {
            id: "origin",
            title: "Open original",
            subtitle: `Turn ${from.turn} · ${threadTitle(state.original)}`,
            icon: "arrow.uturn.backward",
          },
        ]
      : [];
  if (!operate) return origin;
  return [
    change({
      id: "rename",
      title: inHeader ? "Rename thread" : "Rename",
      icon: "pencil",
      section: group,
    }),
    ...(advanced
      ? [
          change(
            {
              id: "retitle",
              title: details?.titling ? "Writing a title…" : "Regenerate title",
              icon: "sparkles",
              section: group,
            },
            noTurns || Boolean(details?.titling),
          ),
        ]
      : []),
    ...(archived || unread
      ? []
      : [
          change({
            id: "mark_unread",
            title: "Mark unread",
            icon: "envelope.badge",
            section: group,
          }),
        ]),
    ...(advanced
      ? [
          change(
            {
              id: "fork",
              title: "Fork",
              subtitle: state.reply && `Through reply ${state.reply}`,
              icon: "arrow.triangle.branch",
            },
            archived || noTurns || forking,
          ),
        ]
      : []),
    ...origin,
    ...(advanced && details && !archived
      ? [
          change(
            {
              id: "finish",
              title: details.finished ? "Mark active" : "Mark finished",
              icon: details.finished ? "circle" : "checkmark.circle",
              section: group,
            },
            busy || queued,
          ),
        ]
      : []),
    change({
      id: "archive",
      title: (archived ? "Restore" : stops) + (inHeader ? " thread" : ""),
      icon: archived ? "tray.and.arrow.up" : "archivebox",
      section: group,
    }),
    ...(advanced
      ? [
          change(
            { id: "delete", title: "Delete", icon: "trash", destructive: true, section: group },
            busy || underWay,
          ),
        ]
      : []),
  ];
}
