type RouteEntry = {
  readonly name?: string;
  readonly params?: unknown;
};

type RouteState = { readonly routes?: readonly RouteEntry[] } | undefined;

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
