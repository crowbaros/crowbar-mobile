import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type Ref,
} from "react";
import { View } from "react-native";
import * as Haptics from "expo-haptics";
import { LegendList, useSyncLayout, type LegendListRef } from "@legendapp/list/react-native";
import { Button, Copy, Notice, UnderDock } from "../components/ui";
import { useHost, useMachineValue, useSession, useTurn, useTurnIds } from "../layout/session";
import type { MatchTarget } from "../router/match";
import { historyPager, type HistoryPage } from "./content";
import { GapRow } from "./GapRow";
import type { InspectorPayload } from "./Inspector";
import { MatchContext } from "./MatchNote";
import { followStream } from "./streamHaptics";
import { TurnView } from "./Turn";
import { transcriptRows, type Gap } from "./turnGaps";
import { useLanding } from "./useLanding";

/** Closer to the end than this, there is nothing worth going back to. */
const AWAY_DISTANCE = 64;
const PADDING = 12;
const TURN_GAP = 24;
/**
 * Less than any screen leaves a thread. A phone that is turned back has a few points for it until the
 * sidebar is gone. Turns wrapped to that lose the reader's place, and below 10 the list takes its
 * width from its rows for good.
 */
const MIN_WIDTH = 280;

/**
 * The list's first row: "Earlier turns", below the space that keeps a held short thread in place. The
 * list's own end alignment would let growing rows use that space up. A list header would move the
 * turns when its height changes, because the list makes up for that only once it is off screen.
 */
const TOP = "top";
const isTurn = (row: string) => row !== TOP && !row.startsWith("gap:");
const TopContext = createContext<ReactNode>(null);

function TopRow() {
  return useContext(TopContext);
}

/** From here, because a mounted row keeps what it was first given. */
const GapsContext = createContext<{
  readonly gaps: ReadonlyMap<string, Gap>;
  readonly live: boolean;
  readonly page: HistoryPage;
  readonly onLoad: (before: string) => void;
} | null>(null);

function TurnsMissing({ row }: { readonly row: string }) {
  const { gaps, ...rest } = useContext(GapsContext)!;
  const gap = gaps.get(row);
  if (!gap) return null;
  return (
    <View style={{ paddingTop: TURN_GAP }}>
      <GapRow gap={gap} {...rest} />
    </View>
  );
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
  const match = useContext(MatchContext);
  const state = turn?.state;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- have the list measure a turn that starts or ends right away, so that it lands together with the change to the dock
  useLayoutEffect(measure, [measure, state]);

  if (!turn) return null;
  return (
    <View ref={match?.turn === id ? match.row : undefined} style={{ paddingTop: TURN_GAP }}>
      <TurnView
        turn={turn}
        onInspect={onInspect}
        onExpandDisclosure={() => onExpandDisclosure(id)}
        onShortenMessage={() => onShortenMessage(id)}
      />
    </View>
  );
}

/** `reader` gives the turns that the newest page may not take from under the reader. */
function useHistory(
  thread: string,
  setPage: (page: HistoryPage) => void,
  reader: () => readonly string[],
) {
  const { machine, live } = useHost();
  const readerNow = useEffectEvent(reader);
  const snapshotVersion = useMachineValue((state) => state.snapshotVersion);
  const pagerRef = useRef<ReturnType<typeof historyPager> | null>(null);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- bind thread history pager lifecycle to machine/thread identity
  useLayoutEffect(() => {
    const pager = historyPager((before) => machine.history(thread, before), setPage);
    pagerRef.current = pager;
    return () => {
      pager.cancel();
      if (pagerRef.current === pager) pagerRef.current = null;
    };
  }, [machine, thread, setPage]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- trigger history page fetch when connection becomes live or snapshot refreshes
  useLayoutEffect(() => {
    const pager = pagerRef.current;
    if (live && pager) void pager.resume(snapshotVersion, readerNow());
    return () => pager?.cancel();
  }, [live, snapshotVersion, machine, thread]);

  return (before?: string) => void pagerRef.current?.load(before, reader());
}

type TranscriptProps = {
  readonly ref: Ref<TranscriptHandle>;
  readonly thread: string;
  /** The screen is focused and the app is in the foreground. */
  readonly watching: boolean;
  readonly onTouch: () => void;
  readonly onInspect: (payload: InspectorPayload) => void;
  /** Whether the reader has gone away from the end. Reported with every scroll. */
  readonly onReadingBack: (away: boolean) => void;
};

const landingProblems = {
  gone: { text: "That message is no longer available.", action: undefined },
  away: { text: "Connect to open this message.", action: undefined },
  left: { text: "This message can be opened now.", action: "Open" },
  failed: { text: "Could not open this message.", action: "Try again" },
};

function LandingNotice({
  problem,
  onRetry,
}: {
  readonly problem: keyof typeof landingProblems;
  readonly onRetry: () => void;
}) {
  const { text, action } = landingProblems[problem];
  return (
    <Notice
      text={text}
      tone={problem === "failed" ? "error" : "info"}
      action={
        action && <Button title={action} variant="secondary" size="compact" onPress={onRetry} />
      }
    />
  );
}

/** A thread from its end, or from the turn of a match once that is here. */
export function Transcript({
  match,
  ...props
}: TranscriptProps & { readonly match?: MatchTarget }) {
  const { thread } = props;
  const turnIds = useTurnIds(thread);
  const { live } = useHost();
  const [page, setPage] = useState<HistoryPage>({ status: "loading", reads: [] });
  const starting = live && page.status === "loading" && page.before === undefined;
  const { at, next, reading, problem, retry, giveUp } = useLanding(
    thread,
    match,
    turnIds,
    starting,
  );
  /** The turns on screen, or the one the list starts at. None for a reader who follows the end. */
  const place = useRef<readonly string[]>([]);
  const load = useHistory(thread, setPage, () => (next ? [next] : place.current));

  if (reading)
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <Copy kind="note">Opening message…</Copy>
      </View>
    );
  return (
    <>
      {problem && <LandingNotice problem={problem} onRetry={retry} />}
      <Turns
        // Only a list that starts at a turn goes there without showing another place first.
        key={at?.key ?? "end"}
        {...props}
        match={at}
        turnIds={turnIds}
        page={page}
        load={load}
        onPlace={(turns) => {
          place.current = turns;
        }}
        onScrolled={giveUp}
      />
    </>
  );
}

function Turns({
  ref,
  thread: id,
  watching,
  onTouch,
  onInspect,
  onReadingBack,
  match,
  turnIds,
  page,
  load,
  onPlace,
  onScrolled,
}: TranscriptProps & {
  /** Where to start. */
  readonly match?: MatchTarget;
  readonly turnIds: readonly string[];
  readonly page: HistoryPage;
  readonly load: ReturnType<typeof useHistory>;
  readonly onPlace: (turns: readonly string[]) => void;
  readonly onScrolled: () => void;
}) {
  const { machine, live } = useHost();
  const { streamHaptics } = useSession();
  const { rows, gaps, older } = transcriptRows(turnIds, page.reads);
  const loading = live && page.status === "loading";
  const failed = live && page.status === "failed";
  const data = [TOP, ...rows];
  const [start] = useState(() => {
    const index = match ? data.indexOf(match.turn) : -1;
    return index < 0 ? undefined : index;
  });
  const revoked = useMachineValue(({ transport }) => transport === "revoked");
  const [passage, setPassage] = useState(match?.passage);
  if (revoked && passage) setPassage(undefined);
  const matchRow = useRef<ComponentRef<typeof View>>(null);
  const note = useRef<ComponentRef<typeof View>>(null);
  const list = useRef<LegendListRef>(null);
  const scrolls = useRef(0);
  /** The turn to start at can't come up to the top yet. No longer of interest once the reader acts. */
  const cutShort = useRef(false);
  /** How much followed from the top of that turn on when the list went there. */
  const landedLength = useRef(0);
  const header = useRef(0);
  /** What the dock and the keyboard cover at the bottom of the list, exactly as the list was told. */
  const covered = useRef(0);
  const [followsEnd, setFollowsEnd] = useState(start === undefined);
  const held = useRef<Hold | null>(null);
  const size = useRef({ width: 0, height: 0 });
  /** The list changed size while they read back. The end can then come to them, but they stay there. */
  const turned = useRef(false);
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
    const spare = visible - 2 * PADDING - end;
    // Sums of fractional heights, so equal is never quite equal.
    const top = state.sizes.get(TOP) ?? 0;
    return { ...state, ids, visible, end, spare, fits: spare >= -1, top };
  }

  function turnsOnScreen() {
    const state = list.current?.getState();
    // -1 until the list has worked out what is on screen.
    if (!state || state.start < 0) return [];
    return (state.data as readonly string[]).slice(state.start, state.end + 1).filter(isTurn);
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
      if (turned.current && list.current?.getState().isFollowingEnd) {
        list.current.cancelScroll();
        // Without this the list would follow its end again in half a second.
        list.current.anchorVisibleContent({ key: held.current?.turn ?? turnsOnScreen()[0] });
      }
      fitRoom();
      const state = list.current?.getState();
      if (!state) return;
      // The list counts what is covered as part of its content.
      const below = state.contentLength - Math.max(0, state.scroll) - state.scrollLength;
      onReadingBack(!state.isFollowingEnd && below > AWAY_DISTANCE);
      const turns = turnsOnScreen();
      if (state.isFollowingEnd) onPlace([]);
      else if (turns.length) onPlace(turns);
      setFollowsEnd(state.isFollowingEnd);
    });
  }

  /** UIKit has already moved the turns, so this only brings the list's own arithmetic along. */
  function cover(height: number) {
    covered.current = height;
    list.current?.reportContentInset({ top: 0, bottom: height });
    if (cutShort.current) goToStart();
    showPosition();
  }

  /** Call before the `opened` turn grows. */
  function hold(opened?: string) {
    cutShort.current = false;
    list.current?.cancelScroll();
    const state = measure();
    if (!state) return;
    const { ids, sizes, scroll } = state;
    const visible = ids.findIndex(
      (turn, i) =>
        isTurn(turn) &&
        state.positionAtIndex(i) + (sizes.get(turn) ?? -Infinity) > scroll - PADDING,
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
    cutShort.current = false;
    turned.current = false;
    dropRoom();
    void list.current?.scrollToEnd({ animated: true });
  }

  function loadEarlier() {
    // A thread that fits rests on the composer, so its end is what stays put.
    if (measure()?.fits) goToEnd();
    else hold();
    load(atTop ? page.before : older);
  }

  /**
   * A list whose dock covers little so far ends too early for a turn near its end. It rests on its end
   * instead and follows that, so it has to be sent to the turn again as the dock grows.
   */
  function goToStart() {
    const state = measure();
    const index = match ? (state?.ids.indexOf(match.turn) ?? -1) : -1;
    if (!state || index < 0) return;
    const length = state.end - state.positionAtIndex(index);
    if (cutShort.current) {
      // An answer that has grown since is being followed.
      if (length > landedLength.current + 1) {
        cutShort.current = false;
        return;
      }
      list.current?.cancelScroll();
      void list.current?.scrollToIndex({ index, viewPosition: 0, animated: false });
    }
    landedLength.current = length;
    // Within a point of its end the list counts as resting there.
    cutShort.current = state.positionAtIndex(index) + PADDING + state.spare >= -1;
    goToMatch();
  }

  /** From the start of its turn, only to a part that would be out of sight there. */
  function goToMatch() {
    const row = matchRow.current;
    if (!row || !match) return;
    const before = scrolls.current;
    // Within the turn, because UIKit may not have scrolled to it yet.
    note.current?.measureLayout(row, (_x, top, _width, height) => {
      const state = measure();
      const index = state?.ids.indexOf(match.turn) ?? -1;
      if (!state || index < 0 || top + height < state.visible / 2) return;
      if (scrolls.current !== before) return;
      const offset = state.positionAtIndex(index) + top - TURN_GAP;
      if (offset + state.spare >= -1) cutShort.current = true;
      void list.current?.scrollToOffset({ offset, animated: false });
    });
  }

  /** After the content changed size, `lostTurns` if turns above the reader are gone after a reconnect. */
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
        cutShort.current = false;
        // Already following, the list brings the new turn in by itself.
        const following = list.current?.getState().isFollowingEnd;
        if (scrolls.current === before && !following) goToEnd();
      };
    },
  }));

  const positionChanged = useEffectEvent(showPosition);
  const mounted = useEffectEvent(() => onPlace(match ? [match.turn] : []));
  /** While a match is being read there is no list to take to its end. */
  const unmounted = useEffectEvent(() => onReadingBack(false));

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- follow the list's own scroll position, which also changes as text streams in
  useLayoutEffect(() => {
    mounted();
    const state = list.current?.getState();
    const stops = [
      state?.listen("isFollowingEnd", positionChanged),
      state?.listen("totalSize", positionChanged),
    ];
    return () => {
      stops.forEach((stop) => stop?.());
      unmounted();
    };
  }, []);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tick the Taptic Engine as watched text arrives
  useEffect(() => {
    if (!streamHaptics || !watching) return;
    return followStream(machine, id, () => {
      if (list.current?.getState().isFollowingEnd) void Haptics.selectionAsync().catch(() => {});
    });
  }, [streamHaptics, watching, machine, id]);

  function loadMissing(before: string) {
    hold();
    load(before);
  }

  /** What was asked for last is what comes before the first turn, or the newest page. */
  const atTop = (loading || failed) && (page.before === undefined || page.before === older);
  const earlier = (
    <View
      style={{ gap: 8, alignItems: "center" }}
      onLayout={({ nativeEvent: { layout } }) => {
        header.current = layout.height;
      }}
    >
      <Notice text={failed && atTop ? "Could not load this conversation." : ""} />
      {live && (older !== undefined || atTop) && (
        <Button
          title={atTop ? (loading ? "Loading…" : "Try again") : "Earlier turns"}
          variant="ghost"
          size="compact"
          loading={loading && atTop}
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
        <GapsContext.Provider value={{ gaps, live, page, onLoad: loadMissing }}>
          <MatchContext.Provider
            value={match ? { thread: id, turn: match.turn, passage, row: matchRow, note } : null}
          >
            <LegendList
              ref={list}
              style={{ flex: 1, minWidth: MIN_WIDTH }}
              data={turnIds.length > 0 ? data : []}
              keyExtractor={(item) => item}
              getItemType={(item) => (item === TOP ? TOP : isTurn(item) ? "turn" : "gap")}
              renderItem={({ item }) =>
                item === TOP ? (
                  <TopRow />
                ) : !isTurn(item) ? (
                  <TurnsMissing row={item} />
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
              initialScrollAtEnd={start === undefined}
              initialScrollIndex={
                start === undefined ? undefined : { index: start, viewPosition: 0 }
              }
              onLoad={goToStart}
              maintainScrollAtEnd
              // Anything above zero pulls a short drag up straight back to the end.
              maintainScrollAtEndThreshold={0}
              maintainVisibleContentPosition={{
                data: true,
                size: true,
                // Below a room, older turns appear on screen above the turn being read.
                anchor: room > 0 ? "end" : "start",
                shouldRestorePosition: isTurn,
              }}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingVertical: PADDING }}
              onMetricsChange={showPosition}
              onLayout={({ nativeEvent: { layout } }) => {
                // Every turn wraps anew at another width, so there is no turn left to hold, and UIKit
                // keeps the line at the top there. The first layout has none yet, and the list is about
                // to scroll to the end.
                const { width, height } = size.current;
                if (width && layout.width !== width) dropRoom();
                if (width && !followsEnd && (layout.width !== width || layout.height > height))
                  turned.current = true;
                size.current = layout;
                showPosition();
              }}
              onScroll={showPosition}
              onContentSizeChange={() => {
                // Turns that went below the reader move nothing.
                const reader = drawn.current.indexOf(turnsOnScreen()[0] ?? "");
                const lostTurns = drawn.current
                  .slice(0, reader < 0 ? undefined : reader)
                  .some((turn) => !turnIds.includes(turn));
                drawn.current = turnIds;
                requestAnimationFrame(() => settle(lostTurns));
              }}
              onUserScroll={() => {
                cutShort.current = false;
                turned.current = false;
                scrolls.current += 1;
                onScrolled();
              }}
              ListEmptyComponent={
                <>
                  {earlier}
                  {!loading && !failed && (
                    <Copy kind="note">{live ? "No turns yet." : "No saved turns."}</Copy>
                  )}
                </>
              }
            />
          </MatchContext.Provider>
        </GapsContext.Provider>
      </TopContext.Provider>
    </UnderDock>
  );
}
