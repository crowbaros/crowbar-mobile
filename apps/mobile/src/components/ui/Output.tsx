import { useRef, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import { requireNativeView } from "expo";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { IconButton } from "./Button";
import { hasNativeUI } from "./NativeControls";

type TextPanePosition = {
  readonly offset: number;
  readonly atEnd: boolean;
  readonly nearEnd: boolean;
};

type NativeTextPaneProps = ViewProps & {
  ref?: Ref<{ scrollToEnd: () => Promise<void> }>;
  text: string;
  textColor: string;
  monospaced: boolean;
  fontSize: number;
  startAtEnd: boolean;
  initialOffset: number;
  bottomInset: number;
  onPosition: (event: NativeSyntheticEvent<TextPanePosition>) => void;
};

const NativeShimmer = hasNativeUI
  ? requireNativeView<ViewProps & { active: boolean }>("CrowbarNativeUI", "Shimmer")
  : null;
const NativeEdgeFade = hasNativeUI
  ? requireNativeView<ViewProps>("CrowbarNativeUI", "EdgeFade")
  : null;
const NativeTextPane = hasNativeUI
  ? requireNativeView<NativeTextPaneProps>("CrowbarNativeUI", "TextPane")
  : null;

const MAX_HEIGHT = 256;

/** Marks its content as live. The sweep runs natively and rests off screen or with Reduce Motion. */
export function Shimmer({ active, style, children }: ViewProps & { readonly active: boolean }) {
  if (!NativeShimmer) return <View style={style}>{children}</View>;
  return (
    <NativeShimmer active={active} pointerEvents="none" style={style}>
      {children}
    </NativeShimmer>
  );
}

/**
 * Detail inside a transcript row. It grows to a cap, then scrolls by itself, and hands the drag to
 * the transcript at either end because it never bounces.
 */
export function OutputWell({
  plain = false,
  followEnd = false,
  onNearEnd,
  children,
}: {
  /** Leaves out the filled background, for prose. */
  readonly plain?: boolean;
  /** Starts at the end and stays there as text arrives, until the reader scrolls away. */
  readonly followEnd?: boolean;
  readonly onNearEnd?: () => void;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const following = useRef(followEnd);

  function onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    const remaining = contentSize.height - layoutMeasurement.height - contentOffset.y;
    following.current = followEnd && remaining < spacing.xl;
    if (remaining < MAX_HEIGHT) onNearEnd?.();
  }

  const content = (
    <ScrollView
      ref={scroll}
      style={outputStyles.scroll}
      contentContainerStyle={plain ? outputStyles.plain : outputStyles.filled}
      bounces={false}
      nestedScrollEnabled
      scrollsToTop={false}
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={100}
      onScroll={onScroll}
      onContentSizeChange={() => {
        if (following.current) scroll.current?.scrollToEnd({ animated: false });
      }}
    >
      {children}
    </ScrollView>
  );
  return (
    <View
      style={[outputStyles.well, { backgroundColor: plain ? "transparent" : theme.bg.surface }]}
    >
      {NativeEdgeFade ? (
        <NativeEdgeFade style={outputStyles.scroll}>{content}</NativeEdgeFade>
      ) : (
        content
      )}
    </View>
  );
}

export function OutputText({ children }: { readonly children: string }) {
  const theme = useTheme();
  return (
    <Text selectable style={[outputStyles.mono, { color: theme.text.primary }]}>
      {children}
    </Text>
  );
}

/** Heads a pane with what produced its text. A pasted script scrolls inside it. */
export function OutputHeading({ children }: { readonly children: string }) {
  const theme = useTheme();
  return (
    <View style={[outputStyles.heading, { borderBottomColor: theme.border.subtle }]}>
      <OutputWell plain>
        <Text selectable style={[outputStyles.headingText, { color: theme.text.primary }]}>
          {children}
        </Text>
      </OutputWell>
    </View>
  );
}

/**
 * A whole screen of selectable text of any length. The bar below it says where the text stands and
 * jumps to its end. It shows once there is something to say or to scroll to.
 */
export function TextPane({
  text,
  mono = true,
  startAtEnd = false,
  initialOffset = 0,
  status,
  onOffset,
  onNearEnd,
}: {
  readonly text: string;
  readonly mono?: boolean;
  readonly startAtEnd?: boolean;
  readonly initialOffset?: number;
  readonly status?: string;
  readonly onOffset?: (offset: number) => void;
  readonly onNearEnd?: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const pane = useRef<{ scrollToEnd: () => Promise<void> }>(null);
  const [atEnd, setAtEnd] = useState(true);
  const [scrolls, setScrolls] = useState(startAtEnd || initialOffset > 0);
  const bar = scrolls || status !== undefined;

  if (!NativeTextPane) {
    return (
      <ScrollView style={outputStyles.pane} contentContainerStyle={outputStyles.filled}>
        <OutputText>{text}</OutputText>
      </ScrollView>
    );
  }
  return (
    <View style={outputStyles.pane}>
      <NativeTextPane
        ref={pane}
        text={text}
        textColor={theme.text.primary}
        monospaced={mono}
        fontSize={mono ? 13 : 16}
        startAtEnd={startAtEnd}
        initialOffset={initialOffset}
        bottomInset={bar ? 0 : insets.bottom}
        onPosition={({ nativeEvent }) => {
          setAtEnd(nativeEvent.atEnd);
          if (!nativeEvent.atEnd) setScrolls(true);
          onOffset?.(nativeEvent.offset);
          if (nativeEvent.nearEnd) onNearEnd?.();
        }}
        style={outputStyles.pane}
      />
      {bar ? (
        <View
          style={[
            outputStyles.bar,
            { borderTopColor: theme.border.subtle, paddingBottom: insets.bottom },
          ]}
        >
          <Text style={[outputStyles.status, { color: theme.text.muted }]}>
            {status ?? "End of output"}
          </Text>
          <IconButton
            icon="arrow.down.to.line"
            accessibilityLabel="Jump to bottom"
            disabled={atEnd}
            onPress={() => void pane.current?.scrollToEnd()}
          />
        </View>
      ) : null}
    </View>
  );
}

const outputStyles = StyleSheet.create({
  well: {
    borderRadius: radius.md,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  scroll: {
    maxHeight: MAX_HEIGHT,
    flexGrow: 0,
  },
  filled: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  plain: {
    gap: spacing.sm,
  },
  mono: {
    ...typography.mono,
    fontSize: 13,
    lineHeight: 19,
  },
  heading: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headingText: {
    ...typography.body,
    fontSize: 15,
    lineHeight: 20,
  },
  pane: { flex: 1 },
  bar: {
    minHeight: 44,
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  status: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 20,
    flex: 1,
  },
});
