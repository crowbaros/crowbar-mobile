import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { View } from "react-native";
import * as Haptics from "expo-haptics";
import { LegendList, useSyncLayout, type LegendListRef } from "@legendapp/list/react-native";
import type { Thread } from "@crowbar/contracts";
import { Button, Copy, Notice, PromptCard, UnderDock } from "../components/ui";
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
import { desktopWaits } from "./stateLabels";
import { followStream } from "./streamHaptics";
import { TurnView } from "./Turn";

/** Closer to the end than this, there is nothing worth going back to. */
const AWAY_DISTANCE = 64;
const PADDING = 12;
const TURN_GAP = 24;

/**
 * The list's first row: "Earlier turns", below the space that keeps a held short thread in place. The
 * list's own end alignment would let growing rows use that space up. A list header would move the
 * turns when its height changes, because the list makes up for that only once it is off screen.
 */
const TOP = "top";
const TopContext = createContext<ReactNode>(null);

function TopRow() {
  return useContext(TopContext);
}

/** Where the reader had a turn when something was about to grow. */
interface Hold {
  readonly turn: string;
  /** How far below the top of the screen. */
  readonly top: number;
  /** The least height that it and what follows it have had. */
  readonly rest: number;
}

export interface TranscriptHandle {
  /** Call the result once the message is sent. It goes to the end unless the reader has scrolled. */
  readonly followSend: () => () => void;
  /** Scrolls to the end and follows what comes in from there. */
  readonly goToEnd: () => void;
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
  readonly onExpandDisclosure: (turn: string) => void;
  readonly onShortenMessage: (turn: string) => void;
}) {
  const turn = useTurn(thread, id);
  const measure = useSyncLayout();
  const state = turn?.state;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- have the list measure a turn that starts or ends right away, so that it lands together with the change to the dock
  useLayoutEffect(measure, [measure, state]);

  if (!turn) return null;
  return (
    <View style={{ paddingTop: TURN_GAP }}>
      <TurnView
        turn={turn}
        onInspect={onInspect}
        onExpandDisclosure={() => onExpandDisclosure(id)}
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
  onReadingBack,
}: {
  readonly ref: Ref<TranscriptHandle>;
  readonly thread: Pick<Thread, "id" | "desktop_waiting" | "pending">;
  /** The screen is focused and the app is in the foreground. */
  readonly watching: boolean;
  readonly onTouch: () => void;
  readonly onInspect: (payload: InspectorPayload) => void;
  /** Whether the reader has gone away from the end. Reported with every scroll. */
  readonly onReadingBack: (away: boolean) => void;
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
  const header = useRef(0);
  const footer = useRef(0);
  /** What the dock and the keyboard cover at the bottom of the list, exactly as the list was told. */
  const covered = useRef(0);
  const [followsEnd, setFollowsEnd] = useState(true);
  const held = useRef<Hold | null>(null);
  const width = useRef(0);
  const drawn = useRef(turnIds);
  const [room, setRoom] = useState(0);

  /** From the list, because a mounted row keeps the callbacks it was first given. */
  function measure() {
    const state = list.current?.getState();
    if (!state || state.data.length === 0) return;
    const ids = state.data as readonly string[];
    const last = ids.length - 1;
    // The last row of a list that doesn't fit may not have been measured yet.
    const end = state.positionAtIndex(last) + (state.sizes.get(ids[last]!) ?? Infinity);
    const visible = state.scrollLength - covered.current;
    const spare = visible - 2 * PADDING - footer.current - end;
    // Sums of fractional heights, so equal is never quite equal.
    return { ...state, ids, visible, spare, fits: spare >= -1, top: state.sizes.get(TOP) ?? 0 };
  }

  /** Keeps the held turn where it is, whatever grows around it, until the next scroll. */
  function anchorTurn() {
    if (held.current) list.current?.anchorVisibleContent({ key: held.current.turn });
    // Without a key the list would hold the top row, and older turns would push the reader away.
    else list.current?.cancelScroll();
  }

  /** Without moving the turns, as far as the scroll offset can make up for it. */
  function resizeRoom(height: number) {
    setRoom(height);
    const state = measure();
    if (!state) return;
    const size = Math.max(header.current, height);
    const change = size - state.top;
    if (Math.abs(change) < 1) return;
    const end = Math.max(0, change - state.spare);
    const scrolled = state.isFollowingEnd
      ? change
      : change < 0
        ? Math.max(change, Math.min(0, -state.scroll))
        : Math.min(change, Math.max(0, end - state.scroll));
    // The list hears of it now, so that everything lands in one commit. It reads its offset from the
    // last scroll event when it takes an anchor, so what scrolls comes last.
    if (scrolled !== change) {
      list.current?.anchorVisibleContent({ key: TOP });
      list.current?.setItemSize(TOP, { width: 0, height: size - scrolled });
      anchorTurn();
    }
    if (scrolled) list.current?.setItemSize(TOP, { width: 0, height: size });
  }

  function dropRoom() {
    held.current = null;
    resizeRoom(0);
  }

  /** Older turns and a shorter list take their height from the room. */
  function fitRoom() {
    if (!held.current) return;
    const { turn, ...hold } = held.current;
    const state = measure();
    const index = state?.ids.indexOf(turn) ?? -1;
    if (!state || state.isFollowingEnd || index < 0) return dropRoom();
    // A thread too short to stay where it was rests on the composer. Only that makes the room grow.
    const lowest = state.positionAtIndex(index) + state.spare;
    const rest = Math.min(hold.rest, state.visible - lowest);
    const top = Math.min(Math.max(hold.top, lowest), state.visible - rest);
    held.current = { turn, top, rest };
    const older = state.ids
      .slice(1, index)
      .reduce((sum, row) => sum + (state.sizes.get(row) ?? 0), 0);
    const height = Math.min(top, Math.max(lowest, state.top + older)) - older;
    resizeRoom(Math.max(0, Math.round(height)));
  }

  function showPosition() {
    // The list calls this in the middle of its own update.
    queueMicrotask(() => {
      fitRoom();
      const state = list.current?.getState();
      if (!state) return;
      // The list counts what is covered as part of its content.
      const below = state.contentLength - Math.max(0, state.scroll) - state.scrollLength;
      onReadingBack(!state.isFollowingEnd && below > AWAY_DISTANCE);
      setFollowsEnd(state.isFollowingEnd);
    });
  }

  /** UIKit has already moved the turns, so this only brings the list's own arithmetic along. */
  function cover(height: number) {
    covered.current = height;
    list.current?.reportContentInset({ top: 0, bottom: height });
    showPosition();
  }

  /** Call before the `opened` turn grows. */
  function hold(opened?: string) {
    list.current?.cancelScroll();
    const state = measure();
    if (!state) return;
    const { ids, sizes, scroll } = state;
    const visible = ids.findIndex(
      (turn, i) =>
        i > 0 && state.positionAtIndex(i) + (sizes.get(turn) ?? -Infinity) > scroll - PADDING,
    );
    if (visible < 0) return;
    const now = held.current ? ids.indexOf(held.current.turn) : -1;
    // Turns that have come in above the held one may still be growing.
    const keep = now >= visible && (!opened || now <= ids.indexOf(opened));
    const index = keep ? now : visible;
    const top = state.positionAtIndex(index) + Math.max(0, state.spare) - scroll;
    held.current = { turn: ids[index]!, top, rest: state.visible - top };
    anchorTurn();
    fitRoom();
    // UIKit has to know in the same commit that something grows.
    setFollowsEnd(false);
  }

  /** For text that goes away above the button that hides it: what follows it stays put. */
  function holdBelow(turn: string) {
    const before = measure();
    hold(turn);
    // With the turn's top on screen, everything that is left stays in view anyway.
    if (!before || before.scroll <= before.positionAtIndex(before.ids.indexOf(turn))) return;
    const height = before.sizes.get(turn) ?? 0;
    const lost = () => height - (measure()?.sizes.get(turn) ?? height);
    const stop = before.listen("totalSize", () => {
      // Another turn can grow first, as text streams in.
      if (lost() <= 0) return;
      stop();
      queueMicrotask(() => {
        const offset = (measure()?.scroll ?? before.scroll) - lost();
        void list.current?.scrollToOffset({ offset, animated: false });
      });
    });
    setTimeout(stop, 500);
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

  /** After the content changed size, `lostTurns` if that was because turns are gone after a reconnect. */
  function settle(lostTurns: boolean) {
    const state = measure();
    if (!state) return;
    if (lostTurns) {
      // The list waits for UIKit to report a scroll that may never come, and holds nothing until then.
      if (state.isFollowingEnd) void list.current?.scrollToEnd({ animated: false });
      else
        void list.current?.scrollToOffset({ offset: Math.max(0, state.scroll), animated: false });
    } else if (state.isFollowingEnd && state.fits) {
      // Rewrapped turns can leave a short thread past its top, which the list never notices.
      list.current?.getNativeScrollRef()?.scrollTo({ y: 0, animated: false });
    }
  }

  useImperativeHandle(ref, () => ({
    goToEnd,
    followSend() {
      const before = scrolls.current;
      return () => {
        // Already following, the list brings the new turn in by itself.
        const following = list.current?.getState().isFollowingEnd;
        if (scrolls.current === before && !following) goToEnd();
      };
    },
  }));

  const positionChanged = useEffectEvent(showPosition);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- follow the list's own scroll position, which also changes as text streams in
  useLayoutEffect(() => {
    const state = list.current?.getState();
    const stops = [
      state?.listen("isFollowingEnd", positionChanged),
      state?.listen("totalSize", positionChanged),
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

  const earlier = (
    <View
      style={{ gap: 8, alignItems: "center" }}
      onLayout={({ nativeEvent: { layout } }) => {
        header.current = layout.height;
      }}
    >
      <Notice text={history.failed ? "Could not load this conversation." : ""} />
      {(history.more || history.loading || history.failed) && (
        <Button
          title={history.loading ? "Loading…" : history.failed ? "Try again" : "Earlier turns"}
          variant="ghost"
          size="compact"
          loading={history.loading}
          onPress={loadEarlier}
        />
      )}
    </View>
  );

  return (
    <UnderDock
      rest={turnIds.length > 0 ? "end" : "start"}
      followsEnd={followsEnd}
      onCovered={cover}
      onTouchStart={onTouch}
    >
      <TopContext.Provider
        value={<View style={{ minHeight: room, justifyContent: "flex-end" }}>{earlier}</View>}
      >
        <LegendList
          ref={list}
          style={{ flex: 1 }}
          data={turnIds.length > 0 ? [TOP, ...turnIds] : []}
          keyExtractor={(item) => item}
          getItemType={(item) => (item === TOP ? TOP : "turn")}
          renderItem={({ item }) =>
            item === TOP ? (
              <TopRow />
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
            shouldRestorePosition: (item) => item !== TOP,
          }}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingVertical: PADDING }}
          onMetricsChange={({ footerSize }) => {
            footer.current = footerSize;
            showPosition();
          }}
          onLayout={({ nativeEvent: { layout } }) => {
            // Every turn wraps anew at another width, so there is no place left to hold. The first
            // layout has none yet, and the list is about to scroll to the end.
            if (width.current && layout.width !== width.current) dropRoom();
            width.current = layout.width;
            showPosition();
          }}
          onScroll={showPosition}
          onContentSizeChange={() => {
            const lostTurns = drawn.current.some((turn) => !turnIds.includes(turn));
            drawn.current = turnIds;
            requestAnimationFrame(() => settle(lostTurns));
          }}
          onScrollBeginDrag={() => {
            scrolls.current += 1;
          }}
          onScrollToTop={() => {
            scrolls.current += 1;
          }}
          ListEmptyComponent={
            <>
              {earlier}
              {!history.loading && !history.failed && (
                <Copy kind="note">{live ? "No turns yet." : "No saved turns."}</Copy>
              )}
            </>
          }
          ListFooterComponent={
            waits.length > 0 || prompts.length > 0 ? (
              <View style={{ gap: 16, paddingTop: 28 }}>
                {waits.map((wait) => (
                  <PromptCard
                    key={wait}
                    kind="desktop-wait"
                    eyebrow="Waiting on desktop"
                    title={desktopWaits[wait]}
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
      </TopContext.Provider>
    </UnderDock>
  );
}
