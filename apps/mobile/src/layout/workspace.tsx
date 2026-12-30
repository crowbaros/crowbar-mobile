import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Keyboard, StyleSheet, View } from "react-native";
import { useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";
import { IconButton } from "../components/ui";
import { useTheme } from "../design/tokens";
import { leaveBeside, type Beside } from "./besideThread";
import { ImageViewerHost, imagesOf, MachineImages } from "./images";
import { createImageViewer, type Gallery } from "./imageViewer";
import { createInspectorStore } from "./inspectorStore";
import { useSession } from "./session";
import {
  InspectorSheet,
  PaneStack,
  supportsInspectorColumn,
  WorkspaceSplit,
  type PaneHeader,
} from "./split";
import {
  deriveWorkspaceMetrics,
  MIN_CONVERSATION_WIDTH,
  type WidthClass,
  type WorkspaceMetrics,
} from "./widthClass";

type InspectorContent = Beside & { readonly body: ReactNode; readonly actions: ReactNode };
type InspectorStore = ReturnType<typeof createInspectorStore<InspectorContent>>;

type WorkspaceLayoutValue = {
  readonly metrics: WorkspaceMetrics;
  /** `metrics.showSidebar` as it is now, for replies that outlive the render that asked. */
  readonly showsSidebarNow: () => boolean;
  readonly selectedThreadId: string | null;
  readonly sidebarOpen: boolean;
  readonly openSidebar: () => void;
  readonly closeSidebar: () => void;
  readonly toggleSidebar: () => void;
  readonly threadArchivedFilter: boolean;
  readonly setThreadArchivedFilter: (archived: boolean) => void;
  /** The one project the list shows on this device, or null for all of them. */
  readonly projectFocus: string | null;
  readonly setProjectFocus: (project: string | null) => void;
  readonly threadQuery: string;
  readonly setThreadQuery: (query: string) => void;
  readonly getThreadListOffset: (archived: boolean) => number;
  readonly setThreadListOffset: (archived: boolean, offset: number) => void;
  /**
   * `keep` marks an action, such as a pairing link, that a later one must not replace. `beside` leaves
   * a pane in the column open.
   */
  readonly closeInspectorAndRun: (
    action: () => void,
    options?: { readonly keep?: boolean; readonly beside?: boolean },
  ) => void;
  /** Whether the column has room for a conversation, whose list needs a width of its own. */
  readonly opensBeside: boolean;
  /** Call when a thread is archived or marked unread, which would read it at once if it stayed. */
  readonly leaveBeside: (thread: string) => void;
  readonly openImages: (gallery: Gallery) => void;
  readonly getInspectorScrollOffset: (key: string) => number | undefined;
  readonly setInspectorScrollOffset: (key: string, offset: number) => void;
};

const WorkspaceLayoutContext = createContext<WorkspaceLayoutValue | null>(null);
const InspectorStoreContext = createContext<InspectorStore | null>(null);

export function useWorkspaceLayout(): WorkspaceLayoutValue {
  const value = useContext(WorkspaceLayoutContext);
  if (!value) throw new Error("WorkspaceLayoutProvider missing");
  return value;
}

function useInspectorStore(): InspectorStore {
  const store = useContext(InspectorStoreContext);
  if (!store) throw new Error("WorkspaceLayoutProvider missing");
  return store;
}

/** A closing host keeps its content, which must not outlive or change the machine it reads. */
function MachineContent({
  machine,
  children,
}: {
  readonly machine: ReturnType<typeof useSession>["machine"];
  readonly children: ReactNode;
}) {
  const current = useSession().machine;
  return current !== undefined && current === machine ? children : null;
}

/**
 * Declares a screen's inspector pane. Render it once per screen and drive it with `open`. The shell
 * shows it in the trailing column or a form sheet, and calls `onClose` however it is dismissed.
 * `children` mount in the shell, so they can use session and workspace context but not navigation.
 * `actions` sit in the pane's navigation bar beside its close button.
 */
export function Inspector({
  open,
  title,
  thread,
  onClose,
  actions,
  children,
}: {
  readonly open: boolean;
  readonly title: string;
  /** The thread whose whole conversation `children` is. */
  readonly thread?: string;
  readonly onClose: () => void;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  const store = useInspectorStore();
  const { machine } = useSession();
  const owner = useId();

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- hand the declared pane to the native column or sheet that UIKit presents
  useLayoutEffect(() => {
    if (open) {
      const content = {
        thread,
        body: <MachineContent machine={machine}>{children}</MachineContent>,
        actions: actions ? <MachineContent machine={machine}>{actions}</MachineContent> : null,
      };
      store.publish({ owner, title, content, onClose });
    } else store.retract(owner);
  }, [store, owner, open, title, thread, machine, actions, children, onClose]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- dismiss the native pane when its screen unmounts
  useLayoutEffect(() => () => store.retract(owner), [store, owner]);

  return null;
}

const PaneOpenContext = createContext(true);

/** False while a pane that was closed slides out. It keeps its content, which nobody looks at any more. */
export const usePaneOpen = () => useContext(PaneOpenContext);

/** Only one host may mount the content, or a rotation would load it twice. */
function InspectorPaneHost({
  id,
  ownsContent,
}: {
  readonly id: string;
  readonly ownsContent: boolean;
}) {
  const store = useInspectorStore();
  const pane = useSyncExternalStore(store.subscribe, store.getShown);
  const open = useSyncExternalStore(store.subscribe, store.isOpen);
  return (
    <PaneStack
      id={id}
      header={{
        title: pane?.title ?? "",
        trailing: (
          <View style={shellStyles.actions}>
            {ownsContent ? pane?.content.actions : null}
            <IconButton
              icon="xmark"
              accessibilityLabel="Close inspector"
              variant="plain"
              onPress={store.close}
            />
          </View>
        ),
      }}
    >
      <PaneOpenContext.Provider value={open}>
        {ownsContent ? pane?.content.body : null}
      </PaneOpenContext.Provider>
    </PaneStack>
  );
}

const neverChanges = () => () => {};

function isFocusOver(machine: ReturnType<typeof useSession>["machine"], focus: string | null) {
  if (!machine || focus === null) return false;
  const { projects } = machine.getState().snapshot;
  return !projects.some(({ id, details }) => id === focus && details?.archived === false);
}

export function WorkspaceShell({
  machineId,
  scopeId,
  selectedThreadId,
  hasActiveModal,
  initialQuery = "",
  sidebar,
  sidebarHeader,
  children,
}: {
  readonly machineId: string | null;
  readonly scopeId: number;
  readonly selectedThreadId: string | null;
  readonly hasActiveModal: boolean;
  readonly initialQuery?: string;
  readonly sidebar: ReactNode;
  readonly sidebarHeader?: PaneHeader;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useSafeAreaFrame();
  const hasMachine = machineId !== null;
  const { machine } = useSession();
  const [imageViewer] = useState(createImageViewer);
  const viewingImages = useSyncExternalStore(imageViewer.subscribe, imageViewer.isPresented);
  const [inspectorStore] = useState(() => createInspectorStore<InspectorContent>());
  const columnOpen = useSyncExternalStore(inspectorStore.subscribe, inspectorStore.isColumnOpen);
  const sheetOpen = useSyncExternalStore(inspectorStore.subscribe, inspectorStore.isSheetOpen);
  const sheetGone = useSyncExternalStore(inspectorStore.subscribe, inspectorStore.isSheetGone);

  const [sidebarState, setSidebarState] = useState<{
    readonly widthEpoch: number;
    readonly machineId: string | null;
  } | null>(null);
  const [filterState, setFilterState] = useState<{
    readonly machineId: string | null;
    readonly archived: boolean;
  }>({ machineId, archived: false });
  const [focusState, setFocusState] = useState<{
    readonly machineId: string | null;
    readonly project: string | null;
  }>({ machineId, project: null });
  const [queryState, setQueryState] = useState<{
    readonly machineId: string | null;
    readonly query: string;
  }>({ machineId, query: initialQuery });

  const inspectorScrollRef = useRef<{
    machineId: string | null;
    scopeId: number;
    scrollOffsets: Map<string, number>;
  }>({
    machineId: null,
    scopeId: -1,
    scrollOffsets: new Map(),
  });
  const listOffsetRef = useRef<{ machineId: string | null; offsets: Map<boolean, number> }>({
    machineId: null,
    offsets: new Map(),
  });

  const metrics = deriveWorkspaceMetrics(width, height, insets.left + insets.right);
  const shownMetricsRef = useRef(metrics);
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- let host replies that outlive a render read the layout UIKit has since given the shell
  useLayoutEffect(() => {
    shownMetricsRef.current = metrics;
  }, [metrics]);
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
  const inspectorInColumn = metrics.inspectorMode === "column" && supportsInspectorColumn;
  const showInspectorColumn = columnOpen && inspectorInColumn;
  const sheetBlocked = hasActiveModal || viewingImages;
  const inspectorHost = inspectorInColumn ? "column" : sheetBlocked ? null : "sheet";

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tell the store that tracks UIKit's sheet and column which one this layout may use
  useLayoutEffect(() => {
    inspectorStore.setHost(inspectorHost);
  }, [inspectorStore, inspectorHost]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- take the native image viewer down, or cancel its opening, when the thread it shows is left, before UIKit can report that the way is free
  useLayoutEffect(() => imageViewer.close, [imageViewer, machine, scopeId]);

  const [inspectorHide, setInspectorHide] = useState<{ readonly width: number } | null>(null);
  const handledHideRef = useRef(inspectorHide);
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- UIKit also hides the column while a window resizes, before the new width arrives here, and that must not close the pane
  useLayoutEffect(() => {
    if (inspectorHide === null || handledHideRef.current === inspectorHide) return;
    handledHideRef.current = inspectorHide;
    if (showInspectorColumn && inspectorHide.width === metrics.width)
      inspectorStore.columnClosedByUser();
  }, [inspectorStore, inspectorHide, showInspectorColumn, metrics.width]);

  const threadArchivedFilter = filterState.machineId === machineId ? filterState.archived : false;
  const projectFocus = focusState.machineId === machineId ? focusState.project : null;
  const focusOver = useSyncExternalStore(machine?.subscribe ?? neverChanges, () =>
    isFocusOver(machine, projectFocus),
  );
  // For good, so that restoring the project later doesn't hide the others again.
  if (focusOver) setFocusState({ machineId, project: null });
  const threadQuery = queryState.machineId === machineId ? queryState.query : "";

  function ensureInspectorScroll() {
    if (
      inspectorScrollRef.current.machineId !== machineId ||
      inspectorScrollRef.current.scopeId !== scopeId
    ) {
      inspectorScrollRef.current = {
        machineId,
        scopeId,
        scrollOffsets: new Map(),
      };
    }
    return inspectorScrollRef.current;
  }

  function showsSidebarNow() {
    return shownMetricsRef.current.showSidebar;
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

  function setProjectFocus(project: string | null) {
    setFocusState({ machineId, project });
  }

  function setThreadQuery(query: string) {
    setQueryState({ machineId, query });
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

  function getInspectorScrollOffset(key: string): number | undefined {
    if (
      inspectorScrollRef.current.machineId !== machineId ||
      inspectorScrollRef.current.scopeId !== scopeId
    ) {
      return undefined;
    }
    return inspectorScrollRef.current.scrollOffsets.get(key);
  }

  function setInspectorScrollOffset(key: string, offset: number) {
    ensureInspectorScroll().scrollOffsets.set(key, offset);
  }

  function closeInspectorAndRun(
    action: () => void,
    options?: { readonly keep?: boolean; readonly beside?: boolean },
  ) {
    setSidebarState(null);
    imageViewer.closeAndRun(() => inspectorStore.closeAndRun(action, options));
  }

  function openImages(gallery: Gallery) {
    if (!machine) return;
    Keyboard.dismiss();
    setSidebarState(null);
    inspectorStore.closeAndRun(imageViewer.opening(imagesOf(machine), gallery), { beside: true });
  }

  function onSidebarVisibleChange(visible: boolean) {
    if (!metrics.canToggleSidebar) return;
    if (visible) openSidebar();
    else closeSidebar();
  }

  return (
    <WorkspaceLayoutContext.Provider
      value={{
        metrics,
        showsSidebarNow,
        selectedThreadId,
        sidebarOpen: showFloatingSidebar || showPersistentSidebar,
        openSidebar,
        closeSidebar,
        toggleSidebar,
        threadArchivedFilter,
        setThreadArchivedFilter,
        projectFocus,
        setProjectFocus,
        threadQuery,
        setThreadQuery,
        getThreadListOffset,
        setThreadListOffset,
        closeInspectorAndRun,
        opensBeside: inspectorInColumn && metrics.inspectorWidth >= MIN_CONVERSATION_WIDTH,
        leaveBeside: (thread) => leaveBeside(inspectorStore, thread),
        openImages,
        getInspectorScrollOffset,
        setInspectorScrollOffset,
      }}
    >
      <InspectorStoreContext.Provider value={inspectorStore}>
        <View style={[shellStyles.root, { backgroundColor: theme.bg.canvas }]}>
          <WorkspaceSplit
            metrics={metrics}
            sidebarVisible={showPersistentSidebar || showFloatingSidebar}
            sidebarSwipeEnabled={hasMachine && metrics.canToggleSidebar}
            inspectorVisible={showInspectorColumn}
            onSidebarVisibleChange={onSidebarVisibleChange}
            onInspectorWillAppear={inspectorStore.columnWillAppear}
            onInspectorHide={() => {
              if (inspectorStore.columnHidden()) setInspectorHide({ width: metrics.width });
            }}
            sidebar={
              metrics.showSidebar ? (
                <PaneStack id="sidebar" header={sidebarHeader}>
                  {sidebar}
                </PaneStack>
              ) : null
            }
            detail={children}
            inspector={
              inspectorInColumn ? (
                <InspectorPaneHost id="inspector-column" ownsContent={sheetGone} />
              ) : null
            }
          />
          <InspectorSheet
            open={sheetOpen}
            onWillAppear={inspectorStore.sheetWillAppear}
            onDismissed={inspectorStore.sheetDismissed}
            onNativeDismiss={inspectorStore.sheetDismissedByUser}
          >
            {sheetGone ? null : <InspectorPaneHost id="inspector-sheet" ownsContent />}
          </InspectorSheet>
          {machine && <MachineImages key={machineId} machine={machine} viewer={imageViewer} />}
          <ImageViewerHost viewer={imageViewer} />
        </View>
      </InspectorStoreContext.Provider>
    </WorkspaceLayoutContext.Provider>
  );
}

const shellStyles = StyleSheet.create({
  root: { flex: 1 },
  actions: { flexDirection: "row" },
});
