import { createContext, useContext, useState, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { TextSource } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import { Copy, IconButton } from "../components/ui";
import { deriveWorkspaceMetrics, type WorkspaceMetrics } from "./widthClass";

export type InspectorPayload =
  | {
      readonly kind: "text";
      readonly thread: string;
      readonly turn: string;
      readonly title: string;
      readonly source: TextSource;
      readonly preview?: string;
    }
  | {
      readonly kind: "changes";
      readonly thread: string;
      readonly turn: string;
      readonly title: string;
      readonly count: number;
      readonly incomplete: boolean;
      readonly withOthers: number;
    };

type WorkspaceLayoutValue = {
  readonly metrics: WorkspaceMetrics;
  readonly selectedThreadId: string | null;
  readonly sidebarOpen: boolean;
  readonly openSidebar: () => void;
  readonly closeSidebar: () => void;
  readonly toggleSidebar: () => void;
  readonly inspector: InspectorPayload | null;
  readonly openInspector: (payload: InspectorPayload) => void;
  readonly closeInspector: () => void;
};

const WorkspaceLayoutContext = createContext<WorkspaceLayoutValue | null>(null);

export function useWorkspaceLayout(): WorkspaceLayoutValue {
  const value = useContext(WorkspaceLayoutContext);
  if (!value) throw new Error("WorkspaceLayoutProvider missing");
  return value;
}

export function WorkspaceShell({
  selectedThreadId,
  hasMachine,
  sidebar,
  renderInspector,
  children,
}: {
  readonly selectedThreadId: string | null;
  readonly hasMachine: boolean;
  readonly sidebar: ReactNode;
  readonly renderInspector: (payload: InspectorPayload) => ReactNode;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const { width, height } = useWindowDimensions();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inspector, setInspector] = useState<InspectorPayload | null>(null);

  const activeInspector =
    inspector && hasMachine && (!selectedThreadId || inspector.thread === selectedThreadId)
      ? inspector
      : null;

  const metrics = deriveWorkspaceMetrics(width, height, activeInspector !== null);
  const showPersistentSidebar = hasMachine && metrics.persistentSidebar;
  const showFloatingSidebar = hasMachine && metrics.canToggleSidebar && sidebarOpen;
  const showInspectorColumn =
    hasMachine && metrics.inspectorMode === "column" && activeInspector !== null;
  const showInspectorSheet =
    hasMachine && metrics.inspectorMode === "sheet" && activeInspector !== null;

  function openSidebar() {
    if (metrics.canToggleSidebar) setSidebarOpen(true);
  }

  function closeSidebar() {
    setSidebarOpen(false);
  }

  function toggleSidebar() {
    if (metrics.canToggleSidebar) setSidebarOpen((open) => !open);
  }

  function openInspector(payload: InspectorPayload) {
    setSidebarOpen(false);
    setInspector(payload);
  }

  function closeInspector() {
    setInspector(null);
  }

  return (
    <WorkspaceLayoutContext.Provider
      value={{
        metrics,
        selectedThreadId,
        sidebarOpen: showFloatingSidebar || showPersistentSidebar,
        openSidebar,
        closeSidebar,
        toggleSidebar,
        inspector: activeInspector,
        openInspector,
        closeInspector,
      }}
    >
      <View style={[shellStyles.root, { backgroundColor: theme.bg.canvas }]}>
        {showPersistentSidebar ? (
          <View
            key="sidebar-pane"
            style={[
              shellStyles.sidebarPane,
              {
                width: metrics.sidebarWidth,
                backgroundColor: theme.bg.canvas,
                borderRightColor: theme.border.subtle,
              },
            ]}
          >
            {sidebar}
          </View>
        ) : null}

        <View key="main-pane" style={shellStyles.mainPane}>
          {children}
          {showFloatingSidebar ? (
            <View style={shellStyles.overlayRoot} pointerEvents="box-none">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close sidebar"
                onPress={closeSidebar}
                style={[shellStyles.scrim, { backgroundColor: theme.bg.canvas }]}
              />
              <View
                style={[
                  shellStyles.floatingSidebar,
                  {
                    width: metrics.sidebarWidth,
                    backgroundColor: theme.bg.canvas,
                    borderRightColor: theme.border.subtle,
                  },
                ]}
              >
                {sidebar}
              </View>
            </View>
          ) : null}
        </View>

        {showInspectorColumn && activeInspector ? (
          <View
            key="inspector-pane"
            style={[
              shellStyles.inspectorPane,
              {
                width: metrics.inspectorWidth,
                backgroundColor: theme.bg.canvas,
                borderLeftColor: theme.border.subtle,
              },
            ]}
          >
            <SafeAreaView edges={["top", "bottom", "right"]} style={shellStyles.flex}>
              <View
                style={[
                  shellStyles.inspectorHeader,
                  {
                    backgroundColor: theme.bg.surface,
                    borderBottomColor: theme.border.subtle,
                  },
                ]}
              >
                <Copy kind="label" numberOfLines={1} style={shellStyles.flex}>
                  {activeInspector.title}
                </Copy>
                <IconButton
                  icon="xmark"
                  accessibilityLabel="Close inspector"
                  variant="plain"
                  onPress={closeInspector}
                />
              </View>
              <View style={shellStyles.flex}>{renderInspector(activeInspector)}</View>
            </SafeAreaView>
          </View>
        ) : null}
      </View>

      <Modal
        visible={showInspectorSheet}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeInspector}
      >
        {activeInspector ? (
          <SafeAreaView
            edges={["top", "bottom", "left", "right"]}
            style={[shellStyles.flex, { backgroundColor: theme.bg.canvas }]}
          >
            <View
              style={[
                shellStyles.inspectorHeader,
                {
                  backgroundColor: theme.bg.surface,
                  borderBottomColor: theme.border.subtle,
                },
              ]}
            >
              <Copy kind="label" numberOfLines={1} style={shellStyles.flex}>
                {activeInspector.title}
              </Copy>
              <IconButton
                icon="xmark"
                accessibilityLabel="Close inspector"
                variant="plain"
                onPress={closeInspector}
              />
            </View>
            <View style={shellStyles.flex}>{renderInspector(activeInspector)}</View>
          </SafeAreaView>
        ) : null}
      </Modal>
    </WorkspaceLayoutContext.Provider>
  );
}

const shellStyles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: "row",
  },
  flex: {
    flex: 1,
  },
  sidebarPane: {
    borderRightWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  mainPane: {
    flex: 1,
    minWidth: 0,
  },
  overlayRoot: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
  },
  scrim: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    opacity: 0.55,
  },
  floatingSidebar: {
    height: "100%",
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  inspectorPane: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  inspectorHeader: {
    minHeight: 52,
    paddingLeft: 16,
    paddingRight: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
