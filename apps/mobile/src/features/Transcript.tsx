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

/**
 * The list's first row: the space above a held short thread. The list's own end alignment would let
 * growing rows use it up. Older turns load below it, so it only ever has to give their height back.
 */
const ROOM = "room";
const RoomContext = createContext(0);

function Room() {
  return <View style={{ height: useContext(RoomContext) }} />;
}

/** The room when it was made, above `first`, in a list this tall. */
interface Hold {
  readonly room: number;
  readonly first: string;
  readonly viewport: number;
}

export interface TranscriptHandle {
  /** Call the result once the message is sent. It goes to the end unless the reader has scrolled. */
  readonly followSend: () => () => void;
}

function TurnRow({
  thread,
  turn: id,
  onInspect,
  onExpandDisclosure,
  onShortenMessage,
}: {
  readonly thread: string;
  readonly turn: string;
  readonly onInspect: (payload: InspectorPayload) => void;
  readonly onExpandDisclosure: () => void;
  readonly onShortenMessage: (turn: string) => void;
}) {
  const turn = useTurn(thread, id);
  if (!turn) return null;
  return (
    <View style={{ paddingTop: TURN_GAP }}>
      <TurnView
        turn={turn}
        onInspect={onInspect}
        onExpandDisclosure={onExpandDisclosure}
        onShortenMessage={() => onShortenMessage(id)}
      />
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
  const held = useRef<Hold | null>(null);
  const width = useRef(0);
  const [room, setRoom] = useState(0);

  /** From the list, because a mounted row keeps the callbacks it was first given. */
  function measure() {
    const state = list.current?.getState();
    if (!state || state.data.length === 0) return;
    return {
      ...state,
      ids: state.data as readonly string[],
      room: state.sizes.get(ROOM) ?? 0,
      // Sums of fractional heights, so equal is never quite equal.
      fits: state.contentLength <= state.scrollLength + 1,
    };
  }

  /** Keeps the first visible turn where it is, whatever grows around it, until the next scroll. */
  function anchorTurn() {
    const visible = list.current?.anchorVisibleContent({ hold: false })?.key;
    const key = visible === ROOM ? measure()?.ids[1] : visible;
    list.current?.anchorVisibleContent({ key });
  }

  function resizeRoom(height: number) {
    const state = measure();
    if (!state || height === state.room) return;
    // Space that is already above the screen goes without a trace. The rest moves the turns.
    const visible = !state.isFollowingEnd && Math.abs(height - state.room) > state.scroll;
    if (visible) list.current?.anchorVisibleContent({ key: ROOM });
    // The list hears of it now, so both land in one commit.
    list.current?.setItemSize(ROOM, { width: 0, height });
    setRoom(height);
    if (visible) anchorTurn();
  }

  function dropRoom() {
    held.current = null;
    resizeRoom(0);
  }

  /** Gives back what older turns and a shorter list have taken from the room. */
  function fitRoom() {
    const state = measure();
    if (!state || !held.current) return;
    const { first, viewport } = held.current;
    const above = state.ids.indexOf(first);
    if (state.isFollowingEnd || above < 0) return dropRoom();
    const lost = Math.max(0, viewport - state.scrollLength);
    held.current = { first, room: held.current.room - lost, viewport: state.scrollLength };
    const older = state.ids
      .slice(1, above)
      .reduce((sum, turn) => sum + (state.sizes.get(turn) ?? 0), 0);
    const height = held.current.room - older;
    if (height > 0) resizeRoom(height);
    else dropRoom();
  }

  function showPosition() {
    const state = list.current?.getState();
    if (!state) return;
    const below = state.contentLength - Math.max(0, state.scroll) - state.scrollLength;
    setReadingBack(!state.isFollowingEnd && below > PILL_DISTANCE);
    // The list calls this in the middle of its own update.
    if (held.current) queueMicrotask(fitRoom);
  }

  function hold() {
    const state = measure();
    if (!state) return;
    list.current?.cancelScroll();
    // A list that fits has drawn and measured every row, which a long one has not.
    const spare = state.fits
      ? state.ids.reduce(
          (left, row) => left - (state.sizes.get(row) ?? 0),
          state.scrollLength - chrome.current - 2 * PADDING,
        )
      : 0;
    const height = state.room + Math.max(0, spare);
    held.current = height
      ? { room: height, first: state.ids[1], viewport: state.scrollLength }
      : null;
    resizeRoom(height);
    anchorTurn();
  }

  /** For text that goes away above the button that hides it: what follows it stays put. */
  function holdBelow(turn: string) {
    const before = measure();
    hold();
    // With the turn's top on screen, everything that is left stays in view anyway.
    if (!before || before.scroll <= before.positionAtIndex(before.ids.indexOf(turn))) return;
    const stop = before.listen("totalSize", () => {
      stop();
      queueMicrotask(() => {
        const lost = before.contentLength - (measure()?.contentLength ?? before.contentLength);
        if (lost > 0)
          void list.current?.scrollToOffset({ offset: before.scroll - lost, animated: false });
      });
    });
  }

  function goToEnd() {
    dropRoom();
    void list.current?.scrollToEnd({ animated: true });
  }

  function loadEarlier() {
    // A thread that fits rests on the composer, so its end is what stays put.
    if (measure()?.fits) goToEnd();
    else hold();
    history.load();
  }

  /** Rewrapped turns can leave a short thread scrolled past its top, which the list never notices. */
  function seatShortThread() {
    const state = measure();
    if (state?.isFollowingEnd && state.fits)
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
          data={turnIds.length > 0 ? [ROOM, ...turnIds] : []}
          keyExtractor={(item) => item}
          getItemType={(item) => (item === ROOM ? ROOM : "turn")}
          renderItem={({ item }) =>
            item === ROOM ? (
              <Room />
            ) : (
              <TurnRow
                thread={id}
                turn={item}
                onInspect={onInspect}
                onExpandDisclosure={hold}
                onShortenMessage={holdBelow}
              />
            )
          }
          // A list doesn't lay itself out again for a row it has not drawn.
          alwaysRender={{ top: 1 }}
          estimatedItemSize={240}
          drawDistance={500}
          recycleItems={false}
          alignItemsAtEnd
          initialScrollAtEnd
          maintainScrollAtEnd
          // Anything above zero pulls a short drag up straight back to the end.
          maintainScrollAtEndThreshold={0}
          maintainVisibleContentPosition={{
            data: true,
            size: true,
            // Below a room, older turns appear on screen above the turn being read.
            anchor: room > 0 ? "end" : "start",
            shouldRestorePosition: (item) => item !== ROOM,
          }}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: PADDING }}
          onMetricsChange={({ headerSize, footerSize }) => {
            chrome.current = headerSize + footerSize;
            showPosition();
          }}
          onLayout={({ nativeEvent: { layout } }) => {
            // Every turn wraps anew at another width, so there is no place left to hold.
            if (layout.width !== width.current) dropRoom();
            width.current = layout.width;
            showPosition();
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
                  onPress={loadEarlier}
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
