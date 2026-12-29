import { useState, type ReactNode } from "react";
import { Platform, StyleSheet, View, type ViewProps } from "react-native";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import {
  FormSheet,
  ScreenStack,
  ScreenStackHeaderCenterView,
  ScreenStackHeaderRightView,
  ScreenStackItem,
  Split,
} from "react-native-screens";
import {
  SafeAreaProvider,
  useSafeAreaFrame,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { typography, useTheme } from "../design/tokens";
import { createColumnChange } from "./columnChange";
import { MIN_DETAIL_WIDTH, type WorkspaceMetrics } from "./widthClass";

/** The only file that touches react-native-screens' split and sheet APIs, which are still in beta. */

export const supportsInspectorColumn =
  Platform.OS === "ios" && Number.parseInt(String(Platform.Version), 10) >= 26;

const NativeSplitContainer =
  Platform.OS === "ios" && requireOptionalNativeModule("CrowbarNativeUI") != null
    ? requireNativeView<ViewProps & { compactContent: boolean }>(
        "CrowbarNativeUI",
        "SplitContainer",
      )
    : null;

/** Gives a natively placed subtree insets measured where it is, not where it is declared. */
export function PaneInsets({ children }: { readonly children: ReactNode }) {
  const frame = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  return <SafeAreaProvider initialMetrics={{ frame, insets }}>{children}</SafeAreaProvider>;
}

export type PaneHeader = {
  readonly title: string;
  /** Drawn in the bar in place of `title`. */
  readonly titleView?: ReactNode;
  readonly trailing?: ReactNode;
  /** A `ScreenStackHeaderSearchBarView` for a native search field in the bar. */
  readonly search?: ReactNode;
};

/** Hosts pane content under its own native navigation bar, or none without `header`. */
export function PaneStack({
  id,
  header,
  children,
}: {
  readonly id: string;
  readonly header?: PaneHeader;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <ScreenStack style={paneStyles.fill}>
      <ScreenStackItem
        screenId={id}
        activityState={2}
        style={StyleSheet.absoluteFill}
        contentStyle={{ backgroundColor: theme.bg.canvas }}
        headerConfig={{
          title: header?.title,
          children: (
            <>
              {header?.titleView ? (
                <ScreenStackHeaderCenterView>{header.titleView}</ScreenStackHeaderCenterView>
              ) : null}
              {header?.trailing ? (
                <ScreenStackHeaderRightView>{header.trailing}</ScreenStackHeaderRightView>
              ) : null}
              {header?.search}
            </>
          ),
          hidden: header === undefined,
          hideShadow: true,
          backgroundColor: "transparent",
          titleFontFamily: typography.bold.fontFamily,
          titleFontWeight: typography.bold.fontWeight,
          titleColor: theme.text.primary,
          color: theme.accent,
          experimental_userInterfaceStyle: theme.mode === "Dark" ? "dark" : "light",
        }}
      >
        <PaneInsets>{children}</PaneInsets>
      </ScreenStackItem>
    </ScreenStack>
  );
}

export function WorkspaceSplit({
  metrics,
  sidebarVisible,
  sidebarSwipeEnabled,
  inspectorVisible,
  onSidebarVisibleChange,
  onInspectorWillAppear,
  onInspectorHide,
  sidebar,
  detail,
  inspector,
}: {
  readonly metrics: WorkspaceMetrics;
  readonly sidebarVisible: boolean;
  readonly sidebarSwipeEnabled: boolean;
  readonly inspectorVisible: boolean;
  /** Called when the user shows or hides the sidebar natively, once UIKit has finished. */
  readonly onSidebarVisibleChange: (visible: boolean) => void;
  readonly onInspectorWillAppear: () => void;
  readonly onInspectorHide: () => void;
  readonly sidebar: ReactNode;
  readonly detail: ReactNode;
  readonly inspector: ReactNode;
}) {
  const theme = useTheme();
  const [sidebarChange] = useState(createColumnChange);
  const tiled = metrics.persistentSidebar;
  const divider = { borderColor: theme.border.subtle };
  const host = (
    <Split.Host
      colorScheme={theme.mode === "Dark" ? "dark" : "light"}
      displayModeButtonVisibility="never"
      presentsWithGesture={sidebarSwipeEnabled}
      preferredSplitBehavior={tiled ? "tile" : "overlay"}
      preferredDisplayMode={
        sidebarVisible ? (tiled ? "oneBesideSecondary" : "oneOverSecondary") : "secondaryOnly"
      }
      topColumnForCollapsing="secondary"
      showInspector={inspectorVisible}
      columnMetrics={{
        minimumPrimaryColumnWidth: metrics.sidebarWidth,
        maximumPrimaryColumnWidth: metrics.sidebarWidth,
        preferredPrimaryColumnWidthOrFraction: metrics.sidebarWidth,
        minimumSecondaryColumnWidth: Math.min(MIN_DETAIL_WIDTH, metrics.detailWidth),
        minimumInspectorColumnWidth: metrics.inspectorWidth,
        maximumInspectorColumnWidth: metrics.inspectorWidth,
        preferredInspectorColumnWidthOrFraction: metrics.inspectorWidth,
      }}
    >
      <Split.Column
        onWillAppear={() => sidebarChange.willChange(true, sidebarVisible)}
        onDidAppear={() => {
          if (sidebarChange.didChange(true)) onSidebarVisibleChange(true);
        }}
        onWillDisappear={() => sidebarChange.willChange(false, sidebarVisible)}
        onDidDisappear={() => {
          if (sidebarChange.didChange(false)) onSidebarVisibleChange(false);
        }}
      >
        <PaneInsets>
          <View style={[paneStyles.sidebar, divider]}>{sidebar}</View>
        </PaneInsets>
      </Split.Column>
      <Split.Column>
        <PaneInsets>{detail}</PaneInsets>
      </Split.Column>
      {/* The host's own onInspectorHide is dropped while the column is still in a window, so use its lifecycle. */}
      <Split.Inspector onWillAppear={onInspectorWillAppear} onDidDisappear={onInspectorHide}>
        <PaneInsets>
          <View style={[paneStyles.inspector, divider]}>{inspector}</View>
        </PaneInsets>
      </Split.Inspector>
    </Split.Host>
  );
  if (!NativeSplitContainer) return <View style={paneStyles.fill}>{host}</View>;
  return (
    <NativeSplitContainer compactContent={metrics.widthClass === "compact"} style={paneStyles.fill}>
      {host}
    </NativeSplitContainer>
  );
}

export function InspectorSheet({
  open,
  onWillAppear,
  onDismissed,
  onNativeDismiss,
  children,
}: {
  readonly open: boolean;
  readonly onWillAppear: () => void;
  readonly onDismissed: () => void;
  readonly onNativeDismiss: () => void;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <FormSheet
      isOpen={open}
      nativeContainerStyle={{ backgroundColor: theme.bg.canvas }}
      onWillAppear={onWillAppear}
      onDismiss={onDismissed}
      onNativeDismiss={onNativeDismiss}
    >
      <PaneInsets>{children}</PaneInsets>
    </FormSheet>
  );
}

const paneStyles = StyleSheet.create({
  fill: { flex: 1 },
  sidebar: { flex: 1, borderRightWidth: StyleSheet.hairlineWidth },
  inspector: { flex: 1, borderLeftWidth: StyleSheet.hairlineWidth },
});
