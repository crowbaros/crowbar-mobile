import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { ChangeKind, type ChangedFile, type Changes } from "@crowbar/contracts";
import type { FileDiffState } from "@crowbar/client-runtime";
import { spacing } from "../design/tokens";
import {
  Copy,
  DiffCounts,
  HeaderMenuButton,
  IconButton,
  ReviewDiff,
  SFSymbol,
  splitPath,
  styles,
  useCopy,
  type DiffDocument,
  type MenuItem,
  type ReviewFile,
} from "../components/ui";
import { useArchived, useFileDiffs, useReview, type TurnRef } from "./disclosures";
import { changeKinds, changesLabel, diffCounts, diffNote, diffTotal } from "./stateLabels";

const FOOTNOTE =
  "This compares the start and end of the turn. It can include edits by you or other apps.";
const WAITING: FileDiffState<DiffDocument> = { status: "waiting" };

/** Every changed file of a turn, one below the other. */
export function Review({
  turn,
  changes,
  files,
  live,
  standing,
}: {
  readonly turn: TurnRef;
  readonly changes: Changes;
  readonly files: readonly ChangedFile[];
  readonly live: boolean;
  /** What the list of files itself still lacks. */
  readonly standing: ReactNode;
}) {
  const { states, prefer, retry } = useFileDiffs(turn, files);
  const archived = useArchived(turn.thread);
  const { filter, folded, jump, toggle, place, setPlace } = useReview(turn);
  const [start] = useState(place);
  const shown = files.flatMap(({ path, kind }, file) =>
    filter === "all" || filter === kind
      ? [{ path, kind, file, state: states[file] ?? WAITING }]
      : [],
  );
  const total = diffTotal(
    shown.map(({ state }) => state),
    live,
  );
  const { shared } = changesLabel(changes);
  const filtered =
    filter === "all"
      ? undefined
      : `${changeKinds[filter].label} files only, ${shown.length} of ${files.length}`;

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.xs }}>
        <View style={[styles.row, { columnGap: spacing.md, rowGap: 0 }]}>
          {filtered ? <Copy kind="note">{filtered}</Copy> : null}
          {total ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
              {total.text ? <Copy kind="note">{total.text}</Copy> : null}
              {total.counts ? <DiffCounts counts={total.counts} /> : null}
            </View>
          ) : null}
          {shared ? <Copy kind="note">{shared}</Copy> : null}
        </View>
        {changes.incomplete ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs + 2 }}>
            <SFSymbol name="exclamationmark.triangle" size={13} tone="warn" />
            <Copy kind="note" style={{ flex: 1 }}>
              Some changes are missing or cut short.
            </Copy>
          </View>
        ) : null}
        {standing}
      </View>
      <ReviewDiff
        files={shown.map(({ path, kind, file, state }): ReviewFile => {
          const { label, icon, tone } = changeKinds[kind];
          const note = diffNote(state, { live, archived });
          const text = state.status === "ready" && state.diff.type === "text" ? state.diff : null;
          return {
            key: String(file),
            path,
            icon,
            kind: label,
            tone,
            document: text?.document,
            partial: text?.truncated ?? false,
            counts: diffCounts(state),
            note: note?.text,
            action: note?.retry ? "Try again" : undefined,
            folded: folded.has(file),
          };
        })}
        start={start}
        jump={jump && { key: String(jump.file), id: jump.id }}
        footnote={FOOTNOTE}
        onVisible={(keys) => prefer(keys.map(Number))}
        onPlace={setPlace}
        onToggle={(key) => toggle(Number(key))}
        onRetry={retry}
      />
    </View>
  );
}

/** In the pane's bar: a way to each file, and what to show of them. */
export function ReviewActions({
  turn,
  files,
  outdated,
}: {
  readonly turn: TurnRef;
  readonly files: readonly ChangedFile[];
  readonly outdated: string | undefined;
}) {
  const { filter, setFilter, jumpTo } = useReview(turn);
  const { copied, copy } = useCopy();
  const present = ChangeKind.options.flatMap((kind) => {
    const count = files.filter((file) => file.kind === kind).length;
    return count ? [{ kind, count }] : [];
  });
  const filters: MenuItem[] =
    present.length < 2
      ? []
      : [
          { id: "all", title: "All files", selected: filter === "all", section: "_filters" },
          ...present.map(({ kind, count }) => ({
            id: kind,
            title: `${changeKinds[kind].label} (${count})`,
            icon: changeKinds[kind].icon,
            selected: filter === kind,
            section: "_filters",
          })),
        ];

  function choose(id: string) {
    if (id === "copy") void copy(files.map(({ path }) => path).join("\n"), "Copied the file paths");
    else if (id === "all") setFilter(turn, "all");
    else {
      const chosen = present.find(({ kind }) => kind === id);
      if (chosen) setFilter(turn, chosen.kind);
    }
  }

  return (
    <>
      {files.length > 1 ? (
        <HeaderMenuButton
          icon="list.bullet"
          accessibilityLabel="Go to file"
          items={files.map(({ path, kind }, file) => {
            const { name, folder } = splitPath(path);
            return {
              id: String(file),
              title: name,
              subtitle: folder || undefined,
              icon: changeKinds[kind].icon,
            };
          })}
          onSelect={(id) => jumpTo(turn, Number(id), files[Number(id)].kind)}
        />
      ) : null}
      {copied ? (
        <IconButton icon="checkmark" accessibilityLabel="Copied" onPress={() => {}} />
      ) : (
        <HeaderMenuButton
          icon={filter === "all" ? "ellipsis.circle" : "line.3.horizontal.decrease.circle.fill"}
          accessibilityLabel={
            filter === "all"
              ? "Changes options"
              : `Changes options, ${changeKinds[filter].label} only`
          }
          items={[
            ...filters,
            {
              id: "copy",
              title: "Copy file paths",
              subtitle: outdated,
              icon: "doc.on.doc",
              section: "_copy",
            },
          ]}
          onSelect={choose}
        />
      )}
    </>
  );
}
