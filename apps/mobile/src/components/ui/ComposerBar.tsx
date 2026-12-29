import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { IconButton } from "./Button";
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
  readonly onAction: () => void;
  readonly stopLabel?: string;
  readonly stopDisabled?: boolean;
  readonly stopLoading?: boolean;
  readonly onStop?: () => void;
  readonly error?: string;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const surfaceBg = theme.bg.card;

  return (
    <View style={composerStyles.wrapper}>
      {error ? <Notice text={error} tone="error" /> : null}
      {statusHint ? (
        <Text style={[composerStyles.statusHint, { color: theme.text.muted }]}>{statusHint}</Text>
      ) : null}
      <View collapsable={false} style={[composerStyles.surface, { backgroundColor: surfaceBg }]}>
        {/* Its own view, because restyling the surface as focus changes would cut short the
            animation that moves it with the keyboard. */}
        <View
          pointerEvents="none"
          style={[
            composerStyles.outline,
            { borderColor: focused ? theme.focus : theme.border.subtle },
          ]}
        />
        <TextInput
          accessibilityLabel={inputLabel}
          placeholder={placeholder ?? inputLabel}
          placeholderTextColor={theme.text.muted}
          selectionColor={theme.accent}
          multiline
          editable={editable}
          value={value}
          onChangeText={onChangeText}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => setFocused(false)}
          textAlignVertical="top"
          style={[composerStyles.input, { color: theme.text.primary }]}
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
      </View>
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
  input: {
    ...typography.body,
    fontSize: 16,
    lineHeight: 22,
    minHeight: 44,
    maxHeight: 128,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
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
