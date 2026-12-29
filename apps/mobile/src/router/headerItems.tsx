import { View } from "react-native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { HeaderMenuButton, IconButton, styles } from "../components/ui";

export type HeaderAction = {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

/** Trailing bar items: one button each where there is room, one UIMenu where there is not. */
export function headerActions(
  actions: readonly HeaderAction[],
  { collapsed, menuLabel }: { readonly collapsed: boolean; readonly menuLabel: string },
): Pick<NativeStackNavigationOptions, "headerRight"> {
  if (actions.length === 0) return { headerRight: undefined };
  if (collapsed) {
    return {
      headerRight: () => (
        <HeaderMenuButton
          icon="ellipsis"
          accessibilityLabel={menuLabel}
          disabled={actions.every((action) => action.disabled)}
          items={actions.map(({ id, label, icon, disabled }) => ({
            id,
            title: label,
            icon,
            disabled,
          }))}
          onSelect={(id) => actions.find((action) => action.id === id)?.onPress()}
        />
      ),
    };
  }
  return {
    headerRight: () => (
      <View style={[styles.row, { gap: 0, flexWrap: "nowrap" }]}>
        {actions.map(({ id, label, icon, disabled, onPress }) => (
          <IconButton
            key={id}
            icon={icon}
            accessibilityLabel={label}
            variant="plain"
            disabled={disabled}
            onPress={onPress}
          />
        ))}
      </View>
    ),
  };
}

export function sidebarToggle(
  toggle: (() => void) | undefined,
): Pick<NativeStackNavigationOptions, "headerLeft"> {
  return {
    headerLeft: toggle
      ? () => (
          <IconButton
            icon="sidebar.left"
            accessibilityLabel="Toggle sidebar"
            variant="plain"
            onPress={toggle}
          />
        )
      : undefined,
  };
}
