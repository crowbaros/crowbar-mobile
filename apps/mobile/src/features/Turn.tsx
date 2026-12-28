import { useState } from "react";
import { Image, Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ChangedFile, Row, TextSource, Turn } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import { Action, Copy, ImageTrigger, Notice, Surface, styles } from "../components/ui";
import { useAction, useMachine } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { interleave, partKey, readOutput, subagentItems } from "./content";
import { Markdown } from "./Markdown";

function TextDetail({
  turn,
  source,
  label,
  preview,
}: {
  turn: Turn;
  source: TextSource;
  label: string;
  preview?: string;
}) {
  const { machine, live } = useMachine();
  const { openInspector } = useWorkspaceLayout();
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const [output, setOutput] = useState<{
    text: string;
    next_offset: number | null;
  }>({ text: "", next_offset: 0 });
  const { text: full, next_offset: offset } = output;
  function load() {
    void run(async () => {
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
      setOutput(next);
    }, "Could not read this output. Try again when connected.");
  }
  return (
    <View style={styles.group}>
      <Action
        title={label}
        expanded={open}
        onPress={() => {
          if (!open && live && !busy && offset === 0) load();
          setOpen(!open);
        }}
      />
      {open && (
        <>
          <Copy kind="code" selectable>
            {full ||
              preview ||
              (busy ? "Loading…" : live ? "No output." : "Connect to load this output.")}
          </Copy>
          {live && !busy && (
            <View style={styles.row}>
              <Action
                title={offset === null ? "Refresh output" : offset ? "Load more" : "Read output"}
                onPress={load}
              />
              <Action
                title="Inspect"
                onPress={() =>
                  openInspector({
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
        </>
      )}
    </View>
  );
}

function Fold({ row, turn }: { row: Row; turn: Turn }) {
  const [open, setOpen] = useState(false);
  if (row.type === "steer") return <Copy selectable>Steered · {row.text}</Copy>;
  if (row.type === "work")
    return (
      <TextDetail
        turn={turn}
        source={{ type: "work", id: row.work.id }}
        label={row.work.title + " · " + row.work.state}
        preview={row.work.preview}
      />
    );
  if (row.type === "thought")
    return (
      <TextDetail
        turn={turn}
        source={{ type: "thought", id: row.id }}
        label="Reasoning"
        preview={row.preview}
      />
    );
  return (
    <View style={styles.group}>
      <Action
        title={row.title + " · " + row.state}
        expanded={open}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <View style={{ paddingLeft: 16, gap: 12 }}>
          {subagentItems(row.items).map(({ type, item, key, index }) => {
            if (type === "work")
              return (
                <TextDetail
                  key={key}
                  turn={turn}
                  label={item.work.title + " · " + item.work.state}
                  preview={item.work.preview}
                  source={{
                    type: "subagent_work",
                    subagent: row.id,
                    id: item.work.id,
                  }}
                />
              );
            return (
              <View key={key}>
                <Copy kind="label">{item.role}</Copy>
                <Markdown text={item.text} />
                {turn.cut.some(
                  (s) =>
                    s.type === "subagent_message" && s.subagent === row.id && s.index === index,
                ) && (
                  <TextDetail
                    turn={turn}
                    label="Full message"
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
      )}
    </View>
  );
}

function Changes({ turn }: { turn: Turn }) {
  const { machine, live } = useMachine();
  const { openInspector } = useWorkspaceLayout();
  const { busy, error, run } = useAction();
  const [files, setFiles] = useState<ChangedFile[]>();
  if (!turn.changes) return null;
  const { files: count, incomplete, with_others } = turn.changes;
  function toggle() {
    if (files) return setFiles(undefined);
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
  return (
    <View style={styles.group}>
      <Action
        title={busy ? "Loading…" : count + (count === 1 ? " changed file" : " changed files")}
        disabled={busy || (!live && !files)}
        expanded={!!files}
        onPress={toggle}
      />
      {incomplete && <Copy kind="note">Some changes could not be counted.</Copy>}
      {with_others > 0 && <Copy kind="note">Shared changes · {with_others}</Copy>}
      {files?.map((file) => (
        <Copy key={file.path} kind="code" selectable>
          {file.kind} · {file.path}
        </Copy>
      ))}
      {files && (
        <Action
          title="Inspect changes"
          onPress={() =>
            openInspector({
              kind: "changes",
              thread: turn.thread,
              turn: turn.turn,
              title: count + (count === 1 ? " changed file" : " changed files"),
              count,
              incomplete,
              withOthers: with_others,
            })
          }
        />
      )}
      <Notice text={error} />
    </View>
  );
}

function Picture({ thread, image, number }: { thread: string; image: string; number: number }) {
  const { machine, live } = useMachine();
  const theme = useTheme();
  const { busy, error, run } = useAction();
  const [uri, setUri] = useState("");
  const [open, setOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const title = "Image " + number;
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
      setOpen(true);
    }, "Could not load this image. Try again when connected.");
  }
  if (!uri)
    return (
      <View>
        <Action title={busy ? "Opening…" : title} disabled={busy || !live} onPress={load} />
        <Notice text={error} />
      </View>
    );
  if (invalid) return <Copy kind="note">This image cannot be displayed.</Copy>;
  return (
    <>
      <ImageTrigger label={title} onPress={() => setOpen(true)}>
        <Image
          source={{ uri }}
          style={{ width: 96, height: 68 }}
          resizeMode="contain"
          onError={() => setInvalid(true)}
        />
      </ImageTrigger>
      <Modal visible={open} onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={{ backgroundColor: theme.bg.canvas, flex: 1 }}>
          <Action title="Close image" onPress={() => setOpen(false)} />
          <ScrollView maximumZoomScale={5} contentContainerStyle={{ flex: 1 }}>
            <Image
              source={{ uri }}
              accessibilityLabel={title}
              resizeMode="contain"
              style={{ flex: 1 }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

export function TurnView({ turn }: { turn: Turn }) {
  return (
    <View style={{ gap: 12 }}>
      <Surface>
        <Copy kind="label">You</Copy>
        <Copy selectable>{turn.message}</Copy>
        {turn.cut.some((s) => s.type === "message") && (
          <TextDetail turn={turn} source={{ type: "message" }} label="Full message" />
        )}
      </Surface>
      <Copy kind="label" tone="agent">
        Agent
      </Copy>
      {interleave(turn).map((part, i) =>
        typeof part === "string" ? (
          <Markdown key={partKey(part, i)} text={part} />
        ) : (
          <Fold key={partKey(part, i)} row={part} turn={turn} />
        ),
      )}
      {turn.cut.some((s) => s.type === "answer") && (
        <TextDetail turn={turn} source={{ type: "answer" }} label="Full answer" />
      )}
      {turn.images.length > 0 && (
        <View style={styles.row}>
          {turn.images.map((image, i) => (
            <Picture key={image} image={image} thread={turn.thread} number={i + 1} />
          ))}
        </View>
      )}
      <Changes turn={turn} />
      {turn.queued.map((item) => (
        <Copy key={item.id} kind="note">
          {item.state} · {item.text}
        </Copy>
      ))}
      {turn.state !== "done" && (
        <Copy kind="note">{turn.state === "running" ? "Working…" : turn.state}</Copy>
      )}
      {turn.error && <Notice text={turn.error} />}
    </View>
  );
}
