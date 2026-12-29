import {
  CommonActions,
  StackActions,
  type NavigationContainerRefWithCurrent,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { Routes } from "./routes";
import {
  activeThreadFromState,
  isTopThread,
  resetToThreadRoutes,
  resetToThreadsRoot,
} from "./state";

type StackNav<Name extends keyof Routes> = NativeStackNavigationProp<Routes, Name>;
type RootNav = NavigationContainerRefWithCurrent<Routes>;

export function selectThread<Name extends keyof Routes>(
  navigation: StackNav<Name>,
  id: string,
): void {
  const top = navigation.getState().routes.at(-1);
  if (top?.name === "Thread") {
    const currentId = (top.params as Routes["Thread"] | undefined)?.id;
    if (currentId === id) return;
    navigation.replace("Thread", { id });
    return;
  }
  navigation.dispatch(StackActions.push("Thread", { id }));
}

export function selectThreadFromRoot(navigation: RootNav, id: string): void {
  if (!navigation.isReady()) return;
  const state = navigation.getRootState();
  const top = state?.routes.at(-1);
  if (top?.name === "Thread") {
    const currentId = (top.params as Routes["Thread"] | undefined)?.id;
    if (currentId === id) return;
    navigation.dispatch(StackActions.replace("Thread", { id }));
    return;
  }
  if (top?.name === "Threads") {
    navigation.dispatch(StackActions.push("Thread", { id }));
    return;
  }
  if (activeThreadFromState(state) === id && (state?.routes.length ?? 0) === 3) {
    navigation.dispatch(StackActions.pop(1));
    return;
  }
  navigation.dispatch(CommonActions.reset(resetToThreadRoutes(state?.routes, id)));
}

export function leaveThreadFromRoot(navigation: RootNav, id: string): void {
  if (!navigation.isReady()) return;
  const state = navigation.getRootState();
  if (!isTopThread(state, id)) return;
  navigation.dispatch(CommonActions.reset(resetToThreadsRoot(state?.routes)));
}

export function leaveThreadIfTop<Name extends keyof Routes>(
  navigation: StackNav<Name>,
  id: string,
  routeKey?: string,
): void {
  const state = navigation.getState();
  if (!isTopThread(state, id, routeKey)) return;
  navigation.dispatch(CommonActions.reset(resetToThreadsRoot(state.routes)));
}

export function replaceWithThread<Name extends keyof Routes>(
  navigation: StackNav<Name>,
  id: string,
): void {
  const state = navigation.getState();
  navigation.dispatch(CommonActions.reset(resetToThreadRoutes(state.routes, id)));
}

export function openNewThread<Name extends keyof Routes>(navigation: StackNav<Name>): void {
  navigation.navigate("New");
}

export function openNewThreadFromRoot(navigation: RootNav): void {
  if (navigation.isReady()) navigation.navigate("New");
}

export function openSettings<Name extends keyof Routes>(navigation: StackNav<Name>): void {
  navigation.navigate("Settings");
}

export function openSettingsFromRoot(navigation: RootNav): void {
  if (navigation.isReady()) navigation.navigate("Settings");
}

export function openPair<Name extends keyof Routes>(navigation: StackNav<Name>): void {
  navigation.navigate("Pair");
}
