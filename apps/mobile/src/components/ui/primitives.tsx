import { useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol } from "./NativeControls";
import { PaneBar } from "./Output";

export const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    alignItems: "center",
  },
  group: { gap: spacing.sm },
  page: {
    padding: spacing.lg,
    gap: spacing.xl,
    maxWidth: 720,
    width: "100%",
    alignSelf: "center",
  },
  body: { ...typography.body, fontSize: 16, lineHeight: 24 },
  title: { ...typography.bold, fontSize: 24, lineHeight: 30 },
  label: { ...typography.label, fontSize: 16, lineHeight: 22 },
  note: { ...typography.body, fontSize: 14, lineHeight: 20 },
  code: { ...typography.mono, fontSize: 14, lineHeight: 21 },
  field: {
    minHeight: 44,
    maxHeight: 144,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  codeBlock: {
    flex: 1,
    padding: spacing.md,
    borderRadius: radius.md,
    borderCurve: "continuous",
  },
  codeBlockInset: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderCurve: "continuous",
  },
  surface: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderCurve: "continuous",
    gap: spacing.sm,
  },
  notice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
});

export function Copy({
  kind = "body",
  tone = "default",
  style,
  ...props
}: TextProps & {
  kind?: "body" | "label" | "title" | "note" | "code";
  tone?: "default" | "muted" | "agent" | "focus";
}) {
  const theme = useTheme();
  const color =
    tone === "agent"
      ? theme.agent
      : tone === "focus"
        ? theme.focus
        : tone === "muted" || kind === "note"
          ? theme.text.muted
          : theme.text.primary;
  return <Text {...props} style={[styles[kind], { color }, style]} />;
}

export function InlineText({
  bold,
  italic,
  code,
  children,
}: {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  children: ReactNode;
}) {
  const theme = useTheme();
  if (code) {
    return <Text style={[styles.code, { color: theme.focus }]}>{children}</Text>;
  }
  return (
    <Text
      style={{
        fontWeight: bold ? typography.bold.fontWeight : undefined,
        fontStyle: italic ? "italic" : "normal",
      }}
    >
      {children}
    </Text>
  );
}

export function CodeBlock({ children, inset = false }: { children: string; inset?: boolean }) {
  const theme = useTheme();
  const backgroundColor = inset && theme.mode === "Dark" ? theme.bg.canvas : theme.bg.surface;
  return (
    <Text
      selectable
      style={[
        styles.code,
        inset ? styles.codeBlockInset : styles.codeBlock,
        {
          color: theme.text.primary,
          backgroundColor,
          borderColor: theme.border.subtle,
          borderWidth: inset ? StyleSheet.hairlineWidth : 0,
        },
      ]}
    >
      {children}
    </Text>
  );
}

export function Surface({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const theme = useTheme();
  return (
    <View style={[styles.surface, { backgroundColor: theme.bg.surface }, style]}>{children}</View>
  );
}

export function ImageTrigger({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
      {children}
    </Pressable>
  );
}

export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: spacing.xs }}>
      <Copy kind="label">{label}</Copy>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.text.muted}
        selectionColor={theme.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...props}
        style={[
          styles.body,
          styles.field,
          {
            color: theme.text.primary,
            backgroundColor: theme.bg.surface,
            borderColor: focused ? theme.focus : theme.border.strong,
            outlineWidth: focused ? 2 : 0,
            outlineColor: theme.focus,
          },
          style,
        ]}
      />
    </View>
  );
}

export function Page({
  children,
  initialScrollOffset,
  onScrollOffset,
  jumpToEnd = false,
}: {
  children: ReactNode;
  initialScrollOffset?: number;
  onScrollOffset?: (offset: number) => void;
  /** Offers a way to the end of content that is longer than the page. */
  jumpToEnd?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [end, setEnd] = useState<"fits" | "below" | "shown">("fits");
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const restored = useRef(false);
  const viewportHeight = useRef(0);
  const contentHeightRef = useRef(0);
  const offsetRef = useRef(0);

  function findEnd() {
    if (!jumpToEnd || contentHeightRef.current <= 0 || viewportHeight.current <= 0) return;
    const remaining = contentHeightRef.current - viewportHeight.current - offsetRef.current;
    if (remaining > spacing.xl) setEnd("below");
    else setEnd((before) => (before === "fits" ? before : "shown"));
  }

  function tryRestore() {
    if (restored.current) return;
    const target = initialScrollOffset ?? 0;
    if (target <= 0) {
      restored.current = true;
      return;
    }
    if (contentHeightRef.current <= 0 || viewportHeight.current <= 0) return;
    const maxScroll = Math.max(0, contentHeightRef.current - viewportHeight.current);
    scrollRef.current?.scrollTo({ y: Math.min(target, maxScroll), animated: false });
    if (maxScroll >= target) {
      restored.current = true;
    }
  }

  return (
    <View
      style={{
        flex: 1,
        paddingBottom: end === "fits" ? insets.bottom : 0,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.page}
        scrollEventThrottle={64}
        onLayout={(event) => {
          viewportHeight.current = event.nativeEvent.layout.height;
          tryRestore();
          findEnd();
        }}
        onScroll={(event) => {
          offsetRef.current = event.nativeEvent.contentOffset.y;
          findEnd();
          if (restored.current || !initialScrollOffset) onScrollOffset?.(offsetRef.current);
        }}
        onTouchStart={() => {
          restored.current = true;
        }}
        onScrollBeginDrag={() => {
          restored.current = true;
        }}
        onScrollToTop={() => {
          restored.current = true;
        }}
        onContentSizeChange={(_w, contentHeight) => {
          contentHeightRef.current = contentHeight;
          tryRestore();
          findEnd();
        }}
      >
        {children}
      </ScrollView>
      {end === "fits" ? null : (
        <PaneBar
          atEnd={end === "shown"}
          onJump={() => {
            restored.current = true;
            scrollRef.current?.scrollToEnd();
          }}
        />
      )}
    </View>
  );
}

export function KeyboardPage({
  headerOffset,
  children,
}: {
  headerOffset: number;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        flex: 1,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <KeyboardAvoidingView
        keyboardVerticalOffset={headerOffset}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={[styles.page, { paddingVertical: spacing.sm, flex: 1, gap: spacing.sm }]}
      >
        {children}
      </KeyboardAvoidingView>
    </View>
  );
}

export function Notice({
  text,
  tone = "error",
  action,
}: {
  readonly text: string;
  readonly tone?: "error" | "warn" | "info";
  readonly action?: ReactNode;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  if (!text) return null;
  const stackAction = fontScale >= 1.3;
  const backgroundColor =
    tone === "error"
      ? theme.bg.dangerSurface
      : tone === "warn"
        ? theme.bg.warnSurface
        : theme.bg.surface;
  const borderColor =
    tone === "error"
      ? theme.status.danger
      : tone === "warn"
        ? theme.status.warn
        : theme.border.subtle;
  const icon =
    tone === "error"
      ? "exclamationmark.circle"
      : tone === "warn"
        ? "exclamationmark.triangle"
        : "info.circle";
  const iconTone = tone === "error" ? "danger" : tone === "warn" ? "warn" : "muted";
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        styles.notice,
        {
          backgroundColor,
          borderColor,
          flexDirection: stackAction && action ? "column" : "row",
          alignItems: stackAction && action ? "stretch" : "flex-start",
        },
      ]}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: spacing.sm,
          flex: stackAction && action ? undefined : 1,
        }}
      >
        <View style={{ paddingTop: 2 }}>
          <SFSymbol name={icon} size={15} weight="semibold" tone={iconTone} />
        </View>
        <Text style={[styles.note, { color: theme.text.primary, flex: 1 }]}>{text}</Text>
      </View>
      {action ? (
        <View style={{ flexShrink: 0, alignSelf: stackAction ? "flex-start" : "center" }}>
          {action}
        </View>
      ) : null}
    </View>
  );
}
