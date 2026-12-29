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
import { changesRecord, useChangedFiles, useExpanded } from "./disclosures";
import type { InspectorPayload } from "./Inspector";
import { changeKinds, changesLabel } from "./stateLabels";
import { ReadFailure } from "./TextDetail";

const INLINE_FILES = 60;

export function Changes({
  turn,
  onInspect,
  onExpand,
}: {
  readonly turn: Turn;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpand?: () => void;
}) {
  const [expanded = false, setExpanded] = useExpanded(turn, "changes");
  const record = changesRecord(turn);
  const { files, status, live, readMore } = useChangedFiles(record, expanded && !!turn.changes);
  if (!turn.changes) return null;
  const { title, partial, shared } = changesLabel(turn.changes);

  function inspect() {
    onInspect({ kind: "changes", title, record });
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
                onPress={inspect}
              />
            ) : null}
          </OutputWell>
        ) : status === "failed" ? null : (
          <Copy kind="note">
            {files
              ? "No file list returned."
              : live
                ? "Loading changed files…"
                : "Connect to load changed files."}
          </Copy>
        )}
        {status === "failed" ? (
          <ReadFailure text="Could not load the changed files." onRetry={readMore} />
        ) : null}
      </DisclosureRow>
    </DisclosureStack>
  );
}
