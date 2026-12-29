import { useEffect, useRef, useState } from "react";
import { Image, Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ChangedFile, Row, TextSource, Turn } from "@crowbar/contracts";
import { spacing, useTheme } from "../design/tokens";
import {
  Button,
  CodeBlock,
  Copy,
  DisclosureRow,
  IconButton,
  ImageTrigger,
  Notice,
  StatusPill,
  Surface,
  styles,
} from "../components/ui";
import { useAction, useMachine } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import type { InspectorPayload } from "./Inspector";
import { interleave, partKey, readOutput, subagentItems } from "./content";
import { Markdown } from "./Markdown";
import { UserMessage } from "./UserMessage";

function firstPreviewLine(preview?: string): string | undefined {
  if (!preview) return undefined;
  const line = preview
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find(Boolean);
  return line || undefined;
}

function workStatus(state: string): "running" | "done" | "warn" | "error" | "neutral" {
  if (state === "running") return "running";
  if (state === "done") return "done";
  if (state === "stopped" || state === "interrupted") return "warn";
  if (state === "error" || state === "failed") return "error";
  return "neutral";
}

function workSummary(state: string, preview?: string): string | undefined {
  const stateLabel = state !== "done" && state !== "running" ? state : undefined;
  const line = firstPreviewLine(preview);
  const combined = [stateLabel, line].filter(Boolean).join(" · ");
  return combined || undefined;
}

function TextDetail({
  turn,
  source,
  label,
  status = "neutral",
  summary,
  preview,
  onInspect,
  onExpand,
}: {
  readonly turn: Turn;
  readonly source: TextSource;
  readonly label: string;
  readonly status?: "neutral" | "done" | "running" | "warn" | "error";
  readonly summary?: string;
  readonly preview?: string;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpand?: () => void;
}) {
  const { machine, live } = useMachine();
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [output, setOutput] = useState<{
    text: string;
    next_offset: number | null;
  }>({ text: "", next_offset: 0 });
  const generationRef = useRef(0);
  const { text: full, next_offset: offset } = output;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- invalidate in-flight output requests when component unmounts or turn identity changes
  useEffect(() => {
    return () => {
      generationRef.current += 1;
    };
  }, [turn.thread, turn.turn]);

  function load() {
    void run(async () => {
      const gen = ++generationRef.current;
      const next = await readOutput(output, async (nextOffset) => {
        const reply = await machine.request({
          type: "read_text",
          thread: turn.thread,
          turn: turn.turn,
          source,
          offset: nextOffset,
        });
        if (reply.type !== "text") throw new Error();
        return reply;
      });
      if (generationRef.current === gen) {
        setOutput(next);
      }
    }, "Could not read this output. Try again when connected.");
  }

  const collapsedSummary = !open ? (summary ?? firstPreviewLine(preview)) : undefined;
  const displayText = full || preview;

  return (
    <DisclosureRow
      title={label}
      summary={collapsedSummary}
      status={status}
      expanded={open}
      onPress={() => {
        if (!open) {
          onExpand?.();
          if (live && !busy && offset === 0) load();
        }
        setOpen(!open);
      }}
    >
      {displayText ? (
        <CodeBlock inset>{displayText}</CodeBlock>
      ) : (
        <Copy kind="note">
          {busy ? "Loading…" : live ? "No output." : "Connect to load this output."}
        </Copy>
      )}
      {live && (
        <View style={styles.row}>
          <Button
            title={offset === null ? "Refresh output" : offset ? "Load more" : "Read output"}
            variant="secondary"
            size="compact"
            loading={busy}
            onPress={load}
          />
          <Button
            title="Inspect"
            icon="arrow.up.left.and.arrow.down.right"
            variant="ghost"
            size="compact"
            disabled={busy}
            onPress={() =>
              onInspect({
                kind: "text",
                thread: turn.thread,
                turn: turn.turn,
                title: label,
                source,
                preview,
              })
            }
          />
        </View>
      )}
      <Notice text={error} />
    </DisclosureRow>
  );
}

function Fold({
  row,
  turn,
  onInspect,
  onExpand,
}: {
  readonly row: Row;
  readonly turn: Turn;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpand?: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (row.type === "steer") {
    return (
      <Surface>
        <Copy kind="note" tone="agent">
          Steered
        </Copy>
        <Copy selectable>{row.text}</Copy>
      </Surface>
    );
  }
  if (row.type === "work") {
    return (
      <TextDetail
        turn={turn}
        source={{ type: "work", id: row.work.id }}
        label={row.work.title}
        status={workStatus(row.work.state)}
        summary={workSummary(row.work.state, row.work.preview)}
        preview={row.work.preview}
        onInspect={onInspect}
        onExpand={onExpand}
      />
    );
  }
  if (row.type === "thought") {
    return (
      <TextDetail
        turn={turn}
        source={{ type: "thought", id: row.id }}
        label="Reasoning"
        preview={row.preview}
        onInspect={onInspect}
        onExpand={onExpand}
      />
    );
  }
  return (
    <DisclosureRow
      title={row.title}
      summary={!open ? row.state : undefined}
      status={workStatus(row.state)}
      expanded={open}
      onPress={() => {
        if (!open) onExpand?.();
        setOpen(!open);
      }}
    >
      <View style={{ gap: spacing.md }}>
        {subagentItems(row.items).map(({ type, item, key, index }) => {
          if (type === "work") {
            return (
              <TextDetail
                key={key}
                turn={turn}
                label={item.work.title}
                status={workStatus(item.work.state)}
                summary={workSummary(item.work.state, item.work.preview)}
                preview={item.work.preview}
                onInspect={onInspect}
                onExpand={onExpand}
                source={{
                  type: "subagent_work",
                  subagent: row.id,
                  id: item.work.id,
                }}
              />
            );
          }
          return (
            <View key={key} style={styles.group}>
              <Copy kind="note" tone="agent">
                {item.role}
              </Copy>
              <Markdown
                text={item.text}
                rowKey={`${turn.thread}:${turn.turn}:${row.id}:${index}`}
                onResize={onExpand}
              />
              {turn.cut.some(
                (s) => s.type === "subagent_message" && s.subagent === row.id && s.index === index,
              ) && (
                <TextDetail
                  turn={turn}
                  label="Full message"
                  onInspect={onInspect}
                  onExpand={onExpand}
                  source={{
                    type: "subagent_message",
                    subagent: row.id,
                    index,
                  }}
                />
              )}
            </View>
          );
        })}
      </View>
    </DisclosureRow>
  );
}

function Changes({
  turn,
  onInspect,
  onExpand,
}: {
  readonly turn: Turn;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpand?: () => void;
}) {
  const { machine, live } = useMachine();
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<ChangedFile[]>();
  if (!turn.changes) return null;
  const { files: count, incomplete, with_others } = turn.changes;
  const title = count + (count === 1 ? " changed file" : " changed files");
  const summaryParts = [
    incomplete ? "Some changes could not be counted" : undefined,
    with_others > 0 ? `Shared changes · ${with_others}` : undefined,
  ].filter(Boolean);

  function load() {
    void run(async () => {
      const reply = await machine.request({
        type: "turn_changes",
        thread: turn.thread,
        turn: turn.turn,
      });
      if (reply.type !== "turn_changes") throw new Error();
      setFiles(reply.files);
    }, "Could not read the changed files. Try again when connected.");
  }

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    onExpand?.();
    setOpen(true);
    if (!files && live && !busy) load();
  }

  return (
    <DisclosureRow
      title={title}
      summary={!open && summaryParts.length > 0 ? summaryParts.join(" · ") : undefined}
      status={busy ? "running" : incomplete ? "warn" : "neutral"}
      disabled={!open && !live && !files}
      expanded={open}
      onPress={toggle}
    >
      {incomplete && <Copy kind="note">Some changes could not be counted.</Copy>}
      {with_others > 0 && <Copy kind="note">Shared changes · {with_others}</Copy>}
      {files && files.length > 0 ? (
        <CodeBlock inset>{files.map((file) => `${file.kind} · ${file.path}`).join("\n")}</CodeBlock>
      ) : (
        <Copy kind="note">
          {busy
            ? "Loading changed files…"
            : files
              ? "No file list returned."
              : "Connect to load changed files."}
        </Copy>
      )}
      {live && (
        <View style={styles.row}>
          <Button
            title={files ? "Refresh list" : "Load files"}
            variant="secondary"
            size="compact"
            loading={busy}
            onPress={load}
          />
          <Button
            title="Inspect changes"
            icon="arrow.up.left.and.arrow.down.right"
            variant="ghost"
            size="compact"
            disabled={busy}
            onPress={() =>
              onInspect({
                kind: "changes",
                thread: turn.thread,
                turn: turn.turn,
                title,
                count,
                incomplete,
                withOthers: with_others,
              })
            }
          />
        </View>
      )}
      <Notice text={error} />
    </DisclosureRow>
  );
}

function Picture({
  thread,
  image,
  number,
}: {
  readonly thread: string;
  readonly image: string;
  readonly number: number;
}) {
  const { machine, live } = useMachine();
  const { closeInspectorAndRun } = useWorkspaceLayout();
  const theme = useTheme();
  const { busy, error, run } = useAction();
  const [uri, setUri] = useState("");
  const [open, setOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const title = "Image " + number;

  function openViewer() {
    closeInspectorAndRun(() => setOpen(true));
  }

  function load() {
    void run(async () => {
      const reply = await machine.request({
        type: "read_image",
        thread,
        image,
      });
      if (reply.type !== "image" || !/^image\/(png|jpeg|webp|gif)$/.test(reply.mime_type)) {
        throw new Error();
      }
      setUri("data:" + reply.mime_type + ";base64," + reply.data_base64);
    }, "Could not load this image. Try again when connected.");
  }

  if (!uri) {
    return (
      <View style={styles.group}>
        <Button
          title={busy ? "Opening…" : title}
          icon="photo"
          variant="secondary"
          size="compact"
          loading={busy}
          disabled={!live}
          onPress={load}
        />
        <Notice text={error} />
      </View>
    );
  }
  if (invalid) return <Copy kind="note">This image cannot be displayed.</Copy>;
  return (
    <>
      <ImageTrigger label={title} onPress={openViewer}>
        <Image
          source={{ uri }}
          style={{ width: 96, height: 68, borderRadius: 8 }}
          resizeMode="contain"
          onError={() => setInvalid(true)}
        />
      </ImageTrigger>
      <Modal visible={open} presentationStyle="fullScreen" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={{ backgroundColor: theme.bg.canvas, flex: 1 }}>
          <View
            style={[
              styles.row,
              {
                justifyContent: "space-between",
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.sm,
                borderBottomWidth: 1,
                borderBottomColor: theme.border.subtle,
              },
            ]}
          >
            <Copy kind="label">{title}</Copy>
            <IconButton
              icon="xmark"
              accessibilityLabel="Close image"
              variant="tonal"
              onPress={() => setOpen(false)}
            />
          </View>
          <ScrollView
            maximumZoomScale={5}
            minimumZoomScale={1}
            bouncesZoom
            centerContent
            contentContainerStyle={{ flexGrow: 1, padding: spacing.md }}
          >
            <Image
              source={{ uri }}
              accessibilityLabel={title}
              resizeMode="contain"
              style={{ flex: 1, minHeight: 240 }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

export function TurnView({
  turn,
  onInspect,
  onExpandDisclosure,
}: {
  readonly turn: Turn;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpandDisclosure?: () => void;
}) {
  const parts = interleave(turn);
  const rowKey = `${turn.thread}:${turn.turn}`;
  const hasAgentContent =
    parts.length > 0 ||
    turn.cut.some((s) => s.type === "answer") ||
    turn.images.length > 0 ||
    Boolean(turn.changes) ||
    turn.queued.length > 0 ||
    turn.state !== "done" ||
    Boolean(turn.error);

  return (
    <View style={{ gap: spacing.md }}>
      <UserMessage text={turn.message} rowKey={rowKey} onExpand={onExpandDisclosure}>
        {turn.cut.some((s) => s.type === "message") && (
          <TextDetail
            turn={turn}
            source={{ type: "message" }}
            label="Full message"
            onInspect={onInspect}
            onExpand={onExpandDisclosure}
          />
        )}
      </UserMessage>
      {hasAgentContent && (
        <View style={{ gap: spacing.sm + 2 }}>
          <Copy kind="note" tone="agent">
            Agent
          </Copy>
          {parts.map((part, i) =>
            typeof part === "string" ? (
              <Markdown
                key={partKey(part, i)}
                text={part}
                streaming={turn.state === "running" && i === parts.length - 1}
                rowKey={`${rowKey}:${i}`}
                onResize={onExpandDisclosure}
              />
            ) : (
              <Fold
                key={partKey(part, i)}
                row={part}
                turn={turn}
                onInspect={onInspect}
                onExpand={onExpandDisclosure}
              />
            ),
          )}
          {turn.cut.some((s) => s.type === "answer") && (
            <TextDetail
              turn={turn}
              source={{ type: "answer" }}
              label="Full answer"
              onInspect={onInspect}
              onExpand={onExpandDisclosure}
            />
          )}
          {turn.images.length > 0 && (
            <View style={styles.row}>
              {turn.images.map((image, i) => (
                <Picture key={image} image={image} thread={turn.thread} number={i + 1} />
              ))}
            </View>
          )}
          <Changes turn={turn} onInspect={onInspect} onExpand={onExpandDisclosure} />
          {turn.queued.map((item) => (
            <Copy key={item.id} kind="note">
              {item.state} · {item.text}
            </Copy>
          ))}
          {turn.state !== "done" && (
            <StatusPill
              label={turn.state === "running" ? "Working…" : turn.state}
              tone={turn.state === "running" ? "working" : "neutral"}
              dot={turn.state === "running" ? "working" : undefined}
            />
          )}
          {turn.error && <Notice text={turn.error} />}
        </View>
      )}
    </View>
  );
}
