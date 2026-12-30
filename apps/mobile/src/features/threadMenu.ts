import type { Thread } from "@crowbar/contracts";
import type { MenuItem } from "../components/ui";
import { threadTitle } from "./threadTitle";

type ThreadMenuAction =
  | "rename"
  | "retitle"
  | "mark_unread"
  | "fork"
  | "origin"
  | "finish"
  | "archive"
  | "restore"
  | "delete";

/**
 * An open menu keeps its items while the thread changes, and gives back only the id of one. So that
 * has what the person was shown, and the thread as it is by then has no say.
 */
const idOf = (action: ThreadMenuAction, ...shown: readonly (string | number | boolean)[]) =>
  [action, ...shown].join(" ");

/** What an item asks for: the reply that Fork goes through, or the turns and the state of `finish`. */
export function choiceOf(id: string) {
  const [action, shown, finished] = id.split(" ");
  return {
    action: action as ThreadMenuAction,
    reply: shown,
    turns: Number(shown),
    finished: finished === "true",
  };
}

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
  /** Its project is archived, and Lever changes the thread only once that is restored. */
  readonly projectArchived?: boolean;
  /** The reply that Fork goes through, where that is known. */
  readonly reply?: string;
  /** What Lever refuses because of who gave this thread its work, or whom it gave some. */
  readonly delegate?: {
    readonly child: boolean;
    /** The lists that have the delegates it still stands for. */
    readonly attachedIn: string | undefined;
    /** Archiving it stops them. */
    readonly atWork: boolean;
  };
  /** The thread this one was forked from, if the list has it. */
  readonly original?: Pick<Thread, "title">;
}

/** The desktop's order and groups. What can't be done now stays in its place, dimmed. */
export function threadMenu(thread: Thread, state: ThreadMenuState): MenuItem[] {
  const { place, operate, held, advanced, queued, underWay, forking, deleting } = state;
  const { projectArchived, delegate } = state;
  const { archived, details, history } = thread;
  const inHeader = place === "header";
  const waits = thread.pending.length > 0 || thread.desktop_waiting.length > 0;
  const busy = thread.working || waits;
  const unread = thread.unread && !inHeader;
  const noTurns = history?.turns === 0;
  const change = (item: MenuItem, disabled = false): MenuItem => ({
    ...item,
    disabled: held || deleting || disabled,
  });
  // Without a section between two groups that have one, iOS draws a line on both sides.
  const group = "_divider";
  const stops = busy || queued || delegate?.atWork ? "Stop and archive" : "Archive";
  const from = history?.fork_of;
  const blocked = projectArchived ? "Restore the project first" : undefined;
  const origin: MenuItem[] =
    from && state.original
      ? [
          {
            id: idOf("origin"),
            title: "Open original",
            subtitle: `Turn ${from.turn} · ${threadTitle(state.original)}`,
            icon: "arrow.uturn.backward",
          },
        ]
      : [];
  if (!operate) return origin;
  return [
    change({
      id: idOf("rename"),
      title: inHeader ? "Rename thread" : "Rename",
      icon: "pencil",
      section: group,
    }),
    ...(advanced
      ? [
          change(
            {
              id: idOf("retitle"),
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
            id: idOf("mark_unread"),
            title: "Mark unread",
            icon: "envelope.badge",
            section: group,
          }),
        ]),
    ...(advanced
      ? [
          change(
            {
              id: state.reply ? idOf("fork", state.reply) : idOf("fork"),
              title: "Fork",
              subtitle: delegate?.child
                ? "Not for a child thread"
                : state.reply && `Through reply ${state.reply}`,
              icon: "arrow.triangle.branch",
            },
            archived || noTurns || forking || Boolean(delegate?.child),
          ),
        ]
      : []),
    ...origin,
    ...(advanced && details && history && !archived
      ? [
          change(
            {
              id: idOf("finish", history.turns, !details.finished),
              title: details.finished ? "Mark active" : "Mark finished",
              icon: details.finished ? "circle" : "checkmark.circle",
              section: group,
            },
            busy || queued,
          ),
        ]
      : []),
    change(
      {
        id: idOf(archived ? "restore" : "archive"),
        title: (archived ? "Restore" : stops) + (inHeader ? " thread" : ""),
        subtitle: blocked,
        icon: archived ? "tray.and.arrow.up" : "archivebox",
        section: group,
      },
      projectArchived,
    ),
    ...(advanced
      ? [
          change(
            {
              id: idOf("delete"),
              title: "Delete",
              subtitle:
                blocked ??
                (delegate?.attachedIn &&
                  `Delete its delegates first. Search All projects in ${delegate.attachedIn}.`),
              icon: "trash",
              destructive: true,
              section: group,
            },
            busy || underWay || projectArchived || Boolean(delegate?.attachedIn),
          ),
        ]
      : []),
  ];
}
