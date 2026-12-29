import { View } from "react-native";
import type { Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
  Button,
  Copy,
  DisclosureRow,
  DisclosureStack,
  OutputWell,
  SFSymbol,
} from "../components/ui";
import { useChangedFiles, useExpanded, type ChangesRecord } from "./disclosures";
import type { InspectorPayload } from "./Inspector";
import { changeKinds, changesLabel } from "./stateLabels";
import { ReadFailure } from "./TextDetail";

const INLINE_FILES = 60;

/** What the shown file list still lacks. */
export function ChangesStanding({
  failed,
  loading,
  outdated,
  onRetry,
}: {
  readonly failed: boolean;
  readonly loading: boolean;
  readonly outdated: boolean;
  readonly onRetry: () => void;
}) {
  if (failed) return <ReadFailure text="Could not load the changed files." onRetry={onRetry} />;
  if (!outdated || loading) return null;
  return <Copy kind="note">Connect to load the latest changes.</Copy>;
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
  return (
    <>
      {files?.length ? (
        <OutputWell>
          {files.slice(0, INLINE_FILES).map(({ path, kind }) => {
            const { icon, label, tone } = changeKinds[kind];
            return (
              <View
                key={path}
                accessible
                accessibilityLabel={`${label}, ${path}`}
                style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}
              >
                <SFSymbol name={icon} size={11} weight="semibold" tone={tone} />
                <Copy kind="code" numberOfLines={1} ellipsizeMode="head" style={{ flex: 1 }}>
                  {path}
                </Copy>
              </View>
            );
          })}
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
            ? "No file list returned."
            : live
              ? "Loading changed files…"
              : "Connect to load changed files."}
        </Copy>
      )}
      <ChangesStanding failed={failed} loading={loading} outdated={outdated} onRetry={readMore} />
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
    onInspect({ kind: "changes", title, record: turn });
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
