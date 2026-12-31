import { useEffect, useState, type ComponentRef, type ReactElement, type ReactNode } from "react";
import {
  Animated,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { IconButton } from "./Button";
import { GlassSurface } from "./Glass";
import { SFSymbol, type SymbolTone } from "./NativeControls";
import {
  CARD_HEADER,
  CHIP_HEIGHT,
  leastCard,
  leastText,
  stacksButtons,
  statusHeight,
} from "./dockArrangement";
import { usePromptPlace } from "./PromptDock";

export type PromptKind = "permission" | "question" | "secret" | "desktop-wait";

const KIND_META: Record<PromptKind, { readonly icon: string; readonly tone: SymbolTone }> = {
  permission: { icon: "hand.raised", tone: "warn" },
  question: { icon: "questionmark.circle", tone: "accent" },
  secret: { icon: "lock.shield", tone: "agent" },
  "desktop-wait": { icon: "desktopcomputer", tone: "warn" },
};

const FADE_MS = 180;
/** Longer than a double tap, so that the second one can't answer a card that just came up. */
const ARM_MS = 400;

/** Fades the card in, and says when a tap on it is surely meant for it. */
function useArrival(hidden: boolean) {
  const [opacity] = useState(() => new Animated.Value(0));
  const [armed, setArmed] = useState(false);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- run the native fade and the timer that arms the buttons
  useEffect(() => {
    if (hidden) return;
    const fade = Animated.timing(opacity, {
      toValue: 1,
      duration: FADE_MS,
      useNativeDriver: true,
    });
    fade.start();
    const timer = setTimeout(() => setArmed(true), ARM_MS);
    return () => {
      clearTimeout(timer);
      fade.stop();
      opacity.setValue(0);
      setArmed(false);
    };
  }, [hidden, opacity]);

  return { opacity, armed };
}

const WHOLE = [0, Infinity] as const;

/**
 * Keeps in view the field that has the keyboard or had it last, or an error that came after it.
 * After a drag, that is only the part still in view, and nothing if that is less than half.
 */
function createFieldKeeper() {
  let scroller: ComponentRef<typeof ScrollView> | null = null;
  /** The last to have the keyboard. */
  let field: ComponentRef<typeof View> | null = null;
  let kept: ComponentRef<typeof View> | null = null;
  let error: ComponentRef<typeof View> | null = null;
  /** Which part of `kept`, from its top. */
  let part: readonly [number, number] = WHOLE;
  let failed = false;
  let offset = 0;
  let viewport = 0;
  let content = 0;
  /** The viewport when the drag under way began. */
  let dragged: number | null = null;

  /** Asked each time: a field that goes while it has the keyboard never reports that it lost it. */
  function editing() {
    return field !== null && TextInput.State.currentlyFocusedInput() === field;
  }

  function measure(then: (top: number, bottom: number) => void) {
    const inner = scroller?.getInnerViewRef();
    const view = editing() ? field : kept;
    if (view && inner) {
      view.measureLayout(inner, (_x, y, _width, height) =>
        then(y, Math.min(content, y + height + spacing.md)),
      );
    }
  }

  function reveal(animated = editing()) {
    if (dragged !== null) return;
    measure((start, end) => {
      const top = start + part[0];
      const bottom = Math.min(end, start + part[1]);
      if (top >= offset - 1 && bottom <= offset + viewport + 1) return;
      // While writing, what is asked above the field matters too. Later, the least movement does.
      const to = top < offset && !editing() ? top : Math.min(top, bottom - viewport);
      scroller?.scrollTo({ y: Math.max(0, to), animated });
    });
  }

  return {
    attach(view: ComponentRef<typeof ScrollView> | null) {
      scroller = view;
    },
    settled: () => reveal(),
    attachError(view: ComponentRef<typeof View> | null) {
      error = view;
      failed = view !== null;
    },
    grew(height: number) {
      content = height;
      if (failed) {
        kept = error;
        part = WHOLE;
        scroller?.scrollToEnd({ animated: false });
      } else reveal();
      failed = false;
    },
    focus() {
      const input = TextInput.State.currentlyFocusedInput();
      if (!input) return;
      field = input;
      kept = input;
      part = WHOLE;
      dragged = null;
      reveal();
    },
    scrolled(to: number) {
      offset = to;
    },
    dragStarted() {
      dragged = viewport;
    },
    dragEnded(to: number) {
      // The drag that puts the keyboard away can shrink the card. That alone should not cost the
      // person the field. Any other drag leaves the card where the finger did.
      const room = dragged ?? viewport;
      dragged = null;
      offset = to;
      if (editing()) return;
      measure((top, bottom) => {
        const from = Math.max(top, to);
        const until = Math.min(bottom, to + room);
        if (until - from < Math.min(bottom - top, room) / 2) kept = null;
        else {
          const whole = viewport < room && bottom - top <= viewport;
          part = whole ? WHOLE : [from - top, until - top];
          reveal(true);
        }
      });
    },
    resized(height: number) {
      viewport = height;
      // UIKit leaves the text where it was, which can be past its end once the keyboard goes.
      const end = Math.max(0, content - viewport);
      if (offset > end) scroller?.scrollTo({ y: end, animated: false });
      reveal();
    },
  };
}

function useFieldKeeper() {
  const [keeper] = useState(createFieldKeeper);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- a scroll that starts while the keyboard still moves the card is cut short, so scroll once it has settled
  useEffect(() => {
    const listener = Keyboard.addListener("keyboardDidChangeFrame", keeper.settled);
    return () => listener.remove();
  }, [keeper]);

  return keeper;
}

/**
 * Something the Agent waits for. The header and `actions` stay put, and what is between them scrolls
 * once the card can't have the height it wants. Above a keyboard with next to no room, so do the
 * actions.
 */
export function PromptCard({
  kind,
  label,
  position,
  title,
  subtitle,
  notes,
  detail,
  status,
  error,
  children,
  actions = [],
  hidden = false,
  onCollapse,
}: {
  readonly kind: PromptKind;
  readonly label: string;
  /** Its place among several that wait. */
  readonly position?: {
    readonly at: number;
    readonly of: number;
    readonly onNext: () => void;
  };
  readonly title?: string;
  readonly subtitle?: string;
  /** What to know before choosing, such as a warning from the harness. */
  readonly notes?: readonly string[];
  readonly detail?: string;
  /** Why it can't be answered yet. */
  readonly status?: string;
  readonly error?: string;
  /** Rows reach the edges of the card. Anything else belongs in a `PromptInset`. */
  readonly children?: ReactNode;
  /** From the quietest to the main one. */
  readonly actions?: readonly ReactElement[];
  /** Out of sight, with everything in it kept. */
  readonly hidden?: boolean;
  readonly onCollapse?: () => void;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const { height, pinned, shown } = usePromptPlace();
  const { opacity, armed } = useArrival(hidden || !shown);
  const fields = useFieldKeeper();
  const [viewport, setViewport] = useState(0);
  const [content, setContent] = useState(0);
  const stacked = stacksButtons(fontScale);
  // The buttons come first, so a status goes to the text when it would push them out.
  const statusBelow = height >= leastCard(fontScale) + statusHeight(fontScale);
  const { icon, tone } = KIND_META[kind];
  const ink = { color: theme.text.primary };
  const quiet = { color: theme.text.muted };

  const statusLine = status ? (
    <Text key="status" maxFontSizeMultiplier={2} style={[promptStyles.text, quiet]}>
      {status}
    </Text>
  ) : null;
  const footer =
    (statusBelow && status) || actions.length > 0 ? (
      <View pointerEvents={armed ? "auto" : "none"} style={promptStyles.footerContent}>
        {statusBelow ? statusLine : null}
        {actions.length > 0 ? (
          <View style={stacked ? promptStyles.stack : promptStyles.actions}>
            {actions.map((button) => (
              <View key={button.key} style={stacked ? undefined : promptStyles.action}>
                {button}
              </View>
            ))}
          </View>
        ) : null}
      </View>
    ) : null;

  return (
    <Animated.View
      style={[
        promptStyles.card,
        { opacity, backgroundColor: theme.bg.elevated, borderColor: theme.border.strong },
        hidden && promptStyles.hidden,
      ]}
    >
      <View style={promptStyles.header}>
        <SFSymbol name={icon} size={17} weight="semibold" tone={tone} />
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          maxFontSizeMultiplier={2}
          style={[promptStyles.label, quiet]}
        >
          {label}
        </Text>
        {position ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${position.at} of ${position.of}`}
            accessibilityHint="Shows the next one"
            onPress={position.onNext}
            style={({ pressed }) => [promptStyles.position, pressed && promptStyles.pressed]}
          >
            <Text numberOfLines={1} maxFontSizeMultiplier={2} style={[promptStyles.count, quiet]}>
              {position.at} of {position.of}
            </Text>
            <SFSymbol name="chevron.right" size={11} weight="semibold" tone="muted" />
          </Pressable>
        ) : null}
        {onCollapse ? (
          <IconButton
            icon="chevron.down"
            variant="quiet"
            accessibilityLabel="Collapse"
            onPress={onCollapse}
          />
        ) : null}
      </View>
      <ScrollView
        ref={(view) => fields.attach(view)}
        keyboardShouldPersistTaps="handled"
        // The card may cover the conversation, whose drag is the other way to put the keyboard away.
        keyboardDismissMode="on-drag"
        alwaysBounceVertical={false}
        scrollEventThrottle={16}
        style={[promptStyles.scroller, { minHeight: pinned ? leastText(fontScale) : 0 }]}
        contentContainerStyle={[promptStyles.body, !footer && promptStyles.bodyAlone]}
        onFocus={fields.focus}
        onScroll={({ nativeEvent }) => fields.scrolled(nativeEvent.contentOffset.y)}
        onScrollBeginDrag={fields.dragStarted}
        onScrollEndDrag={({ nativeEvent: { targetContentOffset, contentOffset } }) =>
          fields.dragEnded((targetContentOffset ?? contentOffset).y)
        }
        onLayout={({ nativeEvent }) => {
          setViewport(nativeEvent.layout.height);
          fields.resized(nativeEvent.layout.height);
        }}
        onContentSizeChange={(_width, height) => {
          setContent(height);
          fields.grew(height);
        }}
      >
        {title || subtitle ? (
          <View style={promptStyles.heading}>
            {title ? <Text style={[promptStyles.title, ink]}>{title}</Text> : null}
            {subtitle ? <Text style={[promptStyles.text, quiet]}>{subtitle}</Text> : null}
          </View>
        ) : null}
        {notes?.map((note) => (
          <View key={note} style={promptStyles.note}>
            <SFSymbol name="exclamationmark.triangle" size={14} weight="semibold" tone="warn" />
            <Text style={[promptStyles.text, promptStyles.grow, ink]}>{note}</Text>
          </View>
        ))}
        {detail ? (
          <Text selectable style={[promptStyles.detail, ink, { backgroundColor: theme.bg.canvas }]}>
            {detail}
          </Text>
        ) : null}
        {children}
        {error ? (
          <View
            ref={(view) => fields.attachError(view)}
            accessibilityRole="alert"
            style={promptStyles.note}
          >
            <SFSymbol name="exclamationmark.circle" size={14} weight="semibold" tone="danger" />
            <Text style={[promptStyles.text, promptStyles.grow, ink]}>{error}</Text>
          </View>
        ) : null}
        {statusLine && !statusBelow ? <PromptInset>{statusLine}</PromptInset> : null}
        {pinned ? null : footer}
      </ScrollView>
      {pinned && footer ? (
        <ScrollView
          testID="prompt-footer"
          keyboardShouldPersistTaps="handled"
          alwaysBounceVertical={false}
          style={[
            promptStyles.footer,
            {
              maxHeight: Number.isFinite(height)
                ? height - CARD_HEADER - leastText(fontScale)
                : undefined,
              borderTopColor:
                viewport > 0 && content > viewport + 1 ? theme.border.subtle : "transparent",
            },
          ]}
        >
          {footer}
        </ScrollView>
      ) : null}
    </Animated.View>
  );
}

/** Lines up what is not a row with the text of the card. */
export function PromptInset({ children }: { readonly children: ReactNode }) {
  const { fieldGone } = usePromptPlace();
  return (
    // A field that goes while it has the keyboard never reports that it lost it.
    <View ref={() => fieldGone} style={promptStyles.inset}>
      {children}
    </View>
  );
}

/** A collapsed prompt, floating over the conversation until it is wanted. */
export function PromptChip({
  kind,
  label,
  waiting,
  arrived,
  compact = false,
  onExpand,
}: {
  readonly kind: PromptKind;
  readonly label: string;
  /** How many there are, with this one. */
  readonly waiting: number;
  /** How many of them came after the card was collapsed. */
  readonly arrived: number;
  /** Only the icon and the count, where there is no room for the words. */
  readonly compact?: boolean;
  readonly onExpand: () => void;
}) {
  const theme = useTheme();
  const more = arrived > 0 ? `${arrived} new` : waiting > 1 ? `+${waiting - 1}` : undefined;
  return (
    <GlassSurface interactive style={promptStyles.chip}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          label,
          waiting > 1 && `${waiting} waiting`,
          arrived > 0 && `${arrived} new`,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={{ expanded: false }}
        onPress={onExpand}
        style={({ pressed }) => [
          promptStyles.chipContent,
          compact && promptStyles.chipCompact,
          pressed && promptStyles.pressed,
        ]}
      >
        <SFSymbol name={KIND_META[kind].icon} size={16} weight="semibold" tone="primary" />
        {compact ? null : (
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={2}
            style={[promptStyles.chipLabel, { color: theme.text.primary }]}
          >
            {label}
          </Text>
        )}
        {more ? (
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={2}
            style={[
              promptStyles.badge,
              arrived > 0
                ? { backgroundColor: theme.accent, color: theme.text.onAccent }
                : { color: theme.text.primary },
            ]}
          >
            {more}
          </Text>
        ) : null}
        <SFSymbol name="chevron.up" size={12} weight="semibold" tone="primary" />
      </Pressable>
    </GlassSurface>
  );
}

const promptStyles = StyleSheet.create({
  card: {
    flexShrink: 1,
    borderRadius: radius.xl,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  hidden: {
    display: "none",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: CARD_HEADER,
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
  },
  label: {
    ...typography.label,
    fontSize: 13,
    lineHeight: 18,
    flex: 1,
  },
  position: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: spacing.sm,
  },
  count: {
    ...typography.body,
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ["tabular-nums"],
  },
  scroller: {
    flexGrow: 0,
    flexShrink: 1,
  },
  body: {
    gap: spacing.md,
    paddingBottom: spacing.xs,
  },
  bodyAlone: {
    paddingBottom: spacing.lg,
  },
  heading: {
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
  },
  title: {
    ...typography.label,
    fontSize: 17,
    lineHeight: 23,
  },
  text: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 20,
  },
  grow: {
    flex: 1,
  },
  note: {
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  detail: {
    ...typography.mono,
    fontSize: 14,
    lineHeight: 21,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  inset: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  footer: {
    flexGrow: 0,
    flexShrink: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerContent: {
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  action: {
    flexGrow: 1,
  },
  stack: {
    flexDirection: "column-reverse",
    gap: spacing.sm,
  },
  chip: {
    alignSelf: "center",
    maxWidth: "100%",
    borderRadius: radius.pill,
    borderCurve: "continuous",
  },
  chipContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    minHeight: CHIP_HEIGHT,
    paddingHorizontal: spacing.lg,
  },
  chipCompact: {
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  chipLabel: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 18,
    flexShrink: 1,
  },
  badge: {
    ...typography.label,
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    overflow: "hidden",
  },
  pressed: {
    opacity: 0.5,
  },
});
