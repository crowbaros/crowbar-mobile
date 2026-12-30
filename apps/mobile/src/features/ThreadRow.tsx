import type { Thread } from "@crowbar/contracts";
import {
  HarnessMark,
  ListRow,
  StatusDot,
  StatusPill,
  SwipeableRow,
  type MenuItem,
  type SwipeAction,
} from "../components/ui";
import { relativeActivity, threadStatuses } from "./content";
import { underWayLabel, type UnderWay } from "./delegates";
import { threadTitle } from "./threadTitle";

const STATUS_STYLE = {
  "Needs you": { tone: "warn", label: "Needs you" },
  "Waiting on desktop": { tone: "warn", label: "Desktop" },
  "Waiting for windows to close": { tone: "warn", label: "Desktop" },
  Failed: { tone: "danger", label: "Failed" },
  Working: { tone: "working", label: "Working" },
  Finished: { tone: undefined, label: "Finished" },
  Unread: { tone: "unread", label: undefined },
} as const;
const DELETING = { tone: undefined, label: "Deleting…" } as const;

/** One thread in the list, with what a swipe and a long press offer. */
export function ThreadRow({
  thread,
  failed,
  drafted,
  now,
  startedAt,
  live,
  deleting,
  namesHarness,
  under,
  origin,
  inSidebar,
  selected,
  swipe,
  menu,
  onMenuSelect,
  disabled,
  onPress,
}: {
  readonly thread: Thread;
  /** Its latest turn failed. */
  readonly failed: boolean;
  readonly drafted: boolean;
  readonly now: number;
  /** When its running turn started, if that is known. */
  readonly startedAt?: number;
  readonly live: boolean;
  /** Lever was asked to delete it, and hasn't said how that went. */
  readonly deleting: boolean;
  /** Another harness in the list has the same mark, so the mark alone doesn't tell them apart. */
  readonly namesHarness: boolean;
  /** What goes on in the delegates that this row stands for. */
  readonly under?: UnderWay;
  /** Who gave a delegate its work, where it has a row of its own. */
  readonly origin?: string;
  readonly inSidebar: boolean;
  readonly selected: boolean;
  readonly swipe: readonly SwipeAction[];
  readonly menu: readonly MenuItem[];
  readonly onMenuSelect: (id: string) => void;
  /** Nothing in its menu can be used now. It still opens. */
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const { details } = thread;
  const statuses = threadStatuses(thread, failed, under);
  const [status] = statuses;
  const shown = deleting ? DELETING : status && STATUS_STYLE[status];
  const dot = deleting
    ? undefined
    : statuses.map((each) => STATUS_STYLE[each].tone).find((tone) => tone !== undefined);
  // A saved list can say this of a title that was finished long ago.
  const titling = live && Boolean(details?.titling);
  const harness = details?.harness;
  const subtitle = [
    origin,
    namesHarness && harness,
    thread.model,
    drafted && "Draft",
    relativeActivity(thread.updated, now),
    underWayLabel(under),
  ]
    .filter(Boolean)
    .join(" · ");
  const spoken = [
    deleting && "Deleting",
    ...statuses,
    status === "Finished" && failed && "Last turn failed",
    titling && "a title is being written",
  ];
  const pill = shown?.label ? (
    <StatusPill
      label={shown.label}
      tone={shown.tone ?? "neutral"}
      since={live && !deleting && thread.working && status === "Working" ? startedAt : undefined}
    />
  ) : undefined;
  return (
    <SwipeableRow actions={swipe} menuItems={menu} onMenuSelect={onMenuSelect} disabled={disabled}>
      <ListRow
        title={threadTitle(thread)}
        titling={titling}
        mark={
          harness
            ? {
                icon: (
                  <HarnessMark kind={details.mark?.kind} name={harness} size={14} tone="muted" />
                ),
                // The subtitle says it when it names the harness.
                label: namesHarness ? undefined : `on ${harness}`,
              }
            : undefined
        }
        subtitle={subtitle || undefined}
        statusLabel={spoken.filter(Boolean).join(" · ") || undefined}
        leading={dot && <StatusDot tone={dot} />}
        meta={inSidebar ? pill : undefined}
        trailing={inSidebar ? undefined : pill}
        emphasis={thread.unread ? "strong" : status === "Working" ? "quiet" : "default"}
        selected={inSidebar ? selected : undefined}
        selectionStyle={inSidebar ? "highlight" : "checkmark"}
        chevron={!inSidebar}
        onPress={onPress}
        holdOpensMenu={!disabled}
      />
    </SwipeableRow>
  );
}
