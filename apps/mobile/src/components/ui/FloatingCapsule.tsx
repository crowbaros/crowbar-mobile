import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { useReduceMotion } from "./accessibility";
import { useDockCovered } from "./ComposerDock";
import { GLASS_MS, GlassGroup, GlassSurface } from "./Glass";
import { SFSymbol } from "./NativeControls";
import { Shimmer } from "./Output";
import { ElapsedText, StatusDot } from "./StatusBadge";

const HEIGHT = 44;
const GAP = spacing.md;
/** How far the capsule makes way on one side for the button on the other. */
const ASIDE = (HEIGHT + GAP) / 2;
const MAX_FONT_SCALE = 1.6;
/** The arrow shows only while its button is clear of what the capsule says. */
const OUTSIDE = { inputRange: [0, 0.5, 1], outputRange: [0, 0, 1] };

interface CapsuleStatus {
  readonly label: string;
  /** Shimmers and shows how long it has gone on. */
  readonly live: boolean;
  /** When it began, if that is known. */
  readonly since?: number;
  readonly activity?: CapsuleActivity;
  readonly stop?: {
    /** What it stops. A press that began on one never stops the next. */
    readonly id: string;
    readonly onPress: () => void;
    readonly disabled: boolean;
    readonly loading: boolean;
    readonly accessibilityLabel?: string;
  };
}

interface CapsuleActivity {
  /** Messages that go out after this. */
  readonly waiting: number;
  /** Commands that run beside the turn. */
  readonly running: number;
  /** What starts a turn later. */
  readonly waits: number;
  /** Shows them. Without it the counts are only text. */
  readonly onPress?: () => void;
}

/**
 * Glass above the composer: what is going on, and a button to the latest turn that parts from it.
 * The status has a row of its own, so that it never covers the last line. The button alone takes
 * none, as it covers only text that the reader has scrolled away from, unless `ownRow` says that
 * something else is above it.
 */
export function FloatingCapsule({
  status,
  onLatest,
  ownRow = false,
}: {
  readonly status?: CapsuleStatus;
  readonly onLatest?: () => void;
  readonly ownRow?: boolean;
}) {
  const still = useReduceMotion();
  const covered = useDockCovered();
  // `capsule` and `button` are what is on screen. Each outlasts what it is for until it has faded.
  const [capsule, setCapsule] = useState(status);
  const [width, setWidth] = useState(0);
  const [button, setButton] = useState(false);
  if (status && status !== capsule) setCapsule(status);
  // The button comes out from under the capsule, so it waits until that has been laid out.
  if (onLatest && !button && (!capsule || width > 0)) setButton(true);

  if (!capsule && !button) return null;

  const both = capsule !== undefined && button;
  const emerges = both && status !== undefined && !still;
  const merged = emerges && !onLatest;
  const under = width / 2 - HEIGHT / 2;
  const beside = width / 2 + GAP / 2;

  return (
    <View
      pointerEvents="box-none"
      {...covered}
      style={[capsuleStyles.row, !status && !ownRow && capsuleStyles.overContent, covered.style]}
    >
      <GlassGroup reach={GAP} style={capsuleStyles.group}>
        {button ? (
          <Piece
            present={onLatest !== undefined}
            interactive
            emerges={emerges}
            from={emerges ? under : undefined}
            x={!capsule || width === 0 ? 0 : merged ? under : beside}
            onGone={() => setButton(false)}
            style={capsuleStyles.latest}
            glassStyle={capsuleStyles.latestGlass}
          >
            <LatestButton onPress={onLatest} />
          </Piece>
        ) : null}
        {capsule ? (
          <Piece
            present={status !== undefined}
            interactive={capsule.stop !== undefined || capsule.activity?.onPress !== undefined}
            x={both && !merged ? -ASIDE : 0}
            onGone={() => {
              setCapsule(undefined);
              setWidth(0);
            }}
            onWidth={setWidth}
            style={[capsuleStyles.capsule, button && capsuleStyles.besideLatest]}
            glassStyle={capsuleStyles.capsuleGlass}
          >
            <Status {...(status ?? capsule)} leaving={!status} />
          </Piece>
        ) : null}
      </GlassGroup>
    </View>
  );
}

/** Fades in where it starts, glides to `x`, and says when it has faded out. */
function Piece({
  children,
  present,
  interactive,
  emerges = false,
  x,
  from = x,
  onGone,
  onWidth,
  style,
  glassStyle,
}: {
  readonly children: ReactNode;
  readonly present: boolean;
  readonly interactive: boolean;
  /** Its glass comes out of another piece and goes back into it. */
  readonly emerges?: boolean;
  /** From the middle. */
  readonly x: number;
  readonly from?: number;
  readonly onGone: () => void;
  readonly onWidth?: (width: number) => void;
  readonly style: StyleProp<ViewStyle>;
  readonly glassStyle: ViewStyle;
}) {
  const duration = useReduceMotion() ? 0 : GLASS_MS;
  const [fade] = useState(() => new Animated.Value(0));
  const [shift] = useState(() => new Animated.Value(from));
  const faded = useEffectEvent(() => {
    // It can be back by the time that the end of the last fade is heard.
    if (!present) onGone();
  });

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- run the native fade and hear when it ends
  useEffect(() => {
    const run = Animated.timing(fade, {
      toValue: present ? 1 : 0,
      duration,
      useNativeDriver: true,
    });
    let current = true;
    run.start(({ finished }) => {
      if (finished && current) faded();
    });
    return () => {
      current = false;
      run.stop();
    };
  }, [present, duration, fade]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- run the native movement
  useEffect(() => {
    const run = Animated.timing(shift, {
      toValue: x,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    run.start();
    return () => run.stop();
  }, [x, duration, shift]);

  return (
    <Animated.View
      pointerEvents={present ? "box-none" : "none"}
      accessibilityElementsHidden={!present}
      onLayout={onWidth && (({ nativeEvent }) => onWidth(nativeEvent.layout.width))}
      style={[style, { transform: [{ translateX: shift }] }]}
    >
      <GlassSurface
        interactive={interactive}
        visible={present || emerges}
        fade={emerges ? fade.interpolate(OUTSIDE) : fade}
        style={glassStyle}
      >
        {children}
      </GlassSurface>
    </Animated.View>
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

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

function Counts({ waiting, running, waits, onPress }: CapsuleActivity) {
  const theme = useTheme();
  const text = [capsuleStyles.text, capsuleStyles.count, { color: theme.text.primary }];
  const label = [
    waiting > 0 && `${counted(waiting, "message")} queued`,
    running > 0 && counted(running, "background command"),
    waits > 0 && counted(waits, "wait"),
  ]
    .filter(Boolean)
    .join(", ");
  const count = (icon: string, value: number) =>
    value > 0 ? (
      <View style={capsuleStyles.counted}>
        <SFSymbol name={icon} size={13} weight="semibold" tone="primary" />
        <Text maxFontSizeMultiplier={MAX_FONT_SCALE} style={text}>
          {value}
        </Text>
      </View>
    ) : null;
  return (
    <Pressable
      accessible
      accessibilityRole={onPress ? "button" : "text"}
      accessibilityLabel={label}
      accessibilityHint={onPress && "Opens what waits and what runs in the background"}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [capsuleStyles.counts, pressed && capsuleStyles.pressed]}
    >
      {count("text.bubble", waiting)}
      {count("terminal", running)}
      {count("clock", waits)}
    </Pressable>
  );
}

function Status({
  label,
  live,
  since,
  activity,
  stop,
  leaving,
}: CapsuleStatus & { readonly leaving: boolean }) {
  const theme = useTheme();
  const text = [capsuleStyles.text, { color: theme.text.primary }];
  const divider = <View style={[capsuleStyles.divider, { backgroundColor: theme.glass.edge }]} />;
  const counts =
    activity && activity.waiting + activity.running + activity.waits > 0 ? activity : undefined;
  return (
    <View style={capsuleStyles.content}>
      <View accessible style={[capsuleStyles.status, (counts || stop) && capsuleStyles.beforeMore]}>
        <View style={capsuleStyles.lead}>
          <View style={capsuleStyles.name}>
            <StatusDot tone={live ? "working" : "muted"} size={7} />
            <Shimmer active={live} style={capsuleStyles.label}>
              <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE} style={text}>
                {label}
              </Text>
            </Shimmer>
          </View>
          {live && since !== undefined ? (
            <View style={capsuleStyles.time}>
              <ElapsedText
                since={since}
                spoken
                maxFontSizeMultiplier={MAX_FONT_SCALE}
                style={text}
              />
            </View>
          ) : null}
          <View style={capsuleStyles.slack} />
        </View>
      </View>
      {counts ? (
        <>
          {divider}
          <Counts {...counts} onPress={leaving ? undefined : counts.onPress} />
        </>
      ) : null}
      {stop ? (
        <>
          {divider}
          <Pressable
            key={stop.id}
            accessibilityRole="button"
            accessibilityLabel={stop.accessibilityLabel ?? "Stop turn"}
            accessibilityState={{ disabled: stop.disabled, busy: stop.loading }}
            disabled={stop.disabled}
            onPress={leaving ? undefined : stop.onPress}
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
            <Text numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE} style={text}>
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
    gap: spacing.md,
    minHeight: HEIGHT,
    paddingHorizontal: spacing.lg,
    flexShrink: 1,
  },
  beforeMore: {
    paddingRight: spacing.md,
  },
  /** What does not fit beside the name goes to a second line, which is cut off. */
  lead: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    height: HEIGHT,
    overflow: "hidden",
    flexShrink: 1,
  },
  name: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    height: HEIGHT,
    flexShrink: 1,
  },
  label: {
    flexShrink: 1,
  },
  time: {
    height: HEIGHT,
    justifyContent: "center",
    marginLeft: spacing.sm,
  },
  /** Yoga's rounding wraps the last piece of a row that fits exactly. This goes instead of the time. */
  slack: {
    width: 1,
  },
  text: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 18,
  },
  count: {
    fontVariant: ["tabular-nums"],
  },
  counts: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.md,
    minWidth: HEIGHT,
    minHeight: HEIGHT,
    paddingHorizontal: spacing.md,
  },
  counted: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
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
