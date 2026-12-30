import type { Appearance } from "../design/tokens";
import { matchTarget } from "../router/match";
import type { Routes } from "../router/routes";

export const scenes = [
  "threads",
  "projects",
  "projects-archived",
  "add-project",
  "thread",
  "stream",
  "markdown",
  "markdown-stream",
  "work",
  "images",
  "attachments",
  "quotes",
  "long-message",
  "outcomes",
  "timeline",
  "compacting",
  "thread-marks",
  "queued",
  "commands",
  "changes",
  "changes-long",
  "failure",
  "failure-read-only",
  "interrupted",
  "busy",
  "background",
  "background-held",
  "thread-actions",
  "fork",
  "closing",
  "project-actions",
  "project-notes",
  "activity",
  "delegates",
  "delegate",
  "waits",
  "full-access",
  "permission",
  "question",
  "private",
  "desktop",
  "prompts",
  "questions",
  "approval",
  "private-retry",
  "composer",
  "search",
  "search-match",
  "model",
  "offline",
  "reconnecting",
  "error",
  "read-only",
  "empty",
  "new",
  "new-place",
  "place",
  "settings",
  "pair",
  "catalog",
] as const;

export type Scene = (typeof scenes)[number];
export type PreviewSpec = {
  scene: Scene;
  appearance: Appearance;
  /** For a capture: a running turn says half of its text and stays there, and `reconnecting` gets no answer. */
  held?: true;
};

export function previewSpec(url: string): PreviewSpec | undefined {
  const match = /^crowbar-dev:\/\/preview\/([a-z-]+)(?:\/(light|dark)(\/held)?)?\/?$/.exec(url);
  if (!match) return;
  const scene = scenes.find((name) => name === match[1]);
  if (!scene) return;
  const appearance: Appearance = match[2] === "dark" ? "Dark" : "Light";
  return { scene, appearance, ...(match[3] && { held: true as const }) };
}

type Route = {
  [K in keyof Routes]: undefined extends Routes[K] ? { name: K } : { name: K; params: Routes[K] };
}[keyof Routes];

/** What has been typed into the thread list's search. */
export function previewQuery(scene: Scene) {
  if (scene === "search") return "timetable";
  return scene === "search-match" ? "snow" : "";
}

export function previewRoutes(scene: Scene): Route[] {
  const list: Route = { name: "Threads" };
  const thread = (id: string): Route => ({ name: "Thread", params: { id } });
  switch (scene) {
    case "pair":
      return [{ name: "Pair" }];
    case "settings":
      return [list, { name: "Settings" }];
    case "add-project":
      return [list, { name: "AddProject" }];
    case "new":
    case "new-place":
      return [list, { name: "New" }];
    case "place":
      return [list, { name: "New" }, { name: "Place" }];
    case "model":
      return [list, thread("thread"), { name: "Model", params: { thread: "thread" } }];
    case "activity":
      return [list, thread("background"), { name: "Activity", params: { thread: "background" } }];
    case "delegate":
      return [
        list,
        thread("delegates"),
        { name: "Thread", params: { id: "d-stops", from: "delegates" } },
      ];
    case "composer":
    case "project-actions":
    case "project-notes":
    case "offline":
    case "read-only":
      return [list, thread("thread")];
    case "search-match": {
      const match = matchTarget("4", {
        part: { type: "reply" },
        offset: 109,
        excerpt: "…ith **heavy snow** the whole northern loop is dropped, and riders ar…",
      });
      return [list, { name: "Thread", params: { id: scene, match } }];
    }
    case "failure-read-only":
      return [list, thread("failure")];
    case "markdown":
    case "markdown-stream":
      return [list, thread("markdown")];
    case "thread":
    case "stream":
    case "work":
    case "images":
    case "attachments":
    case "quotes":
    case "long-message":
    case "outcomes":
    case "timeline":
    case "compacting":
    case "queued":
    case "commands":
    case "changes":
    case "changes-long":
    case "failure":
    case "interrupted":
    case "permission":
    case "question":
    case "private":
    case "desktop":
    case "busy":
    case "background":
    case "background-held":
    case "thread-actions":
    case "fork":
    case "closing":
    case "delegates":
    case "waits":
    case "full-access":
    case "prompts":
    case "questions":
    case "approval":
    case "private-retry":
      return [list, thread(scene)];
    default:
      return [list];
  }
}
