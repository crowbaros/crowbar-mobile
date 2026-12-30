import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { MessagePart, SearchMatch } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
  Button,
  Copy,
  GroupedItemFrame,
  ListRow,
  Notice,
  SectionHeader,
  styles,
  visibleText,
} from "../components/ui";
import { useAnnounced } from "../layout/platform";
import { useAway, useHost, useMachineValue } from "../layout/session";
import { groupMatches } from "./messageGroups";

/** More of one thread waits behind a row, so that it doesn't hide other threads. One alone needs no row. */
const SHOWN = 3;
const FOLD_FROM = SHOWN + 2;
const SEARCHING = "Searching saved messages…";

type MessageRow =
  | { type: "match"; key: string; match: SearchMatch; thread: string }
  | { type: "rest"; key: string; count: number; show: () => void };

export type MessageSection = {
  readonly key: string;
  readonly messages: "heading" | "thread";
  readonly title: string;
  readonly data: readonly MessageRow[];
};

function place({ turn, part }: { readonly turn: string; readonly part: MessagePart }) {
  if (part.type === "steer") return `Follow-up ${part.index + 1} in turn ${turn}`;
  return `${part.type === "reply" ? "Reply" : "Message"} ${turn}`;
}

/** Whether this machine looks through saved messages too. */
export function useSearchesMessages() {
  return useMachineValue(({ registration }) => registration.features.includes("history"));
}

/** What the desktop found for a query, as sections for below the threads that match it here. */
export function useMessageResults(
  query: string,
  archived: boolean,
  threadsFound: boolean,
  /** The one project that is searched, or null for all of them. */
  within: string | null,
) {
  const { machine } = useHost();
  const { search } = machine;
  const state = useSyncExternalStore(search.subscribe, search.getState);
  const threads = useMachineValue(({ snapshot }) => snapshot.threads);
  const projects = useMachineValue(({ snapshot }) => snapshot.projects);
  const away = useAway();
  const asked = useSearchesMessages() && query !== "";
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const found =
    asked && !archived && state.text === query && state.project === within ? state : undefined;
  const groups = groupMatches(found?.pages ?? [], { threads, projects }, within);
  const none = groups.length === 0;
  const over = found?.status === "ready" && none && !found.more;
  const nothing = over && !threadsFound && !away;

  function note() {
    if (!asked || nothing) return undefined;
    if (archived) return "Messages in archived threads are not searched.";
    if (found?.status === "too_long") return "Shorten your search to look in messages.";
    if (away) {
      const start = away === "offline" ? "Offline. " : "";
      if (!none) return `${start}These messages were found before.`;
      const shown = threadsFound ? "Showing saved threads. " : "";
      // Only a search that got no answer yet is sent once there is a connection again.
      if (found?.status === "ready") return `${start}${shown}No messages were found before.`;
      return away === "revoked"
        ? `${shown}Messages can’t be searched without access.`
        : `${start}${shown}Messages are searched once you reconnect.`;
    }
    if (over) return "No messages match.";
    return none && !found?.more && found?.status !== "failed" ? SEARCHING : undefined;
  }

  const sections: MessageSection[] = groups.map(({ key, title, thread, matches }) => {
    const all = `${query}\n${key}`;
    const folded = matches.length >= FOLD_FROM && !opened.has(all);
    const rest = folded ? matches.length - SHOWN : 0;
    const rows: MessageRow[] = matches
      .slice(0, matches.length - rest)
      .map((match) => ({ type: "match", key: place(match), match, thread }));
    const show = () => setOpened(new Set(opened).add(all));
    if (rest > 0) rows.push({ type: "rest", key: "rest", count: rest, show });
    return { key, messages: "thread", title, data: rows };
  });
  const headed = asked && !archived && !nothing && !(away && none);
  if (headed)
    sections.unshift({ key: "messages", messages: "heading", title: "Messages", data: [] });

  return {
    sections,
    /** Neither a thread nor a message matches. */
    nothing,
    note: note(),
    failed: found?.status === "failed" && !away,
    problem: found?.problem,
    more: Boolean(found?.more) && !away,
    loading: found?.status === "searching",
    loadMore: () => search.loadMore(),
  };
}

export function MessageSectionHeader({ section }: { readonly section: MessageSection }) {
  if (section.messages === "thread") return <SectionHeader title={section.title} topSpacing />;
  return (
    <Copy
      kind="label"
      accessibilityRole="header"
      style={{ paddingHorizontal: spacing.sm, marginTop: spacing.xl }}
    >
      {section.title}
    </Copy>
  );
}

export function MessageItem({
  row,
  first,
  last,
  chevron,
  onSelect,
}: {
  readonly row: MessageRow;
  readonly first: boolean;
  readonly last: boolean;
  readonly chevron: boolean;
  readonly onSelect: (match: SearchMatch) => void;
}) {
  if (row.type === "rest")
    return (
      <GroupedItemFrame first={first} last={last}>
        <ListRow title={`Show ${row.count} more`} emphasis="quiet" onPress={row.show} />
      </GroupedItemFrame>
    );
  const { match, thread } = row;
  const excerpt = visibleText(match.excerpt);
  return (
    <GroupedItemFrame first={first} last={last}>
      <ListRow
        title={excerpt}
        answer
        showCheckmark={false}
        subtitle={place(match)}
        chevron={chevron}
        accessibilityLabel={`${place(match)}, ${thread}, ${excerpt}`}
        onPress={() => onSelect(match)}
      />
    </GroupedItemFrame>
  );
}

export function MessageFooter({
  results: { note, failed, problem, more, loading, loadMore },
}: {
  readonly results: ReturnType<typeof useMessageResults>;
}) {
  useAnnounced(note === SEARCHING ? undefined : note);
  return (
    <View style={[styles.group, { paddingTop: spacing.md }]}>
      {note ? (
        <Copy kind="note" style={{ paddingHorizontal: spacing.sm }}>
          {note}
        </Copy>
      ) : null}
      {failed ? (
        <Notice
          text={problem ?? "Could not search saved messages."}
          action={
            <Button title="Try again" variant="secondary" size="compact" onPress={loadMore} />
          }
        />
      ) : more ? (
        <Button
          title="More messages"
          variant="ghost"
          size="compact"
          loading={loading}
          onPress={loadMore}
        />
      ) : null}
    </View>
  );
}
