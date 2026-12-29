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
import { turnText, type TurnText } from "./content";
import {
  changesRecord,
  useChangedFiles,
  useTurnRecord,
  useTurnText,
  type ChangesRecord,
} from "./disclosures";
import { outputKey } from "./outputStore";
import { changeKinds, changesLabel, unfinishedLabel } from "./stateLabels";
import { ReadFailure } from "./TextDetail";

type TextPayload = {
  readonly kind: "text";
  readonly thread: string;
  readonly turn: string;
  readonly title: string;
  /** What produced the text. The bar has no room for a long one, so it heads the pane. */
  readonly command?: string;
  readonly source: TextSource;
  /** Stands in if the turn leaves the snapshot while the pane is open. */
  readonly record: TurnText;
};

type ChangesPayload = {
  readonly kind: "changes";
  readonly title: string;
  readonly record: ChangesRecord;
};

export type InspectorPayload = TextPayload | ChangesPayload;

function useInspectedText(payload: TextPayload) {
  const turn = useTurnRecord(payload);
  const record = (turn && turnText(turn, payload.source)) ?? payload.record;
  return { record, output: useTurnText(payload, payload.source, record) };
}

function useInspectedChanges(payload: ChangesPayload) {
  const turn = useTurnRecord(payload.record);
  const record = turn ? changesRecord(turn) : payload.record;
  return { record, output: useChangedFiles(record, true) };
}

function CopyButton({
  text,
  partial = false,
}: {
  readonly text: string;
  readonly partial?: boolean;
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

  if (copied || !partial) {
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
          subtitle: "More remains on your desktop",
          icon: "doc.on.doc",
        },
      ]}
      onSelect={() => void copy()}
    />
  );
}

function CopyTextAction({ payload }: { readonly payload: TextPayload }) {
  const { output } = useInspectedText(payload);
  return <CopyButton text={output.text} partial={output.more} />;
}

function CopyPathsAction({ payload }: { readonly payload: ChangesPayload }) {
  const { files } = useInspectedChanges(payload).output;
  return <CopyButton text={(files ?? []).map((file) => file.path).join("\n")} />;
}

/** Sits in the pane's navigation bar. */
export function InspectorActions({ payload }: { readonly payload: InspectorPayload }) {
  return payload.kind === "text" ? (
    <CopyTextAction payload={payload} />
  ) : (
    <CopyPathsAction payload={payload} />
  );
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
  const [startAtEnd] = useState(record.state === "running");
  const [initialOffset] = useState(() => getInspectorScrollOffset(offsetKey));
  const { text, status, more, full, live, readMore } = output;
  const loading = status === "loading";
  const heading = payload.command ? <OutputHeading>{payload.command}</OutputHeading> : null;

  if (!text) {
    return (
      <View style={{ flex: 1 }}>
        {heading}
        <Page>
          {status === "failed" ? (
            <ReadFailure onRetry={readMore} />
          ) : (
            <Copy kind="note">
              {loading
                ? "Loading…"
                : record.cut
                  ? "Connect to load this output."
                  : record.state === "running"
                    ? "No output yet."
                    : "No output."}
            </Copy>
          )}
        </Page>
      </View>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      {heading}
      {status === "failed" ? (
        <View style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.sm }}>
          <ReadFailure onRetry={readMore} />
        </View>
      ) : null}
      <TextPane
        text={text}
        mono={payload.source.type === "work" || payload.source.type === "subagent_work"}
        startAtEnd={startAtEnd}
        initialOffset={initialOffset}
        status={
          loading
            ? "Loading more…"
            : !more
              ? unfinishedLabel(record.state)
              : full
                ? "Read the rest on your desktop"
                : live
                  ? "Scroll for more"
                  : "Connect to load the rest"
        }
        onOffset={(offset) => setInspectorScrollOffset(offsetKey, offset)}
        onNearEnd={() => {
          if (more && !full && live && status === "ready") readMore();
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
  const { files, status, live, readMore } = output;
  const label = record.changes && changesLabel(record.changes);

  return (
    <Page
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
      </View>
    </Page>
  );
}

export function InspectorView({ payload }: { readonly payload: InspectorPayload }) {
  if (payload.kind === "text") {
    const key = outputKey(payload);
    return <TextInspector key={key} payload={payload} offsetKey={key} />;
  }
  const { thread, turn } = payload.record;
  const key = outputKey({ thread, turn, source: "changes" });
  return <ChangesInspector key={key} payload={payload} offsetKey={key} />;
}
