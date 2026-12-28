import { useEffect, useState } from "react";
import { ActivityIndicator, AppState, Linking, useColorScheme } from "react-native";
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
import { Client } from "@crowbar/client-runtime";
import { createAuth } from "../native/auth";
import { createCache } from "../native/cache";
import {
  ThemeContext,
  palettes,
  type Appearance,
  type AppearancePreference,
} from "../design/tokens";
import { useAppFonts } from "../design/useAppFonts";
import { SessionContext } from "../layout/session";
import { WorkspaceShell, useWorkspaceLayout } from "../layout/workspace";
import { InspectorView } from "../features/Inspector";
import { Pair, Settings } from "../features/Pair";
import { ThreadListContent, Threads, Thread } from "../features/Threads";
import { New, Options } from "../features/Options";
import { openNewThreadFromRoot, openSettingsFromRoot, selectThreadFromRoot } from "./navigation";
import { activeThreadFromState } from "./state";
import { baseHeaderOptions, modalRoute, pageRoute, sheetRoute } from "./routeOptions";
import type { Routes } from "./routes";

const Stack = createNativeStackNavigator<Routes>();

export function App() {
  const [client] = useState(() => new Client(createCache(), createAuth()));
  return <Workspace client={client} preferences={storage} />;
}

function SidebarPane({
  onSelectThread,
  onNewThread,
  onSettings,
}: {
  readonly onSelectThread: (id: string) => void;
  readonly onNewThread: () => void;
  readonly onSettings: () => void;
}) {
  const { selectedThreadId, closeSidebar, closeInspector, metrics } = useWorkspaceLayout();
  return (
    <ThreadListContent
      inSidebar
      selectedThreadId={selectedThreadId}
      onSelectThread={(id) => {
        closeSidebar();
        onSelectThread(id);
      }}
      onNewThread={() => {
        closeSidebar();
        if (metrics.inspectorMode === "sheet") closeInspector();
        onNewThread();
      }}
      onSettings={() => {
        closeSidebar();
        if (metrics.inspectorMode === "sheet") closeInspector();
        onSettings();
      }}
    />
  );
}

type WorkspaceProps = {
  client: Client;
  preferences?: typeof storage;
  initialAppearance?: Appearance;
  initialState?: InitialState;
};

export function Workspace({
  client,
  preferences,
  initialAppearance,
  initialState,
}: WorkspaceProps) {
  const fontsReady = useAppFonts();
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
  const [revision, setRevision] = useState(0);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(() =>
    activeThreadFromState(initialState),
  );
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

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- push Pair modal imperatively on incoming deep link once navigation mounts
  useEffect(() => {
    if (incoming && ready && machine && navigation.isReady()) {
      navigation.navigate("Pair");
    }
  }, [incoming, ready, machine, navigation]);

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

  function select(id: string | undefined) {
    if (id === undefined) preferences?.removeItemSync("machine");
    else preferences?.setItemSync("machine", id);
    setIncoming("");
    setReady(false);
    setSelected(id);
    setSelectedThreadId(null);
    setRevision((n) => n + 1);
  }
  function setAppearance(next: AppearancePreference) {
    preferences?.setItemSync("appearance", next);
    change(next);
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
  if (!fontsReady) return <ActivityIndicator />;
  return (
    <SafeAreaProvider>
      <ThemeContext.Provider value={tokens}>
        <SessionContext.Provider
          value={{
            client,
            machine,
            incoming,
            clearLink: () => setIncoming(""),
            select,
            appearance,
            setAppearance,
          }}
        >
          <StatusBar style={dark ? "light" : "dark"} />
          <WorkspaceShell
            selectedThreadId={selectedThreadId}
            hasMachine={Boolean(machine)}
            sidebar={
              machine ? (
                <SidebarPane
                  onSelectThread={(id) => selectThreadFromRoot(navigation, id)}
                  onNewThread={() => openNewThreadFromRoot(navigation)}
                  onSettings={() => openSettingsFromRoot(navigation)}
                />
              ) : null
            }
            renderInspector={(payload) => (machine ? <InspectorView payload={payload} /> : null)}
          >
            <NavigationContainer
              key={revision}
              initialState={revision === 0 ? initialState : undefined}
              ref={navigation}
              theme={theme}
              onReady={() => {
                setReady(true);
                setSelectedThreadId(activeThreadFromState(navigation.getRootState()));
              }}
              onStateChange={(state) => setSelectedThreadId(activeThreadFromState(state))}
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
                      options={sheetRoute({ title: "New thread" })}
                    />
                    <Stack.Screen
                      name="Options"
                      component={Options}
                      options={sheetRoute({ title: "Thread settings" })}
                    />
                    <Stack.Screen
                      name="Settings"
                      component={Settings}
                      options={sheetRoute({ title: "Settings" })}
                    />
                  </Stack.Group>
                )}
                <Stack.Screen
                  name="Pair"
                  component={Pair}
                  options={modalRoute({
                    title: "Pair a machine",
                    dismissible: Boolean(machine),
                  })}
                />
              </Stack.Navigator>
            </NavigationContainer>
          </WorkspaceShell>
        </SessionContext.Provider>
      </ThemeContext.Provider>
    </SafeAreaProvider>
  );
}
