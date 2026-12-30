import { View } from "react-native";
import type { ChangedFile, Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
  Button,
  ChangedFileRow,
  Copy,
  DisclosureRow,
  DisclosureStack,
  OutputWell,
  SFSymbol,
  visibleText,
} from "../components/ui";
import {
  useArchived,
  useCanReview,
  useChangedFiles,
  useExpanded,
  useFileDiffs,
  useReview,
  type ChangesRecord,
} from "./disclosures";
import type { InspectorPayload } from "./Inspector";
import { changeKinds, changesLabel, diffCounts, noFilesLabel } from "./stateLabels";
import { ReadFailure } from "./TextDetail";

const INLINE_FILES = 60;

/** What the shown file list still lacks. */
export function ChangesStanding({
  thread,
  failed,
  loading,
  outdated,
  onRetry,
}: {
  readonly thread: string;
  readonly failed: boolean;
  readonly loading: boolean;
  readonly outdated: boolean;
  readonly onRetry: () => void;
}) {
  const archived = useArchived(thread);
  if (failed && archived)
    return <Copy kind="note">File changes aren’t available while a thread is archived.</Copy>;
  if (failed) return <ReadFailure text="Could not load the changed files." onRetry={onRetry} />;
  if (!outdated || loading) return null;
  return <Copy kind="note">Connect to load the latest changes.</Copy>;
}

/** Each file opens the Inspector at its diff. Its counts come from the diffs, which are then there already. */
function ReviewRows({
  record,
  files,
  onInspect,
}: {
  readonly record: ChangesRecord;
  readonly files: readonly ChangedFile[];
  readonly onInspect: () => void;
}) {
  const { states } = useFileDiffs(record, files);
  const { jumpTo } = useReview(record);
  return (
    <View>
      {files.slice(0, INLINE_FILES).map(({ path, kind }, file) => {
        const { icon, label, tone } = changeKinds[kind];
        return (
          <ChangedFileRow
            key={path}
            path={path}
            icon={icon}
            tone={tone}
            kind={label}
            counts={diffCounts(states[file])}
            onPress={() => {
              jumpTo(record, file, kind);
              onInspect();
            }}
          />
        );
      })}
    </View>
  );
}

function PathRows({ files }: { readonly files: readonly ChangedFile[] }) {
  return files.slice(0, INLINE_FILES).map(({ path, kind }) => {
    const { icon, label, tone } = changeKinds[kind];
    return (
      <View
        key={path}
        accessible
        accessibilityLabel={`${label}, ${visibleText(path)}`}
        style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}
      >
        <SFSymbol name={icon} size={11} weight="semibold" tone={tone} />
        <Copy kind="code" numberOfLines={1} ellipsizeMode="head" style={{ flex: 1 }}>
          {visibleText(path)}
        </Copy>
      </View>
    );
  });
}

/** Mounted only while the row is open, so a closed row does not hold on to its list. */
function ChangedFiles({
  record,
  onInspect,
}: {
  readonly record: ChangesRecord;
  readonly onInspect: () => void;
}) {
  const { files, live, failed, loading, outdated, readMore } = useChangedFiles(record);
  const review = useCanReview();
  return (
    <>
      {files?.length ? (
        <OutputWell>
          {review ? (
            <ReviewRows record={record} files={files} onInspect={onInspect} />
          ) : (
            <PathRows files={files} />
          )}
          {files.length > INLINE_FILES ? (
            <Button
              title={`Show all ${files.length} in inspector`}
              variant="ghost"
              size="compact"
              onPress={onInspect}
            />
          ) : null}
        </OutputWell>
      ) : failed ? null : (
        <Copy kind="note">
          {files
            ? noFilesLabel(record.changes!)
            : live
              ? "Loading changed files…"
              : "Connect to load changed files."}
        </Copy>
      )}
      <ChangesStanding
        thread={record.thread}
        failed={failed}
        loading={loading}
        outdated={outdated}
        onRetry={readMore}
      />
    </>
  );
}

export function Changes({
  turn,
  onInspect,
  onExpand,
}: {
  readonly turn: Turn;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpand?: () => void;
}) {
  const [expanded, setExpanded] = useExpanded(turn, "changes");
  if (!turn.changes) return null;
  const { title, partial, shared } = changesLabel(turn.changes);

  function inspect() {
    onInspect({ kind: "changes", turn });
  }

  return (
    <DisclosureStack>
      <DisclosureRow
        title={title}
        summary={shared}
        alert={partial}
        status={partial ? "warn" : "neutral"}
        icon="doc.text"
        expanded={expanded}
        onPress={() => {
          if (!expanded) onExpand?.();
          setExpanded(!expanded);
        }}
        onInspect={inspect}
      >
        <ChangedFiles record={turn} onInspect={inspect} />
      </DisclosureRow>
    </DisclosureStack>
  );
}
