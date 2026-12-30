import { Children, Fragment, isValidElement, useContext, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
  type AccessibilityActionEvent,
  type AccessibilityActionInfo,
} from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol } from "./NativeControls";
import { Shimmer } from "./Output";
import { SwipeAccessibilityContext } from "./SwipeableRow";

export function SectionHeader({
  title,
  trailing,
  topSpacing = false,
}: {
  readonly title?: string;
  readonly trailing?: ReactNode;
  readonly topSpacing?: boolean;
}) {
  const theme = useTheme();
  if (!title && !trailing) return null;
  return (
    <View style={[listStyles.sectionHeader, topSpacing && listStyles.sectionHeaderTopSpacing]}>
      {title ? (
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[listStyles.sectionTitle, { color: theme.text.muted }]}
        >
          {title}
        </Text>
      ) : (
        <View style={{ flex: 1 }} />
      )}
      {trailing}
    </View>
  );
}

/** Rows with a hairline between them, for a surface that is already there. */
export function ListRows({ children }: { readonly children: ReactNode }) {
  const theme = useTheme();
  return (
    <View>
      {Children.toArray(children)
        .filter(Boolean)
        .map((row, index) => (
          <Fragment key={isValidElement(row) && row.key != null ? String(row.key) : String(index)}>
            {index > 0 && (
              <View
                style={[listStyles.divider, { backgroundColor: theme.border.subtle }]}
                accessibilityElementsHidden
              />
            )}
            {row}
          </Fragment>
        ))}
    </View>
  );
}

export function ListSection({
  title,
  trailing,
  footer,
  children,
}: {
  readonly title?: string;
  readonly trailing?: ReactNode;
  readonly footer?: string;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const cardBg = theme.bg.card;

  return (
    <View style={listStyles.section}>
      <SectionHeader title={title} trailing={trailing} />
      <View
        style={[
          listStyles.card,
          {
            backgroundColor: cardBg,
            borderColor: theme.border.subtle,
          },
        ]}
      >
        <ListRows>{children}</ListRows>
      </View>
      {footer ? (
        <Text style={[listStyles.sectionFooter, { color: theme.text.muted }]}>{footer}</Text>
      ) : null}
    </View>
  );
}

export function GroupedItemFrame({
  first,
  last,
  children,
}: {
  readonly first: boolean;
  readonly last: boolean;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const cardBg = theme.bg.card;
  return (
    <View
      style={[
        listStyles.groupedItem,
        {
          backgroundColor: cardBg,
          borderColor: theme.border.subtle,
          borderTopLeftRadius: first ? radius.lg : 0,
          borderTopRightRadius: first ? radius.lg : 0,
          borderBottomLeftRadius: last ? radius.lg : 0,
          borderBottomRightRadius: last ? radius.lg : 0,
          borderTopWidth: first ? StyleSheet.hairlineWidth : 0,
          borderBottomWidth: last ? StyleSheet.hairlineWidth : 0,
        },
      ]}
    >
      {children}
      {!last ? (
        <View
          style={[listStyles.divider, { backgroundColor: theme.border.subtle }]}
          accessibilityElementsHidden
        />
      ) : null}
    </View>
  );
}

// Just under the hold that makes UIKit show a context menu.
const MENU_HOLD_MS = 350;
function ignoreLongPress() {}

export function ListRow({
  title,
  subtitle,
  mark,
  titling = false,
  meta,
  detail,
  statusLabel,
  leading,
  trailing,
  chevron = false,
  answer = false,
  wholeSubtitle = false,
  selected,
  showCheckmark = true,
  selectionStyle = "checkmark",
  tone = "default",
  emphasis = "default",
  disabled = false,
  onPress,
  holdOpensMenu = false,
  accessibilityLabel,
  accessibilityHint,
  accessibilityActions,
  onAccessibilityAction,
}: {
  readonly title: string;
  readonly subtitle?: string;
  /** Goes before the subtitle, on its first line. */
  readonly mark?: { readonly icon: ReactNode; readonly label?: string };
  /** The title is still being written. */
  readonly titling?: boolean;
  readonly meta?: ReactNode;
  readonly detail?: string;
  readonly statusLabel?: string;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly chevron?: boolean;
  /** The title is an answer to read, so it is never cut short and leaves the weight to its question. */
  readonly answer?: boolean;
  /** For a note that nothing else shows in full. */
  readonly wholeSubtitle?: boolean;
  readonly selected?: boolean;
  readonly showCheckmark?: boolean;
  readonly selectionStyle?: "checkmark" | "highlight";
  readonly tone?: "default" | "destructive";
  readonly emphasis?: "default" | "strong" | "quiet";
  readonly disabled?: boolean;
  readonly onPress?: () => void;
  /** A native menu owns the long press, so letting go after one is not a tap. */
  readonly holdOpensMenu?: boolean;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
  readonly accessibilityActions?: ReadonlyArray<AccessibilityActionInfo>;
  readonly onAccessibilityAction?: (event: AccessibilityActionEvent) => void;
}) {
  const theme = useTheme();
  const swipeA11y = useContext(SwipeAccessibilityContext);
  const { fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState(false);
  const resolvedActions = accessibilityActions ?? swipeA11y?.accessibilityActions;
  const resolvedActionHandler = onAccessibilityAction ?? swipeA11y?.onAccessibilityAction;
  const stackDetail = fontScale >= 1.4;
  const titleColor =
    tone === "destructive"
      ? theme.status.danger
      : emphasis === "quiet" || titling
        ? theme.text.muted
        : theme.text.primary;
  const showSelectedCheck = Boolean(selected) && showCheckmark && selectionStyle === "checkmark";
  const showSelectedHighlight = Boolean(selected) && selectionStyle === "highlight";
  const selectedBg = showSelectedHighlight ? theme.bg.accentSurface : "transparent";

  const heading = (
    <Text
      style={[
        listStyles.rowTitle,
        emphasis === "strong" && listStyles.rowTitleStrong,
        answer && listStyles.rowTitleBody,
        { color: titleColor },
      ]}
      numberOfLines={answer ? undefined : stackDetail ? 4 : 2}
    >
      {title}
    </Text>
  );
  const content = (
    <View style={[listStyles.rowContent, disabled && listStyles.disabled]}>
      {showSelectedHighlight ? (
        <View
          accessibilityElementsHidden
          style={[listStyles.selectedBar, { backgroundColor: theme.accent }]}
        />
      ) : null}
      {leading ? <View style={listStyles.leading}>{leading}</View> : null}
      <View style={listStyles.textColumn}>
        {titling ? <Shimmer active>{heading}</Shimmer> : heading}
        {subtitle || mark ? (
          <View style={listStyles.markedLine}>
            {mark ? (
              <View
                style={{
                  height: listStyles.rowSubtitle.lineHeight * fontScale,
                  justifyContent: "center",
                }}
              >
                {mark.icon}
              </View>
            ) : null}
            <Text
              style={[listStyles.rowSubtitle, listStyles.besideMark, { color: theme.text.muted }]}
              numberOfLines={wholeSubtitle ? undefined : stackDetail ? 4 : 2}
            >
              {subtitle}
            </Text>
          </View>
        ) : null}
        {meta ? <View style={listStyles.metaRow}>{meta}</View> : null}
        {detail && stackDetail ? (
          <Text style={[listStyles.rowSubtitle, { color: theme.text.muted }]} numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
        {trailing && stackDetail ? <View style={listStyles.metaRow}>{trailing}</View> : null}
      </View>
      {detail && !stackDetail ? (
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={[listStyles.rowDetail, { color: theme.text.muted }]}
        >
          {detail}
        </Text>
      ) : null}
      {trailing && !stackDetail ? <View style={listStyles.trailing}>{trailing}</View> : null}
      {showSelectedCheck ? (
        <SFSymbol name="checkmark" size={16} weight="semibold" tone="accent" />
      ) : answer && showCheckmark ? (
        // Choosing a long answer must not wrap it anew.
        <View style={listStyles.checkmarkSpace} />
      ) : null}
      {chevron ? <SFSymbol name="chevron.right" size={13} weight="semibold" tone="muted" /> : null}
    </View>
  );

  const computedLabel =
    accessibilityLabel ??
    [title, statusLabel, mark?.label, subtitle, detail].filter(Boolean).join(", ");
  const computedState = {
    disabled,
    ...(selected === undefined ? {} : { selected }),
  };

  if (!onPress) {
    return (
      <View
        accessible
        accessibilityLabel={computedLabel}
        accessibilityState={computedState}
        accessibilityActions={resolvedActions}
        onAccessibilityAction={resolvedActionHandler}
        style={[listStyles.rowContainer, { backgroundColor: selectedBg }]}
      >
        {content}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={computedLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={computedState}
      accessibilityActions={resolvedActions}
      onAccessibilityAction={resolvedActionHandler}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      onLongPress={holdOpensMenu ? ignoreLongPress : undefined}
      delayLongPress={MENU_HOLD_MS}
      style={({ pressed }) => [
        listStyles.rowContainer,
        {
          backgroundColor: pressed && !disabled ? theme.bg.pressed : selectedBg,
          outlineColor: theme.focus,
          outlineWidth: focused ? 2 : 0,
          outlineOffset: -2,
        },
      ]}
    >
      {content}
    </Pressable>
  );
}

export function ListChoiceRow({
  title,
  subtitle,
  selected,
  multiSelect = false,
  answer = false,
  disabled = false,
  onPress,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly selected: boolean;
  readonly multiSelect?: boolean;
  readonly answer?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <ListRow
      title={title}
      subtitle={subtitle}
      answer={answer}
      selected={selected}
      showCheckmark={!multiSelect}
      disabled={disabled}
      onPress={onPress}
      leading={
        multiSelect ? (
          <SFSymbol
            name={selected ? "checkmark.circle.fill" : "circle"}
            size={18}
            weight="semibold"
            tone={selected ? "accent" : "muted"}
          />
        ) : undefined
      }
    />
  );
}

export function ListSwitchRow({
  title,
  subtitle,
  value,
  loading = false,
  disabled = false,
  onChange,
}: {
  readonly title: string;
  readonly subtitle?: string;
  /** Null while nobody knows it, which must not look like off. */
  readonly value: boolean | null;
  /** The value was just chosen and is not confirmed yet. */
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly onChange: (value: boolean) => void;
}) {
  const theme = useTheme();
  const known = value !== null;
  return (
    <Pressable
      accessibilityRole={known ? "switch" : undefined}
      accessibilityLabel={[title, loading ? "changing" : known ? "" : "not loaded"]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={subtitle}
      accessibilityState={{ ...(known && { checked: value }), disabled: disabled || !known }}
      disabled={disabled || !known}
      onPress={() => onChange(!value)}
      style={listStyles.rowContainer}
    >
      <View style={[listStyles.rowContent, disabled && listStyles.disabled]}>
        <View style={listStyles.textColumn}>
          <Text
            style={[listStyles.rowTitle, listStyles.rowTitleBody, { color: theme.text.primary }]}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text style={[listStyles.rowSubtitle, { color: theme.text.muted }]}>{subtitle}</Text>
          ) : null}
        </View>
        {/* The row speaks for the switch, which alone is too small a target. */}
        <View accessibilityElementsHidden style={listStyles.switch}>
          {loading ? <ActivityIndicator size="small" color={theme.text.muted} /> : null}
          {known ? (
            <Switch
              value={value}
              disabled={disabled}
              trackColor={{ true: theme.accent }}
              onValueChange={onChange}
            />
          ) : loading ? null : (
            <Text style={[listStyles.rowSubtitle, { color: theme.text.muted }]}>Not loaded</Text>
          )}
        </View>
      </View>
    </Pressable>
  );
}

const listStyles = StyleSheet.create({
  section: {
    gap: spacing.xs + 2,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.sm,
    gap: spacing.sm,
  },
  sectionHeaderTopSpacing: {
    marginTop: spacing.lg,
    marginBottom: spacing.xs + 2,
  },
  sectionTitle: {
    ...typography.label,
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
  sectionFooter: {
    ...typography.body,
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: spacing.sm,
  },
  card: {
    borderRadius: radius.lg,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  groupedItem: {
    borderCurve: "continuous",
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.lg,
  },
  rowContainer: {
    minHeight: 48,
    justifyContent: "center",
  },
  rowContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  selectedBar: {
    position: "absolute",
    left: 0,
    top: spacing.xs,
    bottom: spacing.xs,
    width: 3,
    borderRadius: radius.pill,
  },
  disabled: {
    opacity: 0.45,
  },
  leading: {
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  trailing: {
    alignItems: "flex-end",
    justifyContent: "center",
    flexShrink: 0,
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    ...typography.label,
    fontSize: 16,
    lineHeight: 22,
  },
  checkmarkSpace: {
    width: 18,
  },
  rowTitleBody: {
    ...typography.body,
  },
  rowTitleStrong: {
    ...typography.bold,
  },
  rowSubtitle: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 19,
  },
  switch: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  markedLine: { flexDirection: "row", gap: spacing.xs + 2 },
  besideMark: { flexShrink: 1 },
  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: spacing.xs + 2,
    marginTop: 2,
  },
  rowDetail: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 19,
    maxWidth: "38%",
    flexShrink: 1,
    textAlign: "right",
  },
});
