import { View } from "react-native";
import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { HeaderMenuButton, IconButton, styles, type MenuItem } from "../components/ui";

type HeaderAction = {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

/** One trailing menu, for more than a bar has room for. */
export function headerMenu(
  label: string,
  items: readonly MenuItem[],
  onSelect: (id: string) => void,
): Pick<NativeStackNavigationOptions, "headerRight"> {
  if (items.length === 0) return { headerRight: undefined };
  return {
    headerRight: () => (
      <HeaderMenuButton
        icon="ellipsis"
        accessibilityLabel={label}
        disabled={items.every((item) => item.disabled)}
        items={items}
        onSelect={onSelect}
      />
    ),
  };
}

/** One trailing button for each action. */
export function headerActions(
  actions: readonly HeaderAction[],
): Pick<NativeStackNavigationOptions, "headerRight"> {
  if (actions.length === 0) return { headerRight: undefined };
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
