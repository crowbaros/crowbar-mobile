import { useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { TextSource, Turn } from "@crowbar/contracts";
import { spacing } from "../design/tokens";
import {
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
  useCopy,
  visibleText,
} from "../components/ui";
import { useHost } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { ChangesStanding } from "./Changes";
import { turnText } from "./content";
import { useCanReview, useChangedFiles, useTurnText } from "./disclosures";
import { outputKey } from "./outputStore";
import { Review, ReviewActions } from "./Review";
import {
  changeKinds,
  changesLabel,
  emptyLabel,
  missingLabel,
  noFilesLabel,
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

/** A message the host names no source for, because it always sends it whole. */
type MessagePayload = {
  readonly kind: "message";
  readonly turn: Turn;
  readonly title: string;
  /** Names it within the turn. */
  readonly row: string;
  readonly text: string;
};

export type InspectorPayload = TextPayload | ChangesPayload | MessagePayload;

/**
 * What the Inspector shows, with its turn as it is now, or as it was last seen once it has left the
 * snapshot. The screen holds this, since the pane is mounted anew between column and sheet.
 */
export function useInspected() {
  const { machine } = useHost();
  const [inspected, setInspected] = useState<InspectorPayload | null>(null);
  const turn = useSyncExternalStore(machine.subscribe, () => {
    // A message carries its own text, so it needs nothing newer.
    if (!inspected || inspected.kind === "message") return undefined;
    const shown = inspected.turn;
    const { turns } = machine.getState().snapshot;
    return turns.find((row) => row.thread === shown.thread && row.turn === shown.turn);
  });
  if (inspected && inspected.kind !== "message" && turn && turn !== inspected.turn) {
    if (contentIn(inspected, turn)) setInspected({ ...inspected, turn });
  }
  return [inspected, setInspected] as const;
}

function contentIn(payload: TextPayload | ChangesPayload, turn: Turn) {
  return payload.kind === "text" ? turnText(turn, payload.source) : turn.changes;
}

export function inspectorTitle(payload: InspectorPayload) {
  return payload.kind === "changes" ? changesLabel(payload.turn.changes!).title : payload.title;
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
  const { copied, copy } = useCopy();
  const press = () => void copy(text, partial ? "Copied the loaded part" : undefined);

  if (copied || !partial || !text) {
    return (
      <IconButton
        icon={copied ? "checkmark" : "doc.on.doc"}
        accessibilityLabel={copied ? "Copied" : "Copy"}
        disabled={!text}
        onPress={press}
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
      onSelect={press}
    />
  );
}

function CopyTextAction({ payload }: { readonly payload: TextPayload }) {
  const { output } = useInspectedText(payload);
  const { text, outdated, more } = output;
  const partial = outdated ? OUTDATED : more ? "More remains on your desktop" : undefined;
  return <CopyButton text={text} partial={partial} />;
}

function ChangesActions({ payload }: { readonly payload: ChangesPayload }) {
  const { files, outdated } = useChangedFiles(payload.turn);
  const review = useCanReview();
  if (review && files?.length)
    return (
      <ReviewActions turn={payload.turn} files={files} outdated={outdated ? OUTDATED : undefined} />
    );
  const paths = (files ?? []).map((file) => file.path).join("\n");
  return <CopyButton text={paths} partial={outdated ? OUTDATED : undefined} />;
}

/** Sits in the pane's navigation bar. */
export function InspectorActions({ payload }: { readonly payload: InspectorPayload }) {
  if (payload.kind === "message")
    return <CopyButton key={payloadKey(payload)} text={payload.text} />;
  return payload.kind === "text" ? (
    <CopyTextAction key={payloadKey(payload)} payload={payload} />
  ) : (
    <ChangesActions key={payloadKey(payload)} payload={payload} />
  );
}

function payloadKey(payload: InspectorPayload) {
  const { thread, turn } = payload.turn;
  if (payload.kind === "message") return JSON.stringify([thread, turn, payload.row]);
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

function MessageInspector({
  text,
  offsetKey,
}: {
  readonly text: string;
  readonly offsetKey: string;
}) {
  const { getInspectorScrollOffset, setInspectorScrollOffset } = useWorkspaceLayout();
  const [start] = useState(() => getInspectorScrollOffset(offsetKey));
  return (
    <TextPane
      text={text}
      mono={false}
      initialOffset={start}
      onPosition={(offset) => setInspectorScrollOffset(offsetKey, offset)}
    />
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
  const review = useCanReview();
  const changes = payload.turn.changes!;
  const label = changesLabel(changes);
  const standing = (
    <ChangesStanding
      thread={payload.turn.thread}
      failed={failed}
      loading={loading}
      outdated={outdated}
      onRetry={readMore}
    />
  );

  if (review && files?.length)
    return (
      <Review turn={payload.turn} changes={changes} files={files} live={live} standing={standing} />
    );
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
                  title={visibleText(path)}
                  detail={label}
                  leading={<SFSymbol name={icon} size={12} weight="semibold" tone={tone} />}
                />
              );
            })}
          </ListSection>
        ) : failed ? null : (
          <Copy kind="note">
            {files
              ? noFilesLabel(changes)
              : live
                ? "Loading changed files…"
                : "Connect to load changed files."}
          </Copy>
        )}
        {standing}
      </View>
    </Page>
  );
}

export function InspectorView({ payload }: { readonly payload: InspectorPayload }) {
  const key = payloadKey(payload);
  if (payload.kind === "message")
    return <MessageInspector key={key} text={payload.text} offsetKey={key} />;
  return payload.kind === "text" ? (
    <TextInspector key={key} payload={payload} offsetKey={key} />
  ) : (
    <ChangesInspector key={key} payload={payload} offsetKey={key} />
  );
}
