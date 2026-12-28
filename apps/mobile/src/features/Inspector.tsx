import { useEffect, useState } from "react";
import { View } from "react-native";
import type { ChangedFile } from "@crowbar/contracts";
import {
  Button,
  CodeBlock,
  Copy,
  ListRow,
  ListSection,
  Notice,
  Page,
  styles,
} from "../components/ui";
import { useAction, useMachine } from "../layout/session";
import type { InspectorPayload } from "../layout/workspace";
import { readOutput } from "./content";

function TextInspector({
  payload,
}: {
  readonly payload: Extract<InspectorPayload, { kind: "text" }>;
}) {
  const { machine, live } = useMachine();
  const { busy, error, run } = useAction();
  const [output, setOutput] = useState<{ text: string; next_offset: number | null }>({
    text: "",
    next_offset: 0,
  });

  function load() {
    void run(async () => {
      const next = await readOutput(output, async (nextOffset) => {
        const reply = await machine.request({
          type: "read_text",
          thread: payload.thread,
          turn: payload.turn,
          source: payload.source,
          offset: nextOffset,
        });
        if (reply.type !== "text") throw new Error();
        return reply;
      });
      setOutput(next);
    }, "Could not read this output. Try again when connected.");
  }

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch initial output page from host when inspector payload opens
  useEffect(() => {
    if (!live) return;
    let active = true;
    void machine
      .request({
        type: "read_text",
        thread: payload.thread,
        turn: payload.turn,
        source: payload.source,
        offset: 0,
      })
      .then((reply) => {
        if (active && reply.type === "text") {
          setOutput({ text: reply.text, next_offset: reply.next_offset });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [machine, live, payload]);

  const body =
    output.text ||
    payload.preview ||
    (busy ? "Loading…" : live ? "No output." : "Connect to load this output.");

  return (
    <Page>
      <View style={styles.group}>
        <CodeBlock inset>{body}</CodeBlock>
        {live ? (
          <Button
            title={
              output.next_offset === null
                ? "Refresh output"
                : output.next_offset > 0
                  ? "Load more"
                  : "Read output"
            }
            variant="secondary"
            loading={busy}
            onPress={load}
          />
        ) : null}
        <Notice text={error} />
      </View>
    </Page>
  );
}

function ChangesInspector({
  payload,
}: {
  readonly payload: Extract<InspectorPayload, { kind: "changes" }>;
}) {
  const { machine, live } = useMachine();
  const { busy, error, run } = useAction();
  const [files, setFiles] = useState<ChangedFile[] | null>(null);

  function refresh() {
    void run(async () => {
      const reply = await machine.request({
        type: "turn_changes",
        thread: payload.thread,
        turn: payload.turn,
      });
      if (reply.type !== "turn_changes") throw new Error();
      setFiles(reply.files);
    }, "Could not read the changed files. Try again when connected.");
  }

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch changed files list from host when inspector opens
  useEffect(() => {
    if (!live) return;
    let active = true;
    void machine
      .request({
        type: "turn_changes",
        thread: payload.thread,
        turn: payload.turn,
      })
      .then((reply) => {
        if (active && reply.type === "turn_changes") {
          setFiles(reply.files);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [machine, live, payload]);

  return (
    <Page>
      <View style={styles.group}>
        {payload.incomplete ? (
          <Notice tone="warn" text="Some changes could not be counted." />
        ) : null}
        {payload.withOthers > 0 ? (
          <Copy kind="note">Shared changes · {payload.withOthers}</Copy>
        ) : null}
        {files && files.length > 0 ? (
          <ListSection title={`${files.length} changed ${files.length === 1 ? "file" : "files"}`}>
            {files.map((file) => (
              <ListRow key={file.path} title={file.path} detail={file.kind} />
            ))}
          </ListSection>
        ) : (
          <Copy kind="note">
            {busy
              ? "Loading changed files…"
              : live
                ? "No file list returned."
                : "Connect to view changed files."}
          </Copy>
        )}
        {live ? (
          <Button title="Refresh files" variant="secondary" loading={busy} onPress={refresh} />
        ) : null}
        <Notice text={error} />
      </View>
    </Page>
  );
}

export function InspectorView({ payload }: { readonly payload: InspectorPayload }) {
  const key =
    payload.kind === "text"
      ? `text:${payload.thread}:${payload.turn}:${JSON.stringify(payload.source)}`
      : `changes:${payload.thread}:${payload.turn}`;
  if (payload.kind === "text") {
    return <TextInspector key={key} payload={payload} />;
  }
  return <ChangesInspector key={key} payload={payload} />;
}
