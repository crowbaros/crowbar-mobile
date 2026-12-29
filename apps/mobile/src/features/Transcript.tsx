import {
  createContext,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { View } from "react-native";
import * as Haptics from "expo-haptics";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import type { Thread } from "@crowbar/contracts";
import { Button, Copy, Notice, PromptCard, useKeyboardDrag } from "../components/ui";
import {
  useAccess,
  useHost,
  useMachineValue,
  useSession,
  useTurn,
  useTurnIds,
} from "../layout/session";
import { historyPager, type HistoryPage } from "./content";
import type { InspectorPayload } from "./Inspector";
import { promptAccess } from "./promptAccess";
import { PromptView } from "./Prompts";
import { followStream } from "./streamHaptics";
import { TurnView } from "./Turn";

const PILL_DISTANCE = 64;
const PADDING = 12;
const TURN_GAP = 24;

/** Space above a held short thread. The list's own end alignment would let growing rows use it up. */
interface Room {
  readonly turn: string;
  readonly height: number;
}

const RoomContext = createContext<Room | null>(null);

export interface TranscriptHandle {
  /** Call the result once the message is sent. It goes to the end unless the reader has scrolled. */
  readonly followSend: () => () => void;
}

function TurnRow({
  thread,
  turn: id,
  onInspect,
  onExpandDisclosure,
}: {
  readonly thread: string;
  readonly turn: string;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpandDisclosure: () => void;
}) {
  const turn = useTurn(thread, id);
  const held = useContext(RoomContext);
  if (!turn) return null;
  const room = held?.turn === id ? held.height : 0;
  return (
    <View style={{ paddingTop: TURN_GAP + room }}>
      <TurnView turn={turn} onInspect={onInspect} onExpandDisclosure={onExpandDisclosure} />
    </View>
  );
}

function useHistory(thread: string) {
  const { machine, live } = useHost();
  const snapshotVersion = useMachineValue((state) => state.snapshotVersion);
  const [page, setPage] = useState<HistoryPage>({ status: "ready" });
  const pagerRef = useRef<ReturnType<typeof historyPager> | null>(null);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- bind thread history pager lifecycle to machine/thread identity
  useLayoutEffect(() => {
    const pager = historyPager((before) => machine.history(thread, before), setPage);
    pagerRef.current = pager;
    return () => {
      pager.cancel();
      if (pagerRef.current === pager) pagerRef.current = null;
    };
  }, [machine, thread]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- trigger history page fetch when connection becomes live or snapshot refreshes
  useLayoutEffect(() => {
    const pager = pagerRef.current;
    if (live && pager) void pager.resume(snapshotVersion);
    return () => pager?.cancel();
  }, [live, snapshotVersion, machine, thread]);

  return {
    loading: live && page.status === "loading",
    failed: live && page.status === "failed",
    more: live && page.before !== undefined,
    load: () => void pagerRef.current?.load(page.before),
  };
}

export function Transcript({
  ref,
  thread,
  watching,
  onTouch,
  onInspect,
}: {
  readonly ref: Ref<TranscriptHandle>;
  readonly thread: Pick<Thread, "id" | "desktop_waiting" | "pending">;
  /** The screen is focused and the app is in the foreground. */
  readonly watching: boolean;
  readonly onTouch: () => void;
  readonly onInspect: (payload: InspectorPayload) => void;
}) {
  const { id, desktop_waiting: waits, pending: prompts } = thread;
  const { machine, live, transport } = useAccess();
  const { streamHaptics } = useSession();
  const scopes = useMachineValue((state) => state.registration.scopes);
  const epoch = useMachineValue((state) => state.cursor?.epoch);
  const turnIds = useTurnIds(id);
  const history = useHistory(id);
  const list = useRef<LegendListRef>(null);
  const scrolls = useRef(0);
  const keyboard = useKeyboardDrag();
  const chrome = useRef(0);
  const [readingBack, setReadingBack] = useState(false);
  const heldRoom = useRef<Room | null>(null);
  const [room, setRoom] = useState<Room | null>(null);

  /** Moves the room into the first row. The list hears of it now, so both land in one commit. */
  function changeRoom(next: Room | null) {
    const previous = heldRoom.current;
    const turn = (next ?? previous)?.turn;
    const height = turn && list.current?.getState().sizes.get(turn);
    if (!turn || !height) return;
    const change = (next?.height ?? 0) - (previous?.height ?? 0);
    heldRoom.current = next;
    setRoom(next);
    list.current?.setItemSize(turn, { width: 0, height: height + change });
  }

  function showPosition() {
    const state = list.current?.getState();
    if (!state) return;
    const below = state.contentLength - state.scroll - state.scrollLength;
    setReadingBack(!state.isFollowingEnd && below > PILL_DISTANCE);
    // The list calls this in the middle of its own update.
    if (state.isFollowingEnd && heldRoom.current) queueMicrotask(() => changeRoom(null));
  }

  /** Keeps the first visible turn where it is, whatever grows around it, until the next scroll. */
  function hold() {
    const state = list.current?.getState();
    if (!state) return;
    // From the list, because a mounted row keeps the callback it was first given.
    const ids = state.data as readonly string[];
    const turns = ids.reduce((sum, turn) => sum + (state.sizes.get(turn) ?? 0), 0);
    const height = state.scrollLength - turns - chrome.current - 2 * PADDING;
    list.current?.cancelScroll();
    if (height > 0 && !heldRoom.current) changeRoom({ turn: ids[0], height });
    list.current?.anchorVisibleContent();
  }

  function goToEnd() {
    changeRoom(null);
    void list.current?.scrollToEnd({ animated: true });
  }

  /** Rewrapped turns can leave a short thread scrolled past its top, which the list never notices. */
  function seatShortThread() {
    const state = list.current?.getState();
    if (state?.isFollowingEnd && state.contentLength <= state.scrollLength)
      list.current?.getNativeScrollRef()?.scrollTo({ y: 0, animated: false });
  }

  useImperativeHandle(ref, () => ({
    followSend() {
      const before = scrolls.current;
      return () => {
        // Already following, the list brings the new turn in by itself.
        const following = list.current?.getState().isFollowingEnd;
        if (scrolls.current === before && !following) goToEnd();
      };
    },
  }));

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- follow the list's own scroll position, which also changes as text streams in
  useLayoutEffect(() => {
    const state = list.current?.getState();
    const stops = [
      state?.listen("isFollowingEnd", showPosition),
      state?.listen("totalSize", showPosition),
    ];
    return () => stops.forEach((stop) => stop?.());
  }, []);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tick the Taptic Engine as watched text arrives
  useEffect(() => {
    if (!streamHaptics || !watching) return;
    return followStream(machine, id, () => {
      if (list.current?.getState().isFollowingEnd) void Haptics.selectionAsync().catch(() => {});
    });
  }, [streamHaptics, watching, machine, id]);

  return (
    <View style={{ flex: 1 }} onTouchStart={onTouch} onTouchMove={keyboard.onTouchMove}>
      <RoomContext.Provider value={room}>
        <LegendList
          ref={list}
          style={{ flex: 1 }}
          data={turnIds}
          keyExtractor={(turn) => turn}
          renderItem={({ item }) => (
            <TurnRow thread={id} turn={item} onInspect={onInspect} onExpandDisclosure={hold} />
          )}
          estimatedItemSize={240}
          drawDistance={500}
          recycleItems={false}
          alignItemsAtEnd
          initialScrollAtEnd
          maintainScrollAtEnd
          // Anything above zero pulls a short drag up straight back to the end.
          maintainScrollAtEndThreshold={0}
          maintainVisibleContentPosition={{ data: true, size: true, anchor: "start" }}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: PADDING }}
          onMetricsChange={({ headerSize, footerSize }) => {
            chrome.current = headerSize + footerSize;
          }}
          onScroll={showPosition}
          onContentSizeChange={() => requestAnimationFrame(seatShortThread)}
          onScrollBeginDrag={() => {
            scrolls.current += 1;
            keyboard.onScrollBeginDrag();
          }}
          onScrollEndDrag={keyboard.onScrollEndDrag}
          onScrollToTop={() => {
            scrolls.current += 1;
          }}
          ListHeaderComponent={
            <View style={{ gap: 8, alignItems: "center" }}>
              <Notice text={history.failed ? "Could not load this conversation." : ""} />
              {(history.more || history.loading || history.failed) && (
                <Button
                  title={
                    history.loading ? "Loading…" : history.failed ? "Try again" : "Earlier turns"
                  }
                  variant="ghost"
                  size="compact"
                  loading={history.loading}
                  onPress={() => {
                    const state = list.current?.getState();
                    // A thread that fits rests on the composer, so its end is what stays put.
                    if (state && state.contentLength <= state.scrollLength) goToEnd();
                    else hold();
                    history.load();
                  }}
                />
              )}
            </View>
          }
          ListEmptyComponent={
            !history.loading && !history.failed ? (
              <Copy kind="note">{live ? "No turns yet." : "No saved turns."}</Copy>
            ) : undefined
          }
          ListFooterComponent={
            waits.length > 0 || prompts.length > 0 ? (
              <View style={{ gap: 16, paddingTop: 28 }}>
                {waits.map((wait) => (
                  <PromptCard
                    key={wait}
                    kind="desktop-wait"
                    eyebrow="Waiting on desktop"
                    title={wait === "root_ask" ? "Administrator approval" : "Window share"}
                    subtitle="Approve or cancel this request on your CrowbarOS machine."
                  />
                ))}
                {prompts.map((prompt) => (
                  <PromptView
                    key={JSON.stringify([epoch, prompt.id])}
                    prompt={prompt}
                    thread={id}
                    access={promptAccess(prompt.type, scopes, transport, live && watching)}
                  />
                ))}
              </View>
            ) : undefined
          }
        />
      </RoomContext.Provider>
      {readingBack && (
        <View
          pointerEvents="box-none"
          style={{ position: "absolute", bottom: 8, left: 0, right: 0, alignItems: "center" }}
        >
          <Button
            title="Latest turn"
            icon="arrow.down"
            variant="secondary"
            size="compact"
            onPress={goToEnd}
          />
        </View>
      )}
    </View>
  );
}
