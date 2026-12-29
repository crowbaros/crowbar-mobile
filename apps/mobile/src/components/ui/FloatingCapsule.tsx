import { useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { useReduceMotion } from "./accessibility";
import { GlassGroup, GlassSurface } from "./Glass";
import { SFSymbol } from "./NativeControls";
import { Shimmer } from "./Output";
import { ElapsedText, StatusDot } from "./StatusBadge";

const HEIGHT = 44;
const GAP = spacing.md;
/** How far the capsule makes way on one side for the button on the other. */
const ASIDE = (HEIGHT + GAP) / 2;
const MOVE_MS = 240;
const MAX_FONT_SCALE = 1.6;
/** The arrow shows only while its button is clear of what the capsule says. */
const OUTSIDE = { inputRange: [0, 0.5, 1], outputRange: [0, 0, 1] };

/** Stays mounted while it leaves. What is there from the start does not animate in. */
function usePresence(present: boolean) {
  const [mounted, setMounted] = useState(present);
  const [shown] = useState(() => new Animated.Value(present ? 1 : 0));
  if (present && !mounted) setMounted(true);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- run the native fade, and unmount after it
  useEffect(() => {
    const fade = Animated.timing(shown, {
      toValue: present ? 1 : 0,
      duration: MOVE_MS,
      useNativeDriver: true,
    });
    fade.start(({ finished }) => {
      if (finished && !present) setMounted(false);
    });
    return () => fade.stop();
  }, [present, shown]);

  return { mounted, shown };
}

function useGlide(target: number, still: boolean) {
  const [x] = useState(() => new Animated.Value(target));

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- run the native movement
  useEffect(() => {
    const move = Animated.timing(x, {
      toValue: target,
      duration: still ? 0 : MOVE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    move.start();
    return () => move.stop();
  }, [target, still, x]);

  return x;
}

/**
 * Glass above the composer: what is going on, as `children`, and a button to the latest turn that
 * parts from it. It has a row of its own while there are children, so that it never covers the last
 * line. The button alone covers only text that the reader has scrolled away from, so it takes none.
 */
export function FloatingCapsule({
  children,
  onLatest,
}: {
  readonly children?: ReactNode;
  readonly onLatest?: () => void;
}) {
  const occupied = Boolean(children);
  const capsule = usePresence(occupied);
  const latest = usePresence(onLatest !== undefined);
  const [last, setLast] = useState(children);
  if (occupied && children !== last) setLast(children);
  const [width, setWidth] = useState(0);
  const still = useReduceMotion();
  const capsuleX = useGlide(occupied && onLatest ? -ASIDE : 0, still);
  // Back under the capsule, whose glass takes it in, unless it may only fade.
  const merges = occupied && !still;
  const latestX = useGlide(
    occupied ? width / 2 + (onLatest || still ? GAP / 2 : -HEIGHT / 2) : 0,
    still,
  );

  if (!capsule.mounted && !latest.mounted) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[capsuleStyles.row, !occupied && capsuleStyles.overContent]}
    >
      <GlassGroup reach={GAP} style={capsuleStyles.group}>
        {latest.mounted ? (
          <Animated.View
            pointerEvents={onLatest ? "box-none" : "none"}
            accessibilityElementsHidden={!onLatest}
            style={[capsuleStyles.latest, { transform: [{ translateX: latestX }] }]}
          >
            <GlassSurface
              interactive
              visible={onLatest !== undefined || merges}
              style={capsuleStyles.latestGlass}
            >
              <Animated.View style={{ opacity: latest.shown.interpolate(OUTSIDE) }}>
                <LatestButton onPress={onLatest} />
              </Animated.View>
            </GlassSurface>
          </Animated.View>
        ) : null}
        {capsule.mounted ? (
          <Animated.View
            pointerEvents={occupied ? "box-none" : "none"}
            accessibilityElementsHidden={!occupied}
            onLayout={({ nativeEvent: { layout } }) => setWidth(layout.width)}
            style={[
              capsuleStyles.capsule,
              latest.mounted && capsuleStyles.besideLatest,
              { transform: [{ translateX: capsuleX }] },
            ]}
          >
            <GlassSurface interactive visible={occupied} style={capsuleStyles.capsuleGlass}>
              <Animated.View style={{ opacity: capsule.shown }}>
                {occupied ? children : last}
              </Animated.View>
            </GlassSurface>
          </Animated.View>
        ) : null}
      </GlassGroup>
    </View>
  );
}

function LatestButton({ onPress }: { readonly onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Latest turn"
      accessibilityHint="Scrolls to the end and follows new text"
      onPress={onPress}
      style={({ pressed }) => [capsuleStyles.latestButton, pressed && capsuleStyles.pressed]}
    >
      <SFSymbol name="chevron.down" size={16} weight="semibold" tone="primary" />
    </Pressable>
  );
}

export function CapsuleStatus({
  label,
  live,
  since,
  waiting = 0,
  stop,
}: {
  readonly label: string;
  /** Shimmers and shows how long it has gone on. */
  readonly live: boolean;
  /** When it began, if that is known. */
  readonly since?: number;
  /** Messages that go out after this. */
  readonly waiting?: number;
  readonly stop?: {
    readonly onPress: () => void;
    readonly disabled: boolean;
    readonly loading: boolean;
  };
}) {
  const theme = useTheme();
  const ink = { color: theme.text.primary };
  const divider = <View style={[capsuleStyles.divider, { backgroundColor: theme.glass.edge }]} />;
  return (
    <View style={capsuleStyles.content}>
      <View accessible style={[capsuleStyles.status, stop && capsuleStyles.beforeStop]}>
        <StatusDot tone={live ? "working" : "muted"} size={7} />
        <Shimmer active={live} style={capsuleStyles.label}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            style={[capsuleStyles.text, ink]}
          >
            {label}
          </Text>
        </Shimmer>
        {live && since !== undefined ? (
          <ElapsedText
            since={since}
            spoken
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            style={[capsuleStyles.text, ink]}
          />
        ) : null}
        {waiting > 0 ? (
          <>
            <View style={capsuleStyles.divide}>{divider}</View>
            <Text
              accessibilityLabel={`${waiting} ${waiting === 1 ? "message" : "messages"} queued`}
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[capsuleStyles.text, capsuleStyles.count, ink]}
            >
              {waiting} queued
            </Text>
          </>
        ) : null}
      </View>
      {stop ? (
        <>
          {divider}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop turn"
            accessibilityState={{ disabled: stop.disabled, busy: stop.loading }}
            disabled={stop.disabled}
            onPress={stop.onPress}
            style={({ pressed }) => [
              capsuleStyles.stop,
              (pressed || (stop.disabled && !stop.loading)) && capsuleStyles.pressed,
            ]}
          >
            {/* The spinner takes the symbol's place, so the capsule keeps its width. */}
            <View style={capsuleStyles.stopIcon}>
              {stop.loading ? (
                <ActivityIndicator size="small" color={theme.text.primary} />
              ) : (
                <SFSymbol name="stop.fill" size={11} weight="semibold" tone="primary" />
              )}
            </View>
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[capsuleStyles.text, ink]}
            >
              Stop
            </Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

const capsuleStyles = StyleSheet.create({
  row: {
    alignItems: "center",
  },
  overContent: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "100%",
    // The gap in the dock, so that a capsule on its way out stays where it was.
    paddingBottom: spacing.sm,
  },
  group: {
    minWidth: HEIGHT,
    minHeight: HEIGHT,
    maxWidth: "100%",
  },
  capsule: {
    flexShrink: 1,
  },
  /** Room for both to move in. A touch outside the group would reach neither. */
  besideLatest: {
    marginHorizontal: ASIDE,
  },
  capsuleGlass: {
    minHeight: HEIGHT,
    justifyContent: "center",
    borderRadius: radius.pill,
    borderCurve: "continuous",
  },
  latest: {
    position: "absolute",
    top: 0,
    bottom: 0,
    // Yoga takes a percentage here from the width before the group shrank to fit.
    alignSelf: "center",
    width: HEIGHT,
    justifyContent: "center",
  },
  latestGlass: {
    width: HEIGHT,
    height: HEIGHT,
    borderRadius: radius.pill,
    borderCurve: "continuous",
  },
  latestButton: {
    width: HEIGHT,
    height: HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },
  content: {
    flexDirection: "row",
    alignItems: "center",
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: HEIGHT,
    paddingHorizontal: spacing.lg,
    flexShrink: 1,
  },
  beforeStop: {
    paddingRight: spacing.md,
  },
  label: {
    flexShrink: 1,
  },
  text: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 18,
  },
  count: {
    fontVariant: ["tabular-nums"],
  },
  divide: {
    paddingHorizontal: spacing.xs,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
  },
  stop: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 2,
    minHeight: HEIGHT,
    paddingLeft: spacing.md,
    paddingRight: spacing.lg,
  },
  stopIcon: {
    width: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.5,
  },
});
