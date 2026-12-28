import { useMemo, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  SectionList,
  View,
} from "react-native";
import { useHeaderHeight } from "@react-navigation/elements";
import { useIsFocused } from "@react-navigation/native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Turn } from "@crowbar/contracts";
import { Action, Copy, Field, Notice, styles } from "../design/theme";
import { Status, useAction, useMachine } from "../layout/session";
import type { Screen } from "../router/routes";
import {
  activity,
  grouped,
  historyPager,
  type HistoryPage,
  seenForOpenThread,
} from "./content";
import { TurnView } from "./Turn";
import { PromptView } from "./Prompts";
import { promptAccess } from "./promptAccess";

export function Threads({ navigation }: Screen<"Threads">) {
  const { snapshot, drafts, live, operate, transport } = useMachine();
  const [archived, setArchived] = useState(false);
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Action
          title="Settings"
          onPress={() => navigation.navigate("Settings")}
        />
      ),
    });
  }, [navigation]);
  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={{ flex: 1 }}>
      <View style={[styles.page, { gap: 12, flex: 1 }]}>
        <Status />
        <View style={styles.row}>
          <Action
            title="Current"
            selected={!archived}
            onPress={() => setArchived(false)}
          />
          <Action
            title="Archived"
            selected={archived}
            onPress={() => setArchived(true)}
          />
        </View>
        <SectionList
          sections={grouped(snapshot, archived)}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => (
            <Copy
              kind="label"
              accessibilityRole="header"
              style={{ marginTop: 16, marginBottom: 4 }}
            >
              {section.title}
            </Copy>
          )}
          renderItem={({ item }) => {
            const detail = [
              activity(item),
              drafts.has("thread:" + item.id) && "Draft",
              item.model,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <Action
                title={item.title || "Untitled thread"}
                onPress={() => navigation.navigate("Thread", { id: item.id })}
              >
                {detail && <Copy kind="note">{detail}</Copy>}
              </Action>
            );
          }}
          ListEmptyComponent={
            <Copy kind="note">
              {!live
                ? "No saved threads here."
                : archived
                  ? "No archived threads."
                  : operate
                    ? "Start a thread to ask the Agent."
                    : "Threads started on your machine will appear here."}
            </Copy>
          }
        />
        {operate && transport !== "revoked" && (
          <Action
            title={drafts.has("new") ? "Continue new thread" : "New thread"}
            primary
            onPress={() => navigation.navigate("New")}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

export function Thread({ navigation, route }: Screen<"Thread">) {
  const { id } = route.params;
  const {
    machine,
    snapshot,
    snapshotVersion,
    cursor,
    live,
    operate,
    drafts,
    draftFailed,
    registration,
    transport,
  } = useMachine();
  const thread = snapshot.threads.find((t) => t.id === id);
  const turns = snapshot.turns.filter((t) => t.thread === id);
  const running = turns
    .slice()
    .reverse()
    .find((t) => t.state === "running");
  const key = "thread:" + id;
  const text = drafts.get(key) ?? "";
  const { run, busy, error } = useAction();
  const list = useRef<FlatList<Turn>>(null);
  const [readingBack, setReadingBack] = useState(false);
  const follow = useRef(true);
  const focused = useIsFocused();
  const header = useHeaderHeight();
  const [foreground, setForeground] = useState(
    AppState.currentState === "active",
  );
  const [page, setPage] = useState<HistoryPage>({ status: "ready" });
  const loading = live && page.status === "loading";
  const loadError =
    live && page.status === "failed" ? "Could not load this conversation." : "";
  const [seenError, setSeenError] = useState("");
  const [shouldMarkSeen] = useState(seenForOpenThread);
  useLayoutEffect(() => {
    navigation.setOptions({
      title: thread?.title || "Thread",
      headerRight: operate
        ? () => (
            <Action
              title="Options"
              onPress={() => navigation.navigate("Options", { id })}
            />
          )
        : undefined,
    });
  }, [navigation, id, thread?.title, operate]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) =>
      setForeground(state === "active"),
    );
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (thread?.unread === false) setSeenError("");
    if (
      shouldMarkSeen(thread?.unread, live && focused && foreground && operate)
    ) {
      void machine.request({ type: "seen", thread: id }).catch(() => {
        if (
          machine
            .getState()
            .snapshot.threads.some((t) => t.id === id && t.unread)
        ) {
          setSeenError(
            "Could not mark as read. Reopen this thread to try again.",
          );
        }
      });
    }
  }, [
    machine,
    id,
    live,
    focused,
    foreground,
    operate,
    thread?.unread,
    shouldMarkSeen,
  ]);

  const pager = useMemo(
    () => historyPager((before) => machine.history(id, before), setPage),
    [machine, id],
  );
  useLayoutEffect(() => {
    if (live) void pager.resume(snapshotVersion);
    return pager.cancel;
  }, [live, pager, snapshotVersion]);
  function send() {
    void run(async () => {
      const reply = await machine.request({
        type: "send",
        target: { type: "thread", thread: id },
        text,
      });
      if (
        (reply.type !== "sent" && reply.type !== "queued") ||
        reply.thread !== id
      )
        throw new Error();
      if (machine.getState().drafts.get(key) === text) machine.draft(key, "");
      follow.current = true;
    });
  }

  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={{ flex: 1 }}>
      <KeyboardAvoidingView
        keyboardVerticalOffset={header}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[styles.page, { paddingVertical: 8, flex: 1, gap: 8 }]}
      >
        <Status />
        <Notice text={seenError} />
        <FlatList
          data={turns}
          ref={list}
          keyExtractor={(turn) => turn.turn}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: 12, gap: 24 }}
          onContentSizeChange={() => {
            if (follow.current) list.current?.scrollToEnd({ animated: false });
          }}
          onScroll={(event) => {
            const { contentOffset, contentSize, layoutMeasurement } =
              event.nativeEvent;
            follow.current =
              contentOffset.y + layoutMeasurement.height >=
              contentSize.height - 64;
            setReadingBack(!follow.current);
          }}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          ListHeaderComponent={
            <View>
              <Notice text={loadError} />
              {live && (page.before || loading || loadError !== "") && (
                <Action
                  disabled={loading}
                  title={
                    loading
                      ? "Loading…"
                      : loadError
                        ? "Try again"
                        : "Earlier turns"
                  }
                  onPress={() => void pager.load(page.before)}
                />
              )}
            </View>
          }
          renderItem={({ item }) => <TurnView turn={item} />}
          ListEmptyComponent={
            !loading && !loadError ? (
              <Copy kind="note">
                {live ? "No turns yet." : "No saved turns."}
              </Copy>
            ) : undefined
          }
          ListFooterComponent={
            <View style={{ gap: 16 }}>
              {thread?.desktop_waiting.map((wait) => (
                <Copy key={wait} kind="label">
                  Waiting on desktop ·{" "}
                  {wait === "root_ask"
                    ? "Administrator approval"
                    : "Window share"}
                </Copy>
              ))}
              {thread?.pending.map((prompt) => (
                <PromptView
                  key={JSON.stringify([cursor?.epoch, prompt.id])}
                  prompt={prompt}
                  thread={id}
                  access={promptAccess(
                    prompt.type,
                    registration.scopes,
                    transport,
                    live && focused && foreground,
                  )}
                />
              ))}
            </View>
          }
        />
        {readingBack && (
          <Action
            title="Latest turn"
            onPress={() => {
              follow.current = true;
              list.current?.scrollToEnd({ animated: false });
            }}
          />
        )}
        <Notice text={error} />
        {thread && operate && !thread.archived && transport !== "revoked" && (
          <View style={styles.group}>
            <Field
              label={
                live
                  ? thread.working
                    ? "Steer this turn"
                    : "Reply"
                  : draftFailed
                    ? "Unsaved draft"
                    : "Draft saved on this device"
              }
              value={text}
              multiline
              onChangeText={(value) => machine.draft(key, value)}
              style={{ maxHeight: 112 }}
            />
            <View style={[styles.row, { justifyContent: "flex-end" }]}>
              {thread.model && (
                <Copy kind="note" numberOfLines={1} style={{ flex: 1 }}>
                  {thread.model}
                </Copy>
              )}
              {running && (
                <Action
                  title="Stop"
                  disabled={!live || busy}
                  onPress={() =>
                    void run(async () => {
                      await machine.request({
                        type: "stop",
                        thread: id,
                        turn: running.turn,
                      });
                    })
                  }
                />
              )}
              <Action
                title={busy ? "Working…" : thread.working ? "Steer" : "Send"}
                primary
                disabled={!text.trim() || !live || busy}
                onPress={send}
              />
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
