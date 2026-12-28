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
import { useFonts } from "expo-font";
import { Manrope_400Regular } from "@expo-google-fonts/manrope/400Regular";
import { Manrope_600SemiBold } from "@expo-google-fonts/manrope/600SemiBold";
import { Manrope_700Bold } from "@expo-google-fonts/manrope/700Bold";
import { IBMPlexMono_400Regular } from "@expo-google-fonts/ibm-plex-mono/400Regular";
import { StatusBar } from "expo-status-bar";
import storage from "expo-sqlite/kv-store";
import { Client } from "@crowbar/client-runtime";
import { createAuth } from "../native/auth";
import { createCache } from "../native/cache";
import {
  ThemeContext,
  fonts,
  palettes,
  type Appearance,
  type AppearancePreference,
} from "../design/tokens";
import { SessionContext } from "../layout/session";
import { Pair, Settings } from "../features/Pair";
import { Threads, Thread } from "../features/Threads";
import { New, Options } from "../features/Options";
import type { Routes } from "./routes";

const Stack = createNativeStackNavigator<Routes>();

export function App() {
  const [client] = useState(() => new Client(createCache(), createAuth()));
  return <Workspace client={client} preferences={storage} />;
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
  const [loaded, error] = useFonts({
    Manrope_400Regular,
    Manrope_600SemiBold,
    Manrope_700Bold,
    IBMPlexMono_400Regular,
  });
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
  if (!loaded && !error) return <ActivityIndicator />;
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
          <NavigationContainer
            key={revision}
            initialState={revision === 0 ? initialState : undefined}
            ref={navigation}
            theme={theme}
            onReady={() => setReady(true)}
          >
            <Stack.Navigator
              screenOptions={{
                headerTitleStyle: {
                  fontFamily: fonts.bold,
                  color: tokens.text.primary,
                },
                headerTintColor: tokens.accent,
                headerShadowVisible: false,
                headerBackButtonDisplayMode: "minimal",
                headerStyle: { backgroundColor: tokens.bg.surface },
              }}
            >
              {machine && (
                <Stack.Group>
                  <Stack.Screen name="Threads" component={Threads} />
                  <Stack.Screen name="Thread" component={Thread} />
                  <Stack.Group screenOptions={{ presentation: "modal" }}>
                    <Stack.Screen name="New" component={New} options={{ title: "New thread" }} />
                    <Stack.Screen
                      name="Options"
                      component={Options}
                      options={{ title: "Thread settings" }}
                    />
                    <Stack.Screen name="Settings" component={Settings} />
                  </Stack.Group>
                </Stack.Group>
              )}
              <Stack.Screen
                name="Pair"
                component={Pair}
                options={{
                  title: "Pair a machine",
                  presentation: machine ? "modal" : "card",
                }}
              />
            </Stack.Navigator>
          </NavigationContainer>
        </SessionContext.Provider>
      </ThemeContext.Provider>
    </SafeAreaProvider>
  );
}
