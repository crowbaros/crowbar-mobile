import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import { Keyboard, Modal, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import type { TextSource } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import { Copy, IconButton } from "../components/ui";
import { deriveWorkspaceMetrics, type WidthClass, type WorkspaceMetrics } from "./widthClass";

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
  readonly threadArchivedFilter: boolean;
  readonly setThreadArchivedFilter: (archived: boolean) => void;
  readonly getThreadListOffset: (archived: boolean) => number;
  readonly setThreadListOffset: (archived: boolean, offset: number) => void;
  readonly inspector: InspectorPayload | null;
  readonly openInspector: (payload: InspectorPayload) => void;
  readonly closeInspector: () => void;
  readonly closeInspectorAndRun: (action: () => void) => void;
  readonly getInspectorCache: (key: string) => unknown;
  readonly setInspectorCache: (key: string, value: unknown) => void;
  readonly getInspectorScrollOffset: (key: string) => number;
  readonly setInspectorScrollOffset: (key: string, offset: number) => void;
};

const WorkspaceLayoutContext = createContext<WorkspaceLayoutValue | null>(null);

export function useWorkspaceLayout(): WorkspaceLayoutValue {
  const value = useContext(WorkspaceLayoutContext);
  if (!value) throw new Error("WorkspaceLayoutProvider missing");
  return value;
}

export function WorkspaceShell({
  machineId,
  scopeId,
  selectedThreadId,
  hasActiveModal,
  sidebar,
  renderInspector,
  children,
}: {
  readonly machineId: string | null;
  readonly scopeId: number;
  readonly selectedThreadId: string | null;
  readonly hasActiveModal: boolean;
  readonly sidebar: ReactNode;
  readonly renderInspector: (payload: InspectorPayload, cacheKey: string) => ReactNode;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const hasMachine = machineId !== null;

  const [sidebarState, setSidebarState] = useState<{
    readonly widthEpoch: number;
    readonly machineId: string | null;
  } | null>(null);
  const [filterState, setFilterState] = useState<{
    readonly machineId: string | null;
    readonly archived: boolean;
  }>({ machineId, archived: false });
  const [inspectorEntry, setInspectorEntry] = useState<{
    readonly scopeId: number;
    readonly machineId: string;
    readonly payload: InspectorPayload;
  } | null>(null);
  const [retainedSheet, setRetainedSheet] = useState<{
    readonly payload: InspectorPayload;
    readonly cacheKey: string;
  } | null>(null);
  const [sheetTransition, setSheetTransition] = useState<{
    readonly visible: boolean;
    readonly dismissing: boolean;
  }>({ visible: false, dismissing: false });

  const pendingAfterSheetDismiss = useRef<(() => void) | null>(null);
  const inspectorCacheRef = useRef<{
    machineId: string | null;
    scopeId: number;
    data: Map<string, unknown>;
    scrollOffsets: Map<string, number>;
  }>({
    machineId: null,
    scopeId: -1,
    data: new Map(),
    scrollOffsets: new Map(),
  });
  const listOffsetRef = useRef<{ machineId: string | null; offsets: Map<boolean, number> }>({
    machineId: null,
    offsets: new Map(),
  });

  const activeInspector =
    inspectorEntry &&
    machineId !== null &&
    selectedThreadId !== null &&
    inspectorEntry.machineId === machineId &&
    inspectorEntry.scopeId === scopeId &&
    inspectorEntry.payload.thread === selectedThreadId
      ? inspectorEntry.payload
      : null;

  const metrics = deriveWorkspaceMetrics(
    width,
    height,
    activeInspector !== null,
    insets.left + insets.right,
  );
  const [widthEpochState, setWidthEpochState] = useState<{
    readonly widthClass: WidthClass;
    readonly epoch: number;
  }>({ widthClass: metrics.widthClass, epoch: 0 });
  if (widthEpochState.widthClass !== metrics.widthClass) {
    setWidthEpochState({
      widthClass: metrics.widthClass,
      epoch: widthEpochState.epoch + 1,
    });
  }
  const currentWidthEpoch =
    widthEpochState.widthClass === metrics.widthClass
      ? widthEpochState.epoch
      : widthEpochState.epoch + 1;

  const showPersistentSidebar = hasMachine && metrics.persistentSidebar;
  const showFloatingSidebar =
    hasMachine &&
    metrics.canToggleSidebar &&
    sidebarState !== null &&
    sidebarState.widthEpoch === currentWidthEpoch &&
    sidebarState.machineId === machineId;
  const showInspectorColumn =
    hasMachine && metrics.inspectorMode === "column" && activeInspector !== null;
  const showInspectorSheet =
    hasMachine && metrics.inspectorMode === "sheet" && activeInspector !== null && !hasActiveModal;

  const threadArchivedFilter = filterState.machineId === machineId ? filterState.archived : false;

  const activeCacheKey = activeInspector
    ? activeInspector.kind === "text"
      ? `${machineId}:${scopeId}:text:${activeInspector.thread}:${activeInspector.turn}:${JSON.stringify(activeInspector.source)}`
      : `${machineId}:${scopeId}:changes:${activeInspector.thread}:${activeInspector.turn}`
    : "";

  const sheetContent =
    showInspectorSheet && activeInspector
      ? { payload: activeInspector, cacheKey: activeCacheKey }
      : retainedSheet;

  if (sheetTransition.visible !== showInspectorSheet) {
    setSheetTransition({
      visible: showInspectorSheet,
      dismissing: !showInspectorSheet && sheetTransition.visible,
    });
  }
  const isDismissingSheet =
    !showInspectorSheet &&
    (retainedSheet !== null ||
      sheetTransition.dismissing ||
      (sheetTransition.visible && !showInspectorSheet));

  function ensureScopedInspectorCache() {
    if (
      inspectorCacheRef.current.machineId !== machineId ||
      inspectorCacheRef.current.scopeId !== scopeId
    ) {
      inspectorCacheRef.current = {
        machineId,
        scopeId,
        data: new Map(),
        scrollOffsets: new Map(),
      };
    }
    return inspectorCacheRef.current;
  }

  function openSidebar() {
    if (!metrics.canToggleSidebar || !hasMachine) return;
    Keyboard.dismiss();
    setSidebarState({ widthEpoch: currentWidthEpoch, machineId });
  }

  function closeSidebar() {
    setSidebarState(null);
  }

  function toggleSidebar() {
    if (showFloatingSidebar) closeSidebar();
    else openSidebar();
  }

  function setThreadArchivedFilter(archived: boolean) {
    setFilterState({ machineId, archived });
  }

  function getThreadListOffset(archived: boolean): number {
    if (listOffsetRef.current.machineId !== machineId) return 0;
    return listOffsetRef.current.offsets.get(archived) ?? 0;
  }

  function setThreadListOffset(archived: boolean, offset: number) {
    if (listOffsetRef.current.machineId !== machineId) {
      listOffsetRef.current = { machineId, offsets: new Map() };
    }
    listOffsetRef.current.offsets.set(archived, offset);
  }

  function getInspectorCache(key: string): unknown {
    if (
      inspectorCacheRef.current.machineId !== machineId ||
      inspectorCacheRef.current.scopeId !== scopeId
    ) {
      return undefined;
    }
    return inspectorCacheRef.current.data.get(key);
  }

  function setInspectorCache(key: string, value: unknown) {
    ensureScopedInspectorCache().data.set(key, value);
  }

  function getInspectorScrollOffset(key: string): number {
    if (
      inspectorCacheRef.current.machineId !== machineId ||
      inspectorCacheRef.current.scopeId !== scopeId
    ) {
      return 0;
    }
    return inspectorCacheRef.current.scrollOffsets.get(key) ?? 0;
  }

  function setInspectorScrollOffset(key: string, offset: number) {
    ensureScopedInspectorCache().scrollOffsets.set(key, offset);
  }

  function openInspector(payload: InspectorPayload) {
    if (machineId === null || selectedThreadId === null || payload.thread !== selectedThreadId) {
      return;
    }
    setSidebarState(null);
    pendingAfterSheetDismiss.current = null;
    setInspectorEntry({ scopeId, machineId, payload });
  }

  function closeInspector() {
    if (showInspectorSheet && activeInspector) {
      setRetainedSheet({ payload: activeInspector, cacheKey: activeCacheKey });
    }
    setInspectorEntry(null);
  }

  function closeInspectorAndRun(action: () => void) {
    setSidebarState(null);
    if (showInspectorSheet && activeInspector) {
      setRetainedSheet({ payload: activeInspector, cacheKey: activeCacheKey });
      pendingAfterSheetDismiss.current = action;
      setInspectorEntry(null);
      return;
    }
    if (isDismissingSheet) {
      pendingAfterSheetDismiss.current = action;
      setInspectorEntry(null);
      return;
    }
    setInspectorEntry(null);
    action();
  }

  function handleSheetDismiss() {
    setSheetTransition({ visible: false, dismissing: false });
    setRetainedSheet(null);
    const pending = pendingAfterSheetDismiss.current;
    pendingAfterSheetDismiss.current = null;
    pending?.();
  }

  const sidebarInsets = { ...insets, right: 0 };
  const mainInsets = hasActiveModal
    ? insets
    : {
        ...insets,
        left: showPersistentSidebar ? 0 : insets.left,
        right: showInspectorColumn ? 0 : insets.right,
      };
  const inspectorInsets = { ...insets, left: 0 };
  const sheetInsets = { top: 0, bottom: insets.bottom, left: insets.left, right: insets.right };

  return (
    <WorkspaceLayoutContext.Provider
      value={{
        metrics,
        selectedThreadId,
        sidebarOpen: showFloatingSidebar || showPersistentSidebar,
        openSidebar,
        closeSidebar,
        toggleSidebar,
        threadArchivedFilter,
        setThreadArchivedFilter,
        getThreadListOffset,
        setThreadListOffset,
        inspector: activeInspector,
        openInspector,
        closeInspector,
        closeInspectorAndRun,
        getInspectorCache,
        setInspectorCache,
        getInspectorScrollOffset,
        setInspectorScrollOffset,
      }}
    >
      <View style={[shellStyles.root, { backgroundColor: theme.bg.canvas }]}>
        {showPersistentSidebar ? (
          <SafeAreaInsetsContext.Provider key="sidebar-pane" value={sidebarInsets}>
            <View
              style={[
                shellStyles.sidebarPane,
                {
                  width: metrics.sidebarWidth + insets.left,
                  backgroundColor: theme.bg.canvas,
                  borderRightColor: theme.border.subtle,
                },
              ]}
            >
              {sidebar}
            </View>
          </SafeAreaInsetsContext.Provider>
        ) : null}

        <SafeAreaInsetsContext.Provider key="main-pane" value={mainInsets}>
          <View style={shellStyles.mainPane}>
            <View
              style={shellStyles.flex}
              accessibilityElementsHidden={showFloatingSidebar}
              importantForAccessibility={showFloatingSidebar ? "no-hide-descendants" : "auto"}
            >
              {children}
            </View>
            {showFloatingSidebar ? (
              <View
                style={shellStyles.overlayRoot}
                accessibilityViewIsModal
                onAccessibilityEscape={closeSidebar}
                pointerEvents="box-none"
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close sidebar"
                  onPress={closeSidebar}
                  style={[shellStyles.scrim, { backgroundColor: theme.bg.canvas }]}
                />
                <SafeAreaInsetsContext.Provider value={sidebarInsets}>
                  <View
                    style={[
                      shellStyles.floatingSidebar,
                      {
                        width: metrics.sidebarWidth + insets.left,
                        backgroundColor: theme.bg.canvas,
                        borderRightColor: theme.border.subtle,
                      },
                    ]}
                  >
                    {sidebar}
                  </View>
                </SafeAreaInsetsContext.Provider>
              </View>
            ) : null}
          </View>
        </SafeAreaInsetsContext.Provider>

        {showInspectorColumn && activeInspector ? (
          <SafeAreaInsetsContext.Provider key="inspector-pane" value={inspectorInsets}>
            <View
              style={[
                shellStyles.inspectorPane,
                {
                  width: metrics.inspectorWidth + insets.right,
                  backgroundColor: theme.bg.canvas,
                  borderLeftColor: theme.border.subtle,
                },
              ]}
            >
              <View
                style={[
                  shellStyles.inspectorHeader,
                  {
                    paddingTop: insets.top,
                    paddingRight: Math.max(6, insets.right),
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
              <View style={shellStyles.flex}>
                {renderInspector(activeInspector, activeCacheKey)}
              </View>
            </View>
          </SafeAreaInsetsContext.Provider>
        ) : null}
      </View>

      <Modal
        visible={showInspectorSheet}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeInspector}
        onDismiss={handleSheetDismiss}
      >
        {sheetContent ? (
          <SafeAreaInsetsContext.Provider value={sheetInsets}>
            <View style={[shellStyles.flex, { backgroundColor: theme.bg.canvas }]}>
              <View
                style={[
                  shellStyles.inspectorHeader,
                  {
                    paddingLeft: Math.max(16, insets.left),
                    paddingRight: Math.max(6, insets.right),
                    backgroundColor: theme.bg.surface,
                    borderBottomColor: theme.border.subtle,
                  },
                ]}
              >
                <Copy kind="label" numberOfLines={1} style={shellStyles.flex}>
                  {sheetContent.payload.title}
                </Copy>
                <IconButton
                  icon="xmark"
                  accessibilityLabel="Close inspector"
                  variant="plain"
                  onPress={closeInspector}
                />
              </View>
              <View style={shellStyles.flex}>
                {renderInspector(sheetContent.payload, sheetContent.cacheKey)}
              </View>
            </View>
          </SafeAreaInsetsContext.Provider>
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
