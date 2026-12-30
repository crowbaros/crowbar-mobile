import { useEffect, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import type { MenuKey } from "./ComposerInput";
import { MENU_INSET } from "./dockArrangement";
import { GlassSurface } from "./Glass";

interface ComposerMenuItem {
  readonly id: string;
  readonly title: string;
  /** What it takes, in the host's words. */
  readonly hint?: string;
  readonly detail?: string;
}

export interface ComposerMenuState {
  /** What the rows are for. The list starts at its top again when it changes. */
  readonly word: string;
  readonly items: readonly ComposerMenuItem[];
  readonly note?: string;
  readonly busy: boolean;
  /** Only where a hardware keyboard could take it. */
  readonly highlighted?: string;
  /** The row the arrow keys went to, which the list keeps in view. */
  readonly chosen?: string;
  /** The keys that belong to the menu now, instead of to the text. */
  readonly keys: readonly MenuKey[];
}

/** Knows where the rows are, and scrolls no further than it has to. */
function createRowKeeper() {
  let scroller: ComponentRef<typeof ScrollView> | null = null;
  let offset = 0;
  let viewport = 0;
  let dragged = false;
  /** Not left to `onScroll`, which skips a scroll that comes right after another. */
  function scrollTo(y: number) {
    offset = y;
    scroller?.scrollTo({ y, animated: false });
  }
  const rows = new Map<string, { y: number; height: number }>();
  return {
    attach(view: ComponentRef<typeof ScrollView> | null) {
      scroller = view;
    },
    placed(id: string, y: number, height: number) {
      rows.set(id, { y, height });
    },
    scrolled(to: number) {
      offset = to;
    },
    resized(height: number) {
      viewport = height;
    },
    drag(on: boolean) {
      dragged = on;
    },
    isDragged: () => dragged,
    toTop: () => scrollTo(0),
    reveal(id: string) {
      const row = rows.get(id);
      if (!row || (row.y >= offset && row.y + row.height <= offset + viewport)) return;
      const above = row.y < offset;
      scrollTo(
        Math.max(0, above ? row.y - MENU_INSET : row.y + row.height + MENU_INSET - viewport),
      );
    },
  };
}

/**
 * What can complete the word at the caret, on glass above the composer. It takes no room in the
 * dock. What it lies over goes meanwhile (`useDockCovered`), because glass doesn't go on glass.
 */
export function ComposerMenu({
  menu,
  height,
  gap,
  tight,
  onPick,
}: {
  readonly menu: ComposerMenuState;
  readonly height: number;
  /** To what is below it. */
  readonly gap: number;
  /** One line for each row. */
  readonly tight: boolean;
  readonly onPick: (id: string) => void;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [{ attach, placed, scrolled, resized, drag, isDragged, toTop, reveal }] =
    useState(createRowKeeper);
  // The rows stay as they were under a finger, or a list that grows would swap the one it is on.
  const [held, setHeld] = useState<ComposerMenuState | null>(null);
  const { items, note, busy, highlighted } = held?.word === menu.word ? held : menu;
  const { word, chosen } = menu;
  const color = theme.text.primary;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- a new word starts the native list at its top
  useEffect(() => toTop(), [toTop, word]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- scroll the native list to the row the arrow keys went to
  useEffect(() => {
    if (chosen !== undefined) reveal(chosen);
  }, [reveal, chosen]);

  const line = note ? (
    <View
      accessible
      style={[
        menuStyles.note,
        items.length > 0 && {
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: theme.glass.edge,
        },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : null}
      <Text style={[menuStyles.detail, menuStyles.noteText, { color }]}>{note}</Text>
    </View>
  ) : null;

  return (
    <View
      pointerEvents="box-none"
      accessibilityLabel="Commands"
      style={[menuStyles.place, { paddingBottom: gap }]}
    >
      <GlassSurface style={{ ...menuStyles.glass, maxHeight: height }}>
        <View
          style={menuStyles.clip}
          onTouchStart={() => setHeld(menu)}
          onTouchEnd={() => setHeld(null)}
          // A drag that scrolls ends the touch for React Native, but the finger is still down.
          onTouchCancel={() => {
            if (!isDragged()) setHeld(null);
          }}
        >
          {items.length > 0 ? (
            <ScrollView
              ref={attach}
              style={menuStyles.list}
              contentContainerStyle={!tight && menuStyles.rows}
              bounces={false}
              scrollsToTop={false}
              keyboardShouldPersistTaps="always"
              scrollEventThrottle={16}
              onScrollBeginDrag={() => {
                drag(true);
                setHeld((before) => before ?? menu);
              }}
              onScrollEndDrag={() => {
                drag(false);
                setHeld(null);
              }}
              onScroll={({ nativeEvent }) => scrolled(nativeEvent.contentOffset.y)}
              onLayout={({ nativeEvent }) => resized(nativeEvent.layout.height)}
            >
              {items.map(({ id, title, hint, detail }) => (
                <Pressable
                  key={id}
                  accessibilityRole="button"
                  accessibilityLabel={[title, hint, detail].filter(Boolean).join(", ")}
                  accessibilityHint="Adds it to your message"
                  accessibilityState={{ selected: id === highlighted }}
                  onLayout={({ nativeEvent: { layout } }) => placed(id, layout.y, layout.height)}
                  onPress={() => onPick(id)}
                  style={({ pressed }) => [
                    menuStyles.row,
                    tight && menuStyles.tightRow,
                    (pressed || id === highlighted) && { backgroundColor: theme.glass.edge },
                  ]}
                >
                  <Text numberOfLines={tight ? 1 : 3} style={[menuStyles.title, { color }]}>
                    {title}
                    {hint ? <Text style={menuStyles.hint}>{"  " + hint}</Text> : null}
                    {detail && tight ? (
                      <Text style={menuStyles.detail}>{"  " + detail}</Text>
                    ) : null}
                  </Text>
                  {detail && !tight ? (
                    <Text
                      numberOfLines={fontScale >= 1.4 ? 2 : 1}
                      style={[menuStyles.detail, { color }]}
                    >
                      {detail}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
              {/* It scrolls with them, or in tight room it would leave them none. */}
              {line}
            </ScrollView>
          ) : (
            line
          )}
        </View>
      </GlassSurface>
    </View>
  );
}

const menuStyles = StyleSheet.create({
  place: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "100%",
  },
  glass: {
    borderRadius: radius.xl,
    borderCurve: "continuous",
  },
  clip: {
    flexShrink: 1,
    borderRadius: radius.xl,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  list: {
    flexGrow: 0,
    flexShrink: 1,
  },
  rows: {
    padding: MENU_INSET,
  },
  row: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: spacing.lg - MENU_INSET,
    paddingVertical: 6,
    borderRadius: radius.xl - MENU_INSET,
    borderCurve: "continuous",
  },
  tightRow: {
    paddingHorizontal: spacing.lg,
    borderRadius: radius.xl,
  },
  title: {
    ...typography.label,
    fontSize: 16,
    lineHeight: 22,
  },
  hint: {
    ...typography.mono,
    fontSize: 14,
  },
  detail: {
    ...typography.body,
    fontSize: 13,
    lineHeight: 18,
  },
  note: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  noteText: {
    flexShrink: 1,
  },
});
