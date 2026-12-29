import type { Routes } from "./routes";

type RouteEntry = {
  readonly key?: string;
  readonly name?: string;
  readonly params?: unknown;
};

type RouteState = { readonly routes?: readonly RouteEntry[] } | undefined;

const MODAL_ROUTES = new Set(["Settings", "Pair"]);

function threadId(entry: RouteEntry | undefined): string | null {
  if (entry?.name !== "Thread") return null;
  const id = (entry.params as { readonly id?: unknown } | undefined)?.id;
  return typeof id === "string" && id.length > 0 ? id : null;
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
  readonly next: string | null;
  readonly archiving?: string;
};

type ResetRoute = { readonly key?: string; readonly name: string; readonly params?: object };
type ResetState = { index: number; routes: ResetRoute[] };

function stateOf(routes: ResetRoute[]): ResetState {
  return { index: routes.length - 1, routes };
}

function rootRoute(routes: readonly RouteEntry[] | undefined, archiving?: string): ResetRoute {
  const root = routes?.find((entry) => entry.name === "Threads");
  // Kept until the snapshot confirms the archive, so nothing reopens that thread meanwhile.
  const pending = archiving ?? (root?.params as Routes["Threads"])?.archiving;
  return {
    ...(root?.key ? { key: root.key } : {}),
    name: "Threads",
    ...(pending ? { params: { archiving: pending } } : {}),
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
): ResetState {
  return stateOf([
    rootRoute(routes, archiving),
    { name: "Thread", params: auto ? { id, auto: true } : { id } },
  ]);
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
  const above = routes.slice(at + 1).filter(isNamed);
  if (above.length === 0 && next) return resetToThreadRoutes(routes, next, true, archiving);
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
  // New stays locked while its message is sending, so a reopened one is still that message.
  const at = routes.findIndex((entry) => entry.name === "New");
  if (at < 0) return null;
  const above = routes.slice(at + 1).filter(isNamed);
  return stateOf([rootRoute(routes), { name: "Thread", params: { id } }, ...above]);
}
