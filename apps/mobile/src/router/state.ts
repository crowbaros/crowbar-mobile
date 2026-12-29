type RouteEntry = {
  readonly key?: string;
  readonly name?: string;
  readonly params?: unknown;
};

type RouteState = { readonly routes?: readonly RouteEntry[] } | undefined;

const MODAL_ROUTES = new Set(["New", "Settings", "Pair"]);

export function activeThreadFromState(state: RouteState): string | null {
  const routes = state?.routes;
  if (!routes) return null;
  for (let i = routes.length - 1; i >= 0; i--) {
    const entry = routes[i];
    if (entry?.name === "Thread") {
      const id = (entry.params as { readonly id?: unknown } | undefined)?.id;
      if (typeof id === "string" && id.length > 0) return id;
    }
  }
  return null;
}

export function hasModalRoute(state: RouteState): boolean {
  const routes = state?.routes;
  if (!routes) return false;
  return routes.some((entry) => typeof entry?.name === "string" && MODAL_ROUTES.has(entry.name));
}

type ResetRoute =
  | { readonly key?: string; readonly name: "Threads" }
  | { readonly name: "Thread"; readonly params: { readonly id: string } };

export function resetToThreadRoutes(
  routes: readonly RouteEntry[] | undefined,
  id: string,
): { index: number; routes: ResetRoute[] } {
  const existingThreads = routes?.find((entry) => entry.name === "Threads");
  const root: ResetRoute = existingThreads?.key
    ? { key: existingThreads.key, name: "Threads" }
    : { name: "Threads" };
  return {
    index: 1,
    routes: [root, { name: "Thread", params: { id } }],
  };
}

export function isTopThread(state: RouteState, id: string, routeKey?: string): boolean {
  const top = state?.routes?.at(-1);
  if (top?.name !== "Thread") return false;
  if (routeKey && top.key !== routeKey) return false;
  return (top.params as { readonly id?: unknown } | undefined)?.id === id;
}

export function resetToThreadsRoot(routes: readonly RouteEntry[] | undefined): {
  index: number;
  routes: ResetRoute[];
} {
  const existingThreads = routes?.find((entry) => entry.name === "Threads");
  const root: ResetRoute = existingThreads?.key
    ? { key: existingThreads.key, name: "Threads" }
    : { name: "Threads" };
  return {
    index: 0,
    routes: [root],
  };
}
