import { useState } from "react";
import { Image, Modal, ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Turn } from "@crowbar/contracts";
import { spacing, useTheme } from "../design/tokens";
import {
  Button,
  Copy,
  IconButton,
  ImageTrigger,
  Notice,
  StatusPill,
  Surface,
  styles,
} from "../components/ui";
import { useAction, useMachine } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { Changes } from "./Changes";
import { partKey, turnParts } from "./content";
import { Fold } from "./Fold";
import type { InspectorPayload } from "./Inspector";
import { Markdown } from "./Markdown";
import { TextDetail } from "./TextDetail";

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
  const parts = turnParts(turn);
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
      <Surface>
        <Copy selectable>{turn.message}</Copy>
        {turn.cut.some((s) => s.type === "message") && (
          <TextDetail
            turn={turn}
            source={{ type: "message" }}
            label="Full message"
            onInspect={onInspect}
          />
        )}
      </Surface>
      {hasAgentContent && (
        <View style={{ gap: spacing.sm + 2, paddingBottom: spacing.xs + 1 }}>
          <Copy kind="note" tone="agent">
            Agent
          </Copy>
          {parts.map((part, i) =>
            typeof part === "string" ? (
              <Markdown key={partKey(part, i)} text={part} />
            ) : (
              <Fold
                key={partKey(part, i)}
                part={part}
                turn={turn}
                live={turn.state === "running" && i === parts.length - 1}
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
