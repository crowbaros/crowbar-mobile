import {
  CommonActions,
  StackActions,
  type NavigationContainerRefWithCurrent,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { MatchTarget } from "./match";
import type { Routes } from "./routes";
import {
  activeThreadFromState,
  resetAfterThread,
  resetNewToThread,
  hasDrilledIn,
  resetToSelected,
  resetWithDelegate,
  resetToThreadRoutes,
  resetWithoutAuto,
  threadRouteKey,
  type ThreadExit,
} from "./state";

type StackNav<Name extends keyof Routes> = NativeStackNavigationProp<Routes, Name>;
type RootNav = NavigationContainerRefWithCurrent<Routes>;

function keepThread(source: string, match?: MatchTarget) {
  return { ...CommonActions.setParams({ auto: undefined, ...(match && { match }) }), source };
}

export function selectThread<Name extends keyof Routes>(
  navigation: StackNav<Name>,
  id: string,
  match?: MatchTarget,
): void {
  const state = navigation.getState();
  const params = { id, match };
  const top = state.routes.at(-1);
  if (hasDrilledIn(state.routes) && activeThreadFromState(state) !== id)
    return navigation.dispatch(CommonActions.reset(resetToSelected(state.routes, id, match)));
  if (top?.name === "Thread") {
    if (activeThreadFromState(state) === id) navigation.dispatch(keepThread(top.key, match));
    else navigation.replace("Thread", params);
    return;
  }
  navigation.dispatch(StackActions.push("Thread", params));
}

/** Opens a delegate on top of the thread that gave it its work, for somebody who is still there. */
export function drillIntoThread(
  navigation: StackNav<"Thread">,
  id: string,
  from: string,
  match?: MatchTarget,
): void {
  if (navigation.isFocused())
    navigation.dispatch(StackActions.push("Thread", { id, from, ...(match && { match }) }));
}

/** Moves a delegate from beside its parent to above it, also while a sheet is over both. */
export function moveAboveParent(
  navigation: StackNav<"Thread">,
  parentKey: string,
  delegate: Routes["Thread"],
): void {
  const next = resetWithDelegate(navigation.getState().routes, parentKey, delegate);
  if (next) navigation.dispatch(CommonActions.reset(next));
}

export function selectThreadFromRoot(navigation: RootNav, id: string, match?: MatchTarget): void {
  if (!navigation.isReady()) return;
  const params = { id, match };
  const state = navigation.getRootState();
  const routes = state?.routes ?? [];
  const top = routes.at(-1);
  if (hasDrilledIn(routes) && activeThreadFromState(state) !== id)
    return navigation.dispatch(CommonActions.reset(resetToSelected(routes, id, match)));
  if (top?.name === "Thread") {
    if (activeThreadFromState(state) === id) navigation.dispatch(keepThread(top.key, match));
    else navigation.dispatch(StackActions.replace("Thread", params));
    return;
  }
  if (top?.name === "Threads") {
    navigation.dispatch(StackActions.push("Thread", params));
    return;
  }
  const below = routes.slice(0, -1);
  if (below.length === 2 && activeThreadFromState({ routes: below }) === id) {
    navigation.dispatch(keepThread(below[1]!.key, match));
    navigation.dispatch(StackActions.pop(1));
    return;
  }
  navigation.dispatch(CommonActions.reset(resetToSelected(routes, id, match)));
}

/** An open thread stays when the window narrows, also one that the app had opened by itself. */
export function keepThreadFromRoot(navigation: RootNav): void {
  const top = navigation.isReady() ? navigation.getRootState()?.routes.at(-1) : undefined;
  if (top?.name === "Thread") navigation.dispatch(keepThread(top.key));
}

/** Opens a fork for somebody who is still on the screen where they asked for it, and says whether it did. */
export function openForkFrom(
  navigation: StackNav<"Thread"> | StackNav<"Threads">,
  fork: string,
  /** Such as closing what lies over the screen first. */
  then: (open: () => void) => void = (open) => open(),
): boolean {
  if (!navigation.isFocused()) return false;
  then(() => selectThread(navigation as StackNav<keyof Routes>, fork));
  return true;
}

/** The same from beside the navigator. Call before the fork is asked for. */
export function forkOpenerFromRoot(navigation: RootNav) {
  const top = () =>
    navigation.isReady() ? navigation.getRootState()?.routes.at(-1)?.key : undefined;
  const asked = top();
  return (fork: string): boolean => {
    if (asked === undefined || top() !== asked) return false;
    selectThreadFromRoot(navigation, fork);
    return true;
  };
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

export function openPlaceSheet(navigation: StackNav<"New">): void {
  navigation.navigate("Place");
}

export function openActivity(navigation: StackNav<"Thread">, thread: string): void {
  navigation.navigate("Activity", { thread });
}

export function openPair<Name extends keyof Routes>(navigation: StackNav<Name>): void {
  navigation.navigate("Pair");
}

export function openAddProject(navigation: StackNav<"Threads">): void {
  navigation.navigate("AddProject");
}

export function openAddProjectFromRoot(navigation: RootNav): void {
  if (navigation.isReady()) navigation.navigate("AddProject");
}
