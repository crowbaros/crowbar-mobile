import { useState, useSyncExternalStore } from "react";
import { Alert, Linking, View } from "react-native";
import type { ProjectNote } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
  Button,
  Copy,
  ListRow,
  ListSection,
  Notice,
  Page,
  SearchField,
  visibleText,
} from "../components/ui";
import { useHost, useMachineValue } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { relativeActivity } from "./content";
import {
  findNotes,
  isLongNote,
  MOST_NOTES,
  NOTE_LINES,
  noteSections,
  noteSource,
} from "./noteList";
import type { ChangePane, ProjectPane } from "./projectPane";
import { visibleLines } from "./runWords";
import { threadTitle } from "./threadTitle";
import { useNow } from "./useNow";

type OpenThread = (thread: string, turn: string) => void;

export function ProjectNotes({
  pane,
  change,
  onOpenThread,
}: {
  readonly pane: ProjectPane;
  readonly change: ChangePane;
  readonly onOpenThread: OpenThread;
}) {
  const { machine, live } = useHost();
  const { getInspectorScrollOffset, setInspectorScrollOffset } = useWorkspaceLayout();
  const { project, whole, all } = pane;
  // The pane gets its content one commit late, and a field that is told its text late loses letters.
  const [query, setQuery] = useState(pane.query);
  const { notes: store } = machine;
  const { notes, status } = useSyncExternalStore(store.subscribe, () => store.get(project));
  const now = useNow();
  const offsetKey = `notes ${project}`;

  const failed = live && status === "failed";
  const found = findNotes(notes ?? [], query);

  function search(text: string) {
    setQuery(text);
    change({ query: text });
  }

  function toggle(id: string) {
    change({ whole: whole.includes(id) ? whole.filter((other) => other !== id) : [...whole, id] });
  }

  return (
    <Page
      searched
      initialScrollOffset={getInspectorScrollOffset(offsetKey)}
      onScrollOffset={(offset) => setInspectorScrollOffset(offsetKey, offset)}
    >
      {notes?.length ? (
        <SearchField value={query} onChangeText={search} placeholder="Search notes" />
      ) : null}
      {failed ? (
        <Notice
          text="The notes could not be read."
          action={
            <Button
              title="Try again"
              variant="ghost"
              size="compact"
              onPress={() => store.refresh(project)}
            />
          }
        />
      ) : null}
      {!notes && !failed ? (
        <Copy kind="note">{live ? "Reading notes…" : "Connect to read notes."}</Copy>
      ) : null}
      {notes?.length === 0 ? (
        <Copy kind="note">
          Keep what later threads in this project should know: a decision, a fact, an open question
          or a reference. You keep notes on your desktop.
        </Copy>
      ) : null}
      {notes?.length && !found.length ? (
        <Copy kind="note">
          {notes.length === 1
            ? "The 1 note doesn’t match."
            : `None of the ${notes.length} notes matches. Try another word.`}
        </Copy>
      ) : null}
      {noteSections(found).map((section) => (
        <ListSection key={section.title} title={section.title}>
          {(all.includes(section.title) ? section.notes : section.notes.slice(0, MOST_NOTES)).map(
            (note) => (
              <Note
                key={note.id}
                note={note}
                now={now}
                whole={whole.includes(note.id)}
                onToggle={() => toggle(note.id)}
                onOpenThread={onOpenThread}
              />
            ),
          )}
          {section.notes.length > MOST_NOTES && !all.includes(section.title) ? (
            <ListRow
              title={`Show all ${section.notes.length}`}
              emphasis="quiet"
              onPress={() => change({ all: [...all, section.title] })}
            />
          ) : null}
        </ListSection>
      ))}
    </Page>
  );
}

function Note({
  note: { text, updated, from_agent, source, source_unavailable },
  now,
  whole,
  onToggle,
  onOpenThread,
}: {
  readonly note: ProjectNote;
  readonly now: number;
  readonly whole: boolean;
  readonly onToggle: () => void;
  readonly onOpenThread: OpenThread;
}) {
  const long = isLongNote(text);
  const age = relativeActivity(updated, now);
  const time = age === "now" ? "Just now" : age && `${age} ago`;
  return (
    <View style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.xs }}>
      <Copy selectable numberOfLines={long && !whole ? NOTE_LINES : undefined}>
        {visibleLines(text)}
      </Copy>
      {long ? (
        <View>
          <Button
            title={whole ? "Show less" : "Show more"}
            variant="ghost"
            size="compact"
            inText
            onPress={onToggle}
          />
        </View>
      ) : null}
      {time || from_agent ? (
        <Copy kind="note">
          {time}
          {time && from_agent ? " · " : null}
          {from_agent ? (
            <Copy kind="note" tone="agent">
              Suggested by the Agent
            </Copy>
          ) : null}
        </Copy>
      ) : null}
      {source_unavailable ? (
        <Copy kind="note">Source is no longer available in this project</Copy>
      ) : source ? (
        <Source source={source} onOpenThread={onOpenThread} />
      ) : null}
    </View>
  );
}

function openAddress(url: string) {
  Linking.openURL(url).catch(() => Alert.alert("Link not opened", url));
}

function Source({
  source,
  onOpenThread,
}: {
  readonly source: string;
  readonly onOpenThread: OpenThread;
}) {
  const place = noteSource(source);
  const thread = useMachineValue(({ snapshot }) =>
    place.type === "message" ? snapshot.threads.find(({ id }) => id === place.thread) : undefined,
  );
  if (place.type === "file") return <Copy kind="note">{visibleText(place.path)}</Copy>;
  if (place.type === "message" && !thread)
    return <Copy kind="note">{`${place.name} in a thread`}</Copy>;
  return (
    <View>
      {place.type === "web" ? (
        <Button
          title={visibleText(place.url)}
          icon="arrow.up.right"
          variant="ghost"
          size="compact"
          inText
          onPress={() => openAddress(place.url)}
        />
      ) : (
        <Button
          title={`${place.name} in ${thread ? threadTitle(thread) : "a thread"}`}
          icon="bubble.left"
          variant="ghost"
          size="compact"
          inText
          onPress={() => onOpenThread(place.thread, place.turn)}
        />
      )}
    </View>
  );
}
