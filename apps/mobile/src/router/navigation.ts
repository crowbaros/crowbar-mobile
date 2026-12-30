import {
  CommonActions,
  StackActions,
  type NavigationContainerRefWithCurrent,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { Routes } from "./routes";
import {
  activeThreadFromState,
  resetAfterThread,
  resetNewToThread,
  resetToThreadRoutes,
  resetWithoutAuto,
  threadRouteKey,
  type ThreadExit,
} from "./state";

type StackNav<Name extends keyof Routes> = NativeStackNavigationProp<Routes, Name>;
type RootNav = NavigationContainerRefWithCurrent<Routes>;

function keepThread(source: string) {
  return { ...CommonActions.setParams({ auto: undefined }), source };
}

export function selectThread<Name extends keyof Routes>(
  navigation: StackNav<Name>,
  id: string,
): void {
  const state = navigation.getState();
  const top = state.routes.at(-1);
  if (top?.name === "Thread") {
    if (activeThreadFromState(state) === id) navigation.dispatch(keepThread(top.key));
    else navigation.replace("Thread", { id });
    return;
  }
  navigation.dispatch(StackActions.push("Thread", { id }));
}

export function selectThreadFromRoot(navigation: RootNav, id: string): void {
  if (!navigation.isReady()) return;
  const state = navigation.getRootState();
  const routes = state?.routes ?? [];
  const top = routes.at(-1);
  if (top?.name === "Thread") {
    if (activeThreadFromState(state) === id) navigation.dispatch(keepThread(top.key));
    else navigation.dispatch(StackActions.replace("Thread", { id }));
    return;
  }
  if (top?.name === "Threads") {
    navigation.dispatch(StackActions.push("Thread", { id }));
    return;
  }
  const below = routes.slice(0, -1);
  if (below.length === 2 && activeThreadFromState({ routes: below }) === id) {
    navigation.dispatch(keepThread(below[1]!.key));
    navigation.dispatch(StackActions.pop(1));
    return;
  }
  navigation.dispatch(CommonActions.reset(resetToThreadRoutes(routes, id)));
}

export function autoSelectThread(navigation: StackNav<"Threads">, id: string): void {
  const { routes } = navigation.getState();
  if (routes.length !== 1) return;
  navigation.dispatch(CommonActions.reset(resetToThreadRoutes(routes, id, true)));
}

export function closeAutoThread(navigation: StackNav<"Threads">): void {
  const next = resetWithoutAuto(navigation.getState().routes);
  if (next) navigation.dispatch(CommonActions.reset(next));
}

export function openThreadKey(navigation: RootNav, id: string): string | undefined {
  return navigation.isReady() ? threadRouteKey(navigation.getRootState()?.routes, id) : undefined;
}

export function leaveThreadFromRoot(
  navigation: RootNav,
  id: string,
  routeKey: string | undefined,
  exit: ThreadExit | null,
): void {
  if (!routeKey || !exit || !navigation.isReady()) return;
  const next = resetAfterThread(navigation.getRootState()?.routes, id, exit, routeKey);
  if (next) navigation.dispatch(CommonActions.reset(next));
}

export function leaveThread(
  navigation: StackNav<"Thread">,
  id: string,
  routeKey: string,
  exit: ThreadExit | null,
): void {
  if (!exit) return;
  const next = resetAfterThread(navigation.getState().routes, id, exit, routeKey);
  if (next) navigation.dispatch(CommonActions.reset(next));
}

export function replaceNewWithThread(navigation: StackNav<"New">, id: string): void {
  const next = resetNewToThread(navigation.getState().routes, id);
  if (next) navigation.dispatch(CommonActions.reset(next));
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

export function openModelSheet<Name extends "Thread" | "New">(
  navigation: StackNav<Name>,
  thread: string | null,
): void {
  navigation.navigate("Model", { thread });
}

export function openActivity(navigation: StackNav<"Thread">, thread: string): void {
  navigation.navigate("Activity", { thread });
}

export function openPair<Name extends keyof Routes>(navigation: StackNav<Name>): void {
  navigation.navigate("Pair");
}
