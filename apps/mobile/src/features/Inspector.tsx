import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { TextSource, Turn } from "@crowbar/contracts";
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
import { useHost } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { ChangesStanding } from "./Changes";
import { turnText } from "./content";
import { useChangedFiles, useTurnText } from "./disclosures";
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
  readonly turn: Turn;
  readonly title: string;
  /** What produced the text. The bar has no room for a long one, so it heads the pane. */
  readonly command?: string;
  readonly source: TextSource;
};

type ChangesPayload = {
  readonly kind: "changes";
  readonly turn: Turn;
};

export type InspectorPayload = TextPayload | ChangesPayload;

/**
 * What the Inspector shows, with its turn as it is now, or as it was last seen once it has left the
 * snapshot. The screen holds this, since the pane is mounted anew between column and sheet.
 */
export function useInspected() {
  const { machine } = useHost();
  const [inspected, setInspected] = useState<InspectorPayload | null>(null);
  const turn = useSyncExternalStore(machine.subscribe, () => {
    const shown = inspected?.turn;
    if (!shown) return undefined;
    const { turns } = machine.getState().snapshot;
    return turns.find((row) => row.thread === shown.thread && row.turn === shown.turn);
  });
  if (inspected && turn && turn !== inspected.turn && contentIn(inspected, turn))
    setInspected({ ...inspected, turn });
  return [inspected, setInspected] as const;
}

function contentIn(payload: InspectorPayload, turn: Turn) {
  return payload.kind === "text" ? turnText(turn, payload.source) : turn.changes;
}

export function inspectorTitle(payload: InspectorPayload) {
  return payload.kind === "text" ? payload.title : changesLabel(payload.turn.changes!).title;
}

/** Kept in place of an offset, so running output that was followed opens at its end again. */
const AT_END = Infinity;

const OUTDATED = "Your desktop has a newer version";

function useInspectedText({ turn, source }: TextPayload) {
  const record = turnText(turn, source)!;
  return { record, output: useTurnText(turn, source, record) };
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
  const { files, outdated } = useChangedFiles(payload.turn);
  const paths = (files ?? []).map((file) => file.path).join("\n");
  return <CopyButton text={paths} partial={outdated ? OUTDATED : undefined} />;
}

/** Sits in the pane's navigation bar. */
export function InspectorActions({ payload }: { readonly payload: InspectorPayload }) {
  return payload.kind === "text" ? (
    <CopyTextAction key={payloadKey(payload)} payload={payload} />
  ) : (
    <CopyPathsAction key={payloadKey(payload)} payload={payload} />
  );
}

function payloadKey(payload: InspectorPayload) {
  const { thread, turn } = payload.turn;
  return outputKey({ thread, turn, source: payload.kind === "text" ? payload.source : "changes" });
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
  const { files, live, failed, loading, outdated, readMore } = useChangedFiles(payload.turn);
  const label = changesLabel(payload.turn.changes!);

  return (
    <Page
      jumpToEnd
      initialScrollOffset={getInspectorScrollOffset(offsetKey)}
      onScrollOffset={(offset) => setInspectorScrollOffset(offsetKey, offset)}
    >
      <View style={styles.group}>
        {label.partial ? <Notice tone="warn" text="Some changes could not be counted." /> : null}
        {files?.length ? (
          <ListSection title={label.shared}>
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
  const key = payloadKey(payload);
  return payload.kind === "text" ? (
    <TextInspector key={key} payload={payload} offsetKey={key} />
  ) : (
    <ChangesInspector key={key} payload={payload} offsetKey={key} />
  );
}
