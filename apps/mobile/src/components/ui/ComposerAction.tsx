import type { NativeSyntheticEvent, ViewProps } from "react-native";
import { requireNativeView } from "expo";
import { useTheme } from "../../design/tokens";
import { IconButton } from "./Button";
import { ACTION_SIZE } from "./composerForm";
import { hasNativeUI, type MenuItem } from "./NativeControls";

export type ComposerActionState = {
  /** What a tap does. The button reports the one it showed when the touch began. */
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  readonly tone: "accent" | "quiet";
  readonly disabled: boolean;
  readonly loading: boolean;
  /** Ignores a tap in the moment after it takes the place of another action. */
  readonly guarded?: boolean;
  readonly menu?: readonly MenuItem[];
};

type NativeActionProps = ViewProps & {
  action: string;
  guarded: boolean;
  icon: string;
  label: string;
  fill: string;
  symbolColor: string;
  disabled: boolean;
  loading: boolean;
  menuItems: readonly MenuItem[];
  appearance: "light" | "dark";
  onAct: (event: NativeSyntheticEvent<{ action: string }>) => void;
  onMenuSelect: (event: NativeSyntheticEvent<{ id: string }>) => void;
};

const NativeAction = hasNativeUI
  ? requireNativeView<NativeActionProps>("CrowbarNativeUI", "ComposerAction")
  : null;

/** The composer's one trailing button. A long press offers everything it could do now. */
export function ComposerAction({
  state,
  onAction,
}: {
  readonly state: ComposerActionState;
  readonly onAction: (id: string) => void;
}) {
  const theme = useTheme();
  const { id, icon, label, tone, disabled, loading, guarded = false, menu = [] } = state;
  if (!NativeAction) {
    return (
      <IconButton
        icon={icon}
        accessibilityLabel={label}
        variant={tone === "accent" ? "primary" : "tonal"}
        disabled={disabled}
        loading={loading}
        onPress={() => onAction(id)}
      />
    );
  }
  const filled = tone === "accent" && !(disabled && !loading);
  return (
    <NativeAction
      action={id}
      guarded={guarded}
      icon={icon}
      label={label}
      fill={filled ? theme.accent : theme.bg.surface}
      symbolColor={filled ? theme.text.onAccent : disabled ? theme.text.muted : theme.text.primary}
      disabled={disabled}
      loading={loading}
      menuItems={menu}
      appearance={theme.mode === "Dark" ? "dark" : "light"}
      onAct={({ nativeEvent }) => onAction(nativeEvent.action)}
      onMenuSelect={({ nativeEvent }) => onAction(nativeEvent.id)}
      style={{ width: ACTION_SIZE, height: ACTION_SIZE }}
    />
  );
}
