import type { MatchTarget } from "./match";
import type { Routes } from "./routes";

type RouteEntry = {
  readonly key?: string;
  readonly name?: string;
  readonly params?: unknown;
};

type RouteState = { readonly routes?: readonly RouteEntry[] } | undefined;

const MODAL_ROUTES = new Set(["Settings", "Pair", "Model", "Place", "Activity", "AddProject"]);

function threadId(entry: RouteEntry | undefined): string | null {
  if (entry?.name !== "Thread") return null;
  const id = (entry.params as { readonly id?: unknown } | undefined)?.id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

function isAbout({ params }: RouteEntry, id: string) {
  return (params as { readonly thread?: unknown } | undefined)?.thread === id;
}

export function activeThreadFromState(state: RouteState): string | null {
  const details = state?.routes?.filter(
    (entry) => entry.name === "New" || threadId(entry) !== null,
  );
  return threadId(details?.at(-1));
}

export function hasModalRoute(state: RouteState): boolean {
  const routes = state?.routes;
  if (!routes) return false;
  return routes.some((entry) => typeof entry?.name === "string" && MODAL_ROUTES.has(entry.name));
}

export type ThreadExit = {
  /** Threads to open instead, best first. */
  readonly next: readonly string[];
  readonly archiving?: string;
};

type ResetRoute = { readonly key?: string; readonly name: string; readonly params?: object };
type ResetState = { index: number; routes: ResetRoute[] };

function stateOf(routes: ResetRoute[]): ResetState {
  return { index: routes.length - 1, routes };
}

/** Archives the snapshot has yet to confirm, so nothing reopens those threads meanwhile. */
function pendingArchives(
  routes: readonly RouteEntry[] | undefined,
  archiving?: string,
): readonly string[] {
  const root = routes?.find((entry) => entry.name === "Threads");
  const pending = (root?.params as Routes["Threads"])?.archiving ?? [];
  return archiving && !pending.includes(archiving) ? [...pending, archiving] : pending;
}

function rootRoute(routes: readonly RouteEntry[] | undefined, archiving?: string): ResetRoute {
  const root = routes?.find((entry) => entry.name === "Threads");
  const pending = pendingArchives(routes, archiving);
  return {
    ...(root?.key ? { key: root.key } : {}),
    name: "Threads",
    ...(pending.length > 0 ? { params: { archiving: pending } } : {}),
  };
}

function isNamed(entry: RouteEntry): entry is ResetRoute {
  return entry.name !== undefined;
}

export function resetToThreadRoutes(
  routes: readonly RouteEntry[] | undefined,
  id: string,
  auto = false,
  archiving?: string,
  match?: MatchTarget,
): ResetState {
  const params = { id, ...(auto && { auto }), ...(match && { match }) };
  return stateOf([rootRoute(routes, archiving), { name: "Thread", params }]);
}

/** Never leaves a thread that has nothing to do with it below the one that is opened. */
export function resetToSelected(
  routes: readonly RouteEntry[] | undefined,
  id: string,
  match?: MatchTarget,
): ResetState {
  const at = routes?.findIndex((entry) => threadId(entry) === id) ?? -1;
  if (!routes || at < 0) return resetToThreadRoutes(routes, id, false, undefined, match);
  const kept = routes.slice(0, at).filter(isNamed);
  const { key, params } = routes[at]!;
  const { auto: _, ...rest } = params as Routes["Thread"];
  return stateOf([...kept, { key, name: "Thread", params: { ...rest, ...(match && { match }) } }]);
}

/**
 * Puts a delegate right above the thread `parentKey` that it stood beside, and below any sheet, which
 * can be about either of them.
 */
export function resetWithDelegate(
  routes: readonly RouteEntry[],
  parentKey: string,
  params: Routes["Thread"],
): ResetState | null {
  const at = routes.findIndex(({ key }) => key === parentKey);
  if (threadId(routes[at]) === null || threadId(routes[at + 1]) === params.id) return null;
  const all = routes.filter(isNamed);
  return stateOf([...all.slice(0, at + 1), { name: "Thread", params }, ...all.slice(at + 1)]);
}

/** Whether the route lies right on the thread `from`. That one can have been left from the sidebar. */
export function isAboveThread(routes: readonly RouteEntry[], key: string, from?: string): boolean {
  const at = routes.findIndex((entry) => entry.key === key);
  return from !== undefined && threadId(routes[at - 1]) === from;
}

/** Whether a thread is open on top of another one. */
export function hasDrilledIn(routes: readonly RouteEntry[]): boolean {
  return routes.filter((entry) => threadId(entry) !== null).length > 1;
}

export function resetAfterThread(
  routes: readonly RouteEntry[] | undefined,
  id: string,
  { next, archiving }: ThreadExit,
  routeKey: string,
): ResetState | null {
  if (!routes) return null;
  const at = routes.findIndex((entry) => threadId(entry) === id && entry.key === routeKey);
  if (at < 0) return null;
  // A sheet about the thread goes with it.
  const above = routes
    .slice(at + 1)
    .filter(isNamed)
    .filter((entry) => !isAbout(entry, id));
  // A delegate goes back to the thread that it was opened from.
  if (threadId(routes[at - 1]) !== null) {
    const below = routes.slice(1, at).filter(isNamed);
    return stateOf([rootRoute(routes, archiving), ...below, ...above]);
  }
  const pending = pendingArchives(routes, archiving);
  const open = next.find((candidate) => !pending.includes(candidate));
  if (above.length === 0 && open) return resetToThreadRoutes(routes, open, true, archiving);
  return stateOf([rootRoute(routes, archiving), ...above]);
}

export function threadRouteKey(
  routes: readonly RouteEntry[] | undefined,
  id: string,
): string | undefined {
  return routes?.find((entry) => threadId(entry) === id)?.key;
}

export function resetWithoutAuto(routes: readonly RouteEntry[]): ResetState | null {
  const kept = routes.filter(
    (entry) => !(entry.params as { readonly auto?: true } | undefined)?.auto,
  );
  return kept.length < routes.length ? stateOf(kept.filter(isNamed)) : null;
}

export function resetNewToThread(routes: readonly RouteEntry[], id: string): ResetState | null {
  // Until its message is sent, a New that was left and reopened still shows that message.
  const at = routes.findIndex((entry) => entry.name === "New");
  if (at < 0) return null;
  const above = routes.slice(at + 1).filter(isNamed);
  return stateOf([rootRoute(routes), { name: "Thread", params: { id } }, ...above]);
}
