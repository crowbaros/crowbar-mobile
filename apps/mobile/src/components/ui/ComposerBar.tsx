import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { IconButton } from "./Button";
import { ComposerInput } from "./ComposerInput";
import { GlassSurface } from "./Glass";
import { Notice } from "./primitives";

export function ComposerBar({
  value,
  onChangeText,
  onFocus,
  placeholder,
  inputLabel,
  statusHint,
  editable = true,
  toolbar,
  actionLabel,
  actionDisabled = false,
  actionLoading = false,
  onAction,
  stopLabel,
  stopDisabled = false,
  stopLoading = false,
  onStop,
  error,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onFocus?: () => void;
  readonly placeholder?: string;
  readonly inputLabel: string;
  readonly statusHint?: string;
  readonly editable?: boolean;
  readonly toolbar?: ReactNode;
  readonly actionLabel: string;
  readonly actionDisabled?: boolean;
  readonly actionLoading?: boolean;
  /** Checks for itself whether it can act, because a hardware keyboard sends without the button. */
  readonly onAction: () => void;
  readonly stopLabel?: string;
  readonly stopDisabled?: boolean;
  readonly stopLoading?: boolean;
  readonly onStop?: () => void;
  readonly error?: string;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);

  return (
    <View style={composerStyles.wrapper}>
      {error ? <Notice text={error} tone="error" /> : null}
      {statusHint ? (
        <Text style={[composerStyles.statusHint, { color: theme.text.muted }]}>{statusHint}</Text>
      ) : null}
      <GlassSurface style={composerStyles.surface}>
        {/* Its own view, because restyling the surface as focus changes would cut short the
            animation that moves it with the keyboard. */}
        <View
          pointerEvents="none"
          style={[
            composerStyles.outline,
            { borderColor: focused ? theme.focus : theme.border.subtle },
          ]}
        />
        <ComposerInput
          label={inputLabel}
          placeholder={placeholder ?? inputLabel}
          editable={editable}
          value={value}
          onChangeText={onChangeText}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => setFocused(false)}
          onSubmit={onAction}
        />
        <View style={composerStyles.toolbarRow}>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            showsHorizontalScrollIndicator={false}
            style={composerStyles.scroller}
            contentContainerStyle={composerStyles.scrollerContent}
          >
            {toolbar}
          </ScrollView>
          <View style={composerStyles.trailingActions}>
            {onStop ? (
              <IconButton
                icon="stop.fill"
                variant="danger"
                accessibilityLabel={stopLabel ?? "Stop"}
                disabled={stopDisabled}
                loading={stopLoading}
                onPress={onStop}
              />
            ) : null}
            <IconButton
              icon="arrow.up"
              variant="primary"
              accessibilityLabel={actionLabel}
              disabled={actionDisabled}
              loading={actionLoading}
              onPress={onAction}
            />
          </View>
        </View>
      </GlassSurface>
    </View>
  );
}

const composerStyles = StyleSheet.create({
  wrapper: {
    gap: spacing.xs + 2,
  },
  statusHint: {
    ...typography.body,
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: spacing.sm,
  },
  surface: {
    borderRadius: radius.xl,
    borderCurve: "continuous",
    paddingVertical: spacing.xs + 1,
    paddingHorizontal: spacing.sm + 1,
  },
  outline: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.xl,
    borderCurve: "continuous",
    borderWidth: 1,
  },
  toolbarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  scroller: {
    flex: 1,
    minWidth: 0,
  },
  scrollerContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 2,
    paddingRight: spacing.xs,
  },
  trailingActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    flexShrink: 0,
  },
});
