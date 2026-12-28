import type { Appearance } from "../design/theme";
import type { Routes } from "../router/routes";

export const scenes = [
  "threads",
  "thread",
  "stream",
  "permission",
  "question",
  "private",
  "desktop",
  "composer",
  "offline",
  "reconnecting",
  "error",
  "read-only",
  "empty",
  "new",
  "settings",
  "options",
  "pair",
] as const;

export type Scene = (typeof scenes)[number];
export type PreviewSpec = { scene: Scene; appearance: Appearance };

export function previewSpec(url: string): PreviewSpec | undefined {
  const match =
    /^crowbar-dev:\/\/preview\/([a-z-]+)(?:\/(light|dark|paper))?\/?$/.exec(
      url,
    );
  if (!match) return;
  const scene = scenes.find((name) => name === match[1]);
  if (!scene) return;
  const appearance =
    match[2] === "dark" ? "Dark" : match[2] === "paper" ? "Paper" : "Light";
  return { scene, appearance };
}

type Route = {
  [K in keyof Routes]: Routes[K] extends undefined
    ? { name: K }
    : { name: K; params: Routes[K] };
}[keyof Routes];

export function previewRoutes(scene: Scene): Route[] {
  const list: Route = { name: "Threads" };
  const thread = (id: string): Route => ({ name: "Thread", params: { id } });
  switch (scene) {
    case "pair":
      return [{ name: "Pair" }];
    case "settings":
      return [list, { name: "Settings" }];
    case "new":
      return [list, { name: "New" }];
    case "options":
      return [
        list,
        thread("thread"),
        { name: "Options", params: { id: "thread" } },
      ];
    case "composer":
    case "offline":
    case "read-only":
      return [list, thread("thread")];
    case "thread":
    case "stream":
    case "permission":
    case "question":
    case "private":
    case "desktop":
      return [list, thread(scene)];
    default:
      return [list];
  }
}
