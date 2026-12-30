import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Appearance as NativeAppearance,
  AppState,
  Linking,
  useColorScheme,
  View,
} from "react-native";
import {
  NavigationContainer,
  useNavigationContainerRef,
  DefaultTheme,
  DarkTheme,
  type InitialState,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import storage from "expo-sqlite/kv-store";
import { Client, hasDraft } from "@crowbar/client-runtime";
import type { SearchMatch } from "@crowbar/contracts";
import { createAttachmentFiles } from "../native/attachments";
import { createAuth } from "../native/auth";
import { createCache } from "../native/cache";
import {
  ThemeContext,
  palettes,
  type Appearance,
  type AppearancePreference,
} from "../design/tokens";
import { IconButton, styles } from "../components/ui";
import { ConnectionTitle, SessionProvider, useAccess, useMachineValue } from "../layout/session";
import { PaneInsets } from "../layout/split";
import { WorkspaceShell, useWorkspaceLayout } from "../layout/workspace";
import { Pair, Settings } from "../features/Pair";
import { SidebarSearch, ThreadListContent } from "../features/ThreadList";
import { Threads, Thread } from "../features/Threads";
import { useThreadExit } from "../features/autoSelect";
import { New } from "../features/NewThread";
import { AddProjectSheet } from "../features/AddProjectSheet";
import { useStartThread } from "../features/useStartThread";
import { ActivitySheet } from "../features/ActivitySheet";
import { ModelSheet } from "../features/ModelSheet";
import { PlaceSheet } from "../features/PlaceSheet";
import { DisclosureProvider } from "../features/disclosures";
import { ProjectInspector } from "../features/ProjectInspector";
import { ProjectPaneProvider } from "../features/projectPane";
import {
  forkOpenerFromRoot,
  keepThreadFromRoot,
  leaveThreadFromRoot,
  openAddProjectFromRoot,
  openNewThreadFromRoot,
  openSettingsFromRoot,
  openThreadKey,
  selectThreadFromRoot,
} from "./navigation";
import { matchTarget } from "./match";
import { baseHeaderOptions, modalRoute, pageRoute, sheetRoute } from "./routeOptions";
import type { Routes } from "./routes";
import { activeThreadFromState, hasModalRoute, type ThreadExit } from "./state";

const Stack = createNativeStackNavigator<Routes>();

export function App() {
  const [client] = useState(() => new Client(createCache(), createAuth(), createAttachmentFiles()));
  return <Workspace client={client} preferences={storage} />;
}

function SidebarPane({
  onSelectThread,
  onSelectMatch,
  forkOpener,
  onKeepThread,
  onLeaveThread,
  onNewThread,
  onAddProject,
}: {
  readonly onSelectThread: (id: string, turn?: string) => void;
  readonly onSelectMatch: (match: SearchMatch) => void;
  readonly forkOpener: () => (fork: string) => boolean;
  readonly onKeepThread: () => void;
  readonly onLeaveThread: (id: string) => (exit: ThreadExit | null) => void;
  readonly onNewThread: () => void;
  readonly onAddProject: () => void;
}) {
  const { selectedThreadId, closeSidebar, closeInspectorAndRun, leaveBeside } =
    useWorkspaceLayout();
  const threadExit = useThreadExit();
  return (
    <ThreadListContent
      inSidebar
      selectedThreadId={selectedThreadId}
      onSelectThread={(id, turn) => {
        closeSidebar();
        onSelectThread(id, turn);
      }}
      onSelectMatch={(match) => {
        closeSidebar();
        onSelectMatch(match);
      }}
      forkOpener={() => {
        const open = forkOpener();
        return (fork) => {
          const opened = open(fork);
          if (opened) closeSidebar();
          return opened;
        };
      }}
      onKeepThread={onKeepThread}
      onLeaveThread={(id, reason) => {
        const leave = onLeaveThread(id);
        return () => {
          leaveBeside(id);
          leave(threadExit(id, reason));
        };
      }}
      onNewThread={() => closeInspectorAndRun(onNewThread)}
      onAddProject={() => closeInspectorAndRun(onAddProject)}
    />
  );
}

function useCanStartThread() {
  const { operate, transport } = useAccess();
  return operate && transport !== "revoked";
}

function SidebarTitle({ onSettings }: { readonly onSettings: () => void }) {
  const canStartThread = useCanStartThread();
  const { closeInspectorAndRun } = useWorkspaceLayout();
  return (
    <ConnectionTitle
      title="Threads"
      align="leading"
      barButtons={canStartThread ? 2 : 1}
      onSettings={() => closeInspectorAndRun(onSettings)}
    />
  );
}

function SidebarActions({
  onNewThread,
  onSettings,
}: {
  readonly onNewThread: () => void;
  readonly onSettings: () => void;
}) {
  const drafted = useMachineValue((state) => hasDraft(state.drafts, "new"));
  const canStartThread = useCanStartThread();
  const { closeInspectorAndRun } = useWorkspaceLayout();
  const startThread = useStartThread(() => closeInspectorAndRun(onNewThread));
  return (
    <View style={[styles.row, { gap: 0, flexWrap: "nowrap" }]}>
      {canStartThread && (
        <IconButton
          icon="square.and.pencil"
          accessibilityLabel={drafted ? "Continue new thread" : "New thread"}
          variant="plain"
          onPress={startThread}
        />
      )}
      <IconButton
        icon="gearshape"
        accessibilityLabel="Settings"
        variant="plain"
        onPress={() => closeInspectorAndRun(onSettings)}
      />
    </View>
  );
}

function IncomingPairCoordinator({
  incoming,
  ready,
  hasMachine,
  openPairRoute,
}: {
  readonly incoming: string;
  readonly ready: boolean;
  readonly hasMachine: boolean;
  readonly openPairRoute: () => void;
}) {
  const { closeInspectorAndRun } = useWorkspaceLayout();
  const handledIncomingRef = useRef("");

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- dismiss any open inspector sheet before presenting Pair modal once per incoming deep link
  useEffect(() => {
    if (!incoming) {
      handledIncomingRef.current = "";
      return;
    }
    if (ready && hasMachine && handledIncomingRef.current !== incoming) {
      handledIncomingRef.current = incoming;
      closeInspectorAndRun(openPairRoute, { keep: true });
    }
  }, [incoming, ready, hasMachine, closeInspectorAndRun, openPairRoute]);

  return null;
}

/** What panes and transcript rows must not lose when they are mounted anew. */
function PaneMemory({
  thread,
  covered,
  children,
}: {
  readonly thread: string | null;
  readonly covered: boolean;
  readonly children: ReactNode;
}) {
  return (
    <DisclosureProvider openThread={covered ? null : thread}>
      <ProjectPaneProvider openThread={thread}>{children}</ProjectPaneProvider>
    </DisclosureProvider>
  );
}

type WorkspaceProps = {
  client: Client;
  preferences?: typeof storage;
  initialAppearance?: Appearance;
  initialState?: InitialState;
  initialQuery?: string;
};

export function Workspace({
  client,
  preferences,
  initialAppearance,
  initialState,
  initialQuery,
}: WorkspaceProps) {
  const [selected, setSelected] = useState<string | undefined>(() => {
    const previous = preferences?.getItemSync("machine");
    const machines = client.list();
    return machines.find((m) => m.id === previous)?.id ?? machines[0]?.id;
  });
  const scheme = useColorScheme();
  const [appearance, change] = useState<AppearancePreference>(() => {
    const saved = initialAppearance ?? preferences?.getItemSync("appearance");
    return saved === "Dark" || saved === "Light" || saved === "System" ? saved : "System";
  });
  const [streamHaptics, changeStreamHaptics] = useState(
    () => preferences?.getItemSync("stream-haptics") === "on",
  );
  const [returnSends, changeReturnSends] = useState(
    () => preferences?.getItemSync("return-sends") === "on",
  );
  const [revision, setRevision] = useState(0);
  const [navState, setNavState] = useState(() => ({
    threadId: activeThreadFromState(initialState),
    hasModal: hasModalRoute(initialState),
    scopeId: 0,
  }));
  const machine = selected ? client.machine(selected) : undefined;
  const navigation = useNavigationContainerRef<Routes>();
  const [incoming, setIncoming] = useState("");
  const [ready, setReady] = useState(false);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- subscribe to external OS deep-link events
  useEffect(() => {
    if (!preferences) return;
    function handle(url: string | null | undefined) {
      if (url && /^crowbar(?:-dev)?:\/\/pair\?/.test(url)) setIncoming(url);
    }
    void Linking.getInitialURL()
      .then(handle)
      .catch(() => {});
    const links = Linking.addEventListener("url", (event) => handle(event.url));
    return () => links.remove();
  }, [preferences]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- bind MachineClient lifecycle to mount and OS AppState transitions
  useEffect(() => {
    machine?.start();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") machine?.resume();
      else machine?.flush();
    });
    return () => {
      subscription.remove();
      machine?.stop();
    };
  }, [machine]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- give UIKit chrome (search toolbar, refresh spinner, alerts) the app's chosen appearance
  useEffect(() => {
    NativeAppearance.setColorScheme(
      appearance === "System" ? "unspecified" : appearance === "Dark" ? "dark" : "light",
    );
  }, [appearance]);

  function syncNavState(state: Parameters<typeof activeThreadFromState>[0]) {
    const nextThread = activeThreadFromState(state);
    const nextModal = hasModalRoute(state);
    setNavState((prev) =>
      prev.threadId === nextThread && prev.hasModal === nextModal
        ? prev
        : {
            threadId: nextThread,
            hasModal: nextModal,
            scopeId: prev.threadId === nextThread ? prev.scopeId : prev.scopeId + 1,
          },
    );
  }

  function select(id: string | undefined) {
    if (id === undefined) preferences?.removeItemSync("machine");
    else preferences?.setItemSync("machine", id);
    setIncoming("");
    setReady(false);
    setSelected(id);
    setNavState((prev) => ({ threadId: null, hasModal: false, scopeId: prev.scopeId + 1 }));
    setRevision((n) => n + 1);
  }
  function setAppearance(next: AppearancePreference) {
    preferences?.setItemSync("appearance", next);
    change(next);
  }
  function setStreamHaptics(on: boolean) {
    preferences?.setItemSync("stream-haptics", on ? "on" : "off");
    changeStreamHaptics(on);
  }
  function setReturnSends(on: boolean) {
    preferences?.setItemSync("return-sends", on ? "on" : "off");
    changeReturnSends(on);
  }
  const resolved: Appearance =
    appearance === "System" ? (scheme === "light" ? "Light" : "Dark") : appearance;
  const dark = resolved === "Dark";
  const tokens = palettes[resolved];
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: {
      ...base.colors,
      primary: tokens.accent,
      background: tokens.bg.canvas,
      card: tokens.bg.surface,
      text: tokens.text.primary,
      border: tokens.border.subtle,
    },
  };
  return (
    <SafeAreaProvider>
      <ThemeContext.Provider value={tokens}>
        <SessionProvider
          value={{
            client,
            machine,
            incoming,
            clearLink: () => setIncoming(""),
            select,
            appearance,
            setAppearance,
            streamHaptics,
            setStreamHaptics,
            returnSends,
            setReturnSends,
          }}
        >
          <StatusBar style={dark ? "light" : "dark"} />
          <PaneMemory thread={navState.threadId} covered={navState.hasModal}>
            <WorkspaceShell
              machineId={selected ?? null}
              scopeId={navState.scopeId}
              selectedThreadId={navState.threadId}
              hasActiveModal={navState.hasModal}
              initialQuery={initialQuery}
              sidebar={
                machine ? (
                  <SidebarPane
                    onSelectThread={(id, turn) =>
                      selectThreadFromRoot(navigation, id, turn ? matchTarget(turn) : undefined)
                    }
                    onSelectMatch={(match) =>
                      selectThreadFromRoot(navigation, match.thread, matchTarget(match.turn, match))
                    }
                    forkOpener={() => forkOpenerFromRoot(navigation)}
                    onKeepThread={() => keepThreadFromRoot(navigation)}
                    onLeaveThread={(id) => {
                      const key = openThreadKey(navigation, id);
                      return (exit) => leaveThreadFromRoot(navigation, id, key, exit);
                    }}
                    onNewThread={() => openNewThreadFromRoot(navigation)}
                    onAddProject={() => openAddProjectFromRoot(navigation)}
                  />
                ) : null
              }
              sidebarHeader={
                machine && {
                  title: "Threads",
                  titleView: <SidebarTitle onSettings={() => openSettingsFromRoot(navigation)} />,
                  trailing: (
                    <SidebarActions
                      onNewThread={() => openNewThreadFromRoot(navigation)}
                      onSettings={() => openSettingsFromRoot(navigation)}
                    />
                  ),
                  search: <SidebarSearch />,
                }
              }
            >
              <IncomingPairCoordinator
                incoming={incoming}
                ready={ready}
                hasMachine={Boolean(machine)}
                openPairRoute={() => {
                  if (navigation.isReady()) navigation.navigate("Pair");
                }}
              />
              {machine && (
                <ProjectInspector
                  onOpenThread={(id, turn) =>
                    selectThreadFromRoot(navigation, id, matchTarget(turn))
                  }
                />
              )}
              <NavigationContainer
                key={revision}
                initialState={revision === 0 ? initialState : undefined}
                ref={navigation}
                theme={theme}
                onReady={() => {
                  setReady(true);
                  syncNavState(navigation.getRootState());
                }}
                onStateChange={(state) => syncNavState(state)}
              >
                <Stack.Navigator screenOptions={baseHeaderOptions(tokens)}>
                  {machine && (
                    <Stack.Group>
                      <Stack.Screen
                        name="Threads"
                        component={Threads}
                        options={pageRoute({ root: true })}
                      />
                      <Stack.Screen name="Thread" component={Thread} options={pageRoute()} />
                      <Stack.Screen
                        name="New"
                        component={New}
                        options={pageRoute({ title: "New thread" })}
                      />
                      <Stack.Screen
                        name="Settings"
                        component={Settings}
                        layout={({ children }) => <PaneInsets>{children}</PaneInsets>}
                        options={sheetRoute({ title: "Settings" })}
                      />
                      <Stack.Screen
                        name="Model"
                        component={ModelSheet}
                        layout={({ children }) => <PaneInsets>{children}</PaneInsets>}
                        options={({ navigation: sheet }) => ({
                          ...sheetRoute({ title: "Model and access", detents: [0.7, 1] }),
                          headerRight: () => (
                            <IconButton
                              icon="checkmark"
                              accessibilityLabel="Done"
                              inSheet
                              onPress={() => sheet.goBack()}
                            />
                          ),
                        })}
                      />
                      <Stack.Screen
                        name="Place"
                        component={PlaceSheet}
                        layout={({ children }) => <PaneInsets>{children}</PaneInsets>}
                        options={({ navigation: sheet }) => ({
                          ...sheetRoute({ title: "Where to work", detents: [0.7, 1] }),
                          headerRight: () => (
                            <IconButton
                              icon="checkmark"
                              accessibilityLabel="Done"
                              inSheet
                              onPress={() => sheet.goBack()}
                            />
                          ),
                        })}
                      />
                      <Stack.Screen
                        name="Activity"
                        component={ActivitySheet}
                        layout={({ children }) => <PaneInsets>{children}</PaneInsets>}
                        options={({ navigation: sheet }) => ({
                          ...sheetRoute({ title: "Activity", detents: [0.7, 1] }),
                          headerRight: () => (
                            <IconButton
                              icon="checkmark"
                              accessibilityLabel="Done"
                              inSheet
                              onPress={() => sheet.goBack()}
                            />
                          ),
                        })}
                      />
                      <Stack.Screen
                        name="AddProject"
                        component={AddProjectSheet}
                        layout={({ children }) => <PaneInsets>{children}</PaneInsets>}
                        options={({ navigation: sheet }) => ({
                          ...sheetRoute({ title: "Add project", detents: [0.7, 1] }),
                          headerRight: () => (
                            <IconButton
                              icon="xmark"
                              accessibilityLabel="Close"
                              inSheet
                              onPress={() => sheet.goBack()}
                            />
                          ),
                        })}
                      />
                    </Stack.Group>
                  )}
                  <Stack.Screen
                    name="Pair"
                    component={Pair}
                    layout={({ children }) => <PaneInsets>{children}</PaneInsets>}
                    options={modalRoute({
                      title: "Pair a machine",
                      dismissible: Boolean(machine),
                    })}
                  />
                </Stack.Navigator>
              </NavigationContainer>
            </WorkspaceShell>
          </PaneMemory>
        </SessionProvider>
      </ThemeContext.Provider>
    </SafeAreaProvider>
  );
}
