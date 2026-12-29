import { useState } from "react";
import { View } from "react-native";
import type { TextSource } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
  copyText,
  Copy,
  HeaderMenuButton,
  IconButton,
  ListRow,
  ListSection,
  Notice,
  OutputHeading,
  Page,
  SFSymbol,
  TextPane,
  styles,
} from "../components/ui";
import { announcePoliteHint } from "../layout/platform";
import { useWorkspaceLayout } from "../layout/workspace";
import { ChangesStanding } from "./Changes";
import { turnText, type TurnText } from "./content";
import { useChangedFiles, useTurnRecord, useTurnText, type ChangesRecord } from "./disclosures";
import { outputKey } from "./outputStore";
import {
  changeKinds,
  changesLabel,
  emptyLabel,
  missingLabel,
  unfinishedLabel,
} from "./stateLabels";
import { ReadFailure } from "./TextDetail";

type TextPayload = {
  readonly kind: "text";
  readonly thread: string;
  readonly turn: string;
  readonly title: string;
  /** What produced the text. The bar has no room for a long one, so it heads the pane. */
  readonly command?: string;
  readonly source: TextSource;
  /** Stands in if the turn had left the snapshot before the pane opened. */
  readonly record: TurnText;
};

type ChangesPayload = {
  readonly kind: "changes";
  readonly title: string;
  readonly record: ChangesRecord;
};

export type InspectorPayload = TextPayload | ChangesPayload;

/** Kept in place of an offset, so running output that was followed opens at its end again. */
const AT_END = Infinity;

const OUTDATED = "Your desktop has a newer version";

function useInspectedText(payload: TextPayload) {
  const turn = useTurnRecord(payload);
  const record = (turn && turnText(turn, payload.source)) ?? payload.record;
  return { record, output: useTurnText(payload, payload.source, record) };
}

function useInspectedChanges(payload: ChangesPayload) {
  const record = useTurnRecord(payload.record) ?? payload.record;
  return { record, output: useChangedFiles(record) };
}

function CopyButton({
  text,
  partial,
}: {
  readonly text: string;
  /** Why the text is not all of it. */
  readonly partial?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await copyText(text);
    } catch {
      announcePoliteHint("Could not copy.");
      return;
    }
    announcePoliteHint(partial ? "Copied the loaded part" : "Copied");
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (copied || !partial || !text) {
    return (
      <IconButton
        icon={copied ? "checkmark" : "doc.on.doc"}
        accessibilityLabel={copied ? "Copied" : "Copy"}
        disabled={!text}
        onPress={() => void copy()}
      />
    );
  }
  return (
    <HeaderMenuButton
      icon="doc.on.doc"
      accessibilityLabel="Copy"
      items={[
        {
          id: "loaded",
          title: "Copy loaded text",
          subtitle: partial,
          icon: "doc.on.doc",
        },
      ]}
      onSelect={() => void copy()}
    />
  );
}

function CopyTextAction({ payload }: { readonly payload: TextPayload }) {
  const { output } = useInspectedText(payload);
  const { text, outdated, more } = output;
  const partial = outdated ? OUTDATED : more ? "More remains on your desktop" : undefined;
  return <CopyButton text={text} partial={partial} />;
}

function CopyPathsAction({ payload }: { readonly payload: ChangesPayload }) {
  const { files, outdated } = useInspectedChanges(payload).output;
  const paths = (files ?? []).map((file) => file.path).join("\n");
  return <CopyButton text={paths} partial={outdated ? OUTDATED : undefined} />;
}

/** Sits in the pane's navigation bar. */
export function InspectorActions({ payload }: { readonly payload: InspectorPayload }) {
  return payload.kind === "text" ? (
    <CopyTextAction key={outputKey(payload)} payload={payload} />
  ) : (
    <CopyPathsAction key={changesKey(payload)} payload={payload} />
  );
}

function changesKey({ record: { thread, turn } }: ChangesPayload) {
  return outputKey({ thread, turn, source: "changes" });
}

function TextInspector({
  payload,
  offsetKey,
}: {
  readonly payload: TextPayload;
  readonly offsetKey: string;
}) {
  const { getInspectorScrollOffset, setInspectorScrollOffset } = useWorkspaceLayout();
  const { record, output } = useInspectedText(payload);
  const running = record.state === "running";
  const [start] = useState(() => getInspectorScrollOffset(offsetKey) ?? (running ? AT_END : 0));
  const { text, failed, readMore } = output;
  const heading = payload.command ? <OutputHeading>{payload.command}</OutputHeading> : null;

  if (!text) {
    return (
      <View style={{ flex: 1 }}>
        {heading}
        <Page>
          {failed ? (
            <ReadFailure onRetry={readMore} />
          ) : (
            <Copy kind="note">{emptyLabel(output, record.state)}</Copy>
          )}
        </Page>
      </View>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      {heading}
      {failed ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.sm }}>
          <ReadFailure onRetry={readMore} />
        </View>
      ) : null}
      <TextPane
        text={text}
        mono={payload.source.type === "work" || payload.source.type === "subagent_work"}
        live={running}
        startAtEnd={start === AT_END}
        initialOffset={start === AT_END ? 0 : start}
        status={missingLabel(output) ?? unfinishedLabel(record.state)}
        onPosition={(offset, atEnd) =>
          setInspectorScrollOffset(offsetKey, running && atEnd ? AT_END : offset)
        }
        onNearEnd={() => {
          const { live, loading, outdated, more, full } = output;
          if (live && more && !(full || outdated || loading || failed)) readMore();
        }}
      />
    </View>
  );
}

function ChangesInspector({
  payload,
  offsetKey,
}: {
  readonly payload: ChangesPayload;
  readonly offsetKey: string;
}) {
  const { getInspectorScrollOffset, setInspectorScrollOffset } = useWorkspaceLayout();
  const { record, output } = useInspectedChanges(payload);
  const { files, live, failed, loading, outdated, readMore } = output;
  const label = record.changes && changesLabel(record.changes);

  return (
    <Page
      jumpToEnd
      initialScrollOffset={getInspectorScrollOffset(offsetKey)}
      onScrollOffset={(offset) => setInspectorScrollOffset(offsetKey, offset)}
    >
      <View style={styles.group}>
        {label?.partial ? <Notice tone="warn" text="Some changes could not be counted." /> : null}
        {files?.length ? (
          <ListSection title={label?.shared}>
            {files.map(({ path, kind }) => {
              const { icon, label, tone } = changeKinds[kind];
              return (
                <ListRow
                  key={path}
                  title={path}
                  detail={label}
                  leading={<SFSymbol name={icon} size={12} weight="semibold" tone={tone} />}
                />
              );
            })}
          </ListSection>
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
      </View>
    </Page>
  );
}

export function InspectorView({ payload }: { readonly payload: InspectorPayload }) {
  if (payload.kind === "text") {
    const key = outputKey(payload);
    return <TextInspector key={key} payload={payload} offsetKey={key} />;
  }
  const key = changesKey(payload);
  return <ChangesInspector key={key} payload={payload} offsetKey={key} />;
}
