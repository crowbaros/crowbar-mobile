import type {
  ArchiveScope,
  Cursor,
  Event,
  Project,
  Reply,
  Request,
  Thread,
} from "@crowbar/contracts";
import { ago, thread, turn } from "./fixtures";

const ok: Reply = { type: "ok" };
const refused = (message: string): Reply => ({ type: "error", message });
/** Long enough to see that something is under way, and that a project waits for its windows. */
const delay = 400;
const closing = 6000;
const most = 64;
const unavailable = "Choose a folder in your home that is not hidden.";

const project = (id: string, name: string, icon: string, archived = false): Project => ({
  id,
  name,
  details: { icon, pinned: false, archived },
});

export function manyProjects() {
  return {
    projects: [
      project("lab", "Lab", "terminal"),
      project("letters", "Letters", "file"),
      project("music", "Music for the long way home", "guitar"),
      project(
        "guide",
        "Printed guide for visitors who arrive by the night train and leave on foot",
        "image",
      ),
      project("winter", "Winter guide", "file", true),
    ],
    threads: [
      thread("letters-1", "Answer the letter from the council", {
        project: "letters",
        updated: ago({ hours: 5 }),
      }),
      thread("gone-1", "Sort the photos of the harbor", {
        project: "removed",
        updated: ago({ days: 2 }),
      }),
      thread("loose-1", "Plan the week", { project: null, updated: ago({ days: 3 }) }),
      thread("winter-1", "Mark the icy stairs", {
        project: "winter",
        updated: ago({ days: 20 }),
        archived: true,
      }),
    ],
    turns: ["letters-1", "gone-1", "loose-1", "winter-1"].map((id) =>
      turn(id, 1, "Where were we?", "Everything is written down, and nothing is open."),
    ),
  };
}

const many = Array.from({ length: most }, (_, i) => `Walk ${String(i + 1).padStart(2, "0")}`);

type Desk = {
  readonly data: () => { projects: Project[]; readonly threads: Thread[] };
  readonly publish: (event: Event) => void;
};
type ProjectRequest = Extract<
  Request,
  {
    type:
      | "preview_project_archive"
      | "archive_project"
      | "restore_project"
      | "remove_project"
      | "update_project"
      | "list_folders"
      | "open_project"
      | "create_project";
  }
>;

/** What the sample desktop does with projects, and the folders it finds in its home. */
export class SampleProjects {
  private folders = new Map<string, readonly string[]>([
    ["", ["Documents", "Photos", "Projects"]],
    ["Documents", []],
    ["Photos", many],
    ["Projects", ["drawings", "field-notes", "garden", "wayfinder"]],
  ]);
  /** The folders that are projects already. */
  private opened = new Map([
    ["Projects/wayfinder", "app"],
    ["Projects/field-notes", "notes"],
  ]);
  /** The threads that were archived with their project. Others were before, and stay so. */
  private taken = new Map<string, Thread[]>();
  private refusedArchive = false;
  private lostProject = false;
  private made = 0;

  constructor(private readonly desk: Desk) {}

  async reply(request: ProjectRequest, cursor: Cursor): Promise<Reply> {
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (request.type === "list_folders") return this.list(request.path);
    if (request.type === "open_project") return this.open(request.path);
    if (request.type === "create_project") return this.create(request);
    const item = this.desk.data().projects.find(({ id }) => id === request.project);
    if (!item?.details) return refused("This project is no longer in the list.");
    switch (request.type) {
      case "update_project": {
        const { name, pinned, icon } = request;
        const { details } = item;
        this.show(item.id, {
          name: name ?? item.name,
          details: { ...details, pinned: pinned ?? details.pinned, icon: icon ?? details.icon },
        });
        return { type: "project_saved", project: item.id };
      }
      case "preview_project_archive":
        return {
          type: "archive_preview",
          cursor,
          revision: this.revision(),
          scope: this.scope(item.id),
        };
      case "archive_project":
        return this.archive(item.id, request.revision);
      case "restore_project":
        this.setArchived(item.id, false);
        return ok;
      case "remove_project":
        this.save(this.desk.data().projects.filter(({ id }) => id !== item.id));
        return ok;
    }
  }

  private save(projects: Project[]) {
    this.desk.data().projects = projects;
    this.desk.publish({ type: "projects", projects });
  }

  private show(id: string, change: Partial<Project>) {
    this.save(
      this.desk.data().projects.map((item) => (item.id === id ? { ...item, ...change } : item)),
    );
  }

  private own(id: string) {
    return this.desk.data().threads.filter((item) => item.project === id && !item.archived);
  }

  private revision() {
    return this.refusedArchive ? "after" : "before";
  }

  private scope(id: string): ArchiveScope {
    const threads = this.own(id);
    const working = threads.filter((item) => item.working);
    return {
      threads: threads.length,
      attached: 0,
      working: working.length,
      requests: threads.reduce((sum, { pending }) => sum + pending.length, 0),
      queued: 0,
      waits: 0,
      schedules: 0,
      session_jobs: 0,
      actions: 0,
      reports: 0,
      windows: id === "lab" ? 1 : 0,
      working_titles: working.map(({ title }) => title),
      attached_titles: [],
    };
  }

  /** Field notes changes once between the question and its answer, and Lab has a window open. */
  private archive(id: string, revision: string): Reply {
    if (id === "notes" && !this.refusedArchive) {
      this.refusedArchive = true;
      return refused("Work in this project changed. Review it again before archiving.");
    }
    if (revision !== this.revision())
      return refused("Work in this project changed. Review it again before archiving.");
    if (id === "lab") {
      setTimeout(() => this.setArchived(id, true), closing);
      return refused("Waiting on desktop");
    }
    this.setArchived(id, true);
    return ok;
  }

  private setArchived(id: string, archived: boolean) {
    const item = this.desk.data().projects.find((known) => known.id === id);
    if (!item?.details) return;
    const own = this.desk.data().threads.filter(({ project: of }) => of === id);
    // The one that is archived from the start took all of its threads.
    const threads = archived ? this.own(id) : (this.taken.get(id) ?? own);
    this.taken.set(id, threads);
    for (const each of threads) Object.assign(each, { archived, working: false, pending: [] });
    this.show(id, { details: { ...item.details, archived } });
    this.desk.publish({ type: "threads", threads, removed: [] });
  }

  private list(path: string): Reply {
    const folders = this.folders.get(path);
    if (!folders) {
      const parent = this.folders.get(path.split("/").slice(0, -1).join("/"));
      if (!parent?.includes(path.split("/").at(-1) ?? "")) return refused(unavailable);
    }
    return {
      type: "folders",
      path,
      folders: [...(folders ?? [])],
      repository: path === "Projects/wayfinder",
      more: path === "Photos",
    };
  }

  private open(path: string): Reply {
    const known = this.opened.get(path);
    const { projects } = this.desk.data();
    if (known && projects.some(({ id }) => id === known))
      return { type: "project_saved", project: known };
    const id = known ?? `made-${++this.made}`;
    this.opened.set(path, id);
    this.save([...projects, project(id, path.split("/").at(-1) ?? "", "folder")]);
    return { type: "project_saved", project: id };
  }

  /** "orchard" is made, but the answer gets lost. */
  private create({ parent, name }: Extract<Request, { type: "create_project" }>): Reply {
    const path = parent ? `${parent}/${name}` : name;
    const beside = this.folders.get(parent) ?? [];
    if (/^\.|[/\\]/.test(name))
      return refused("Choose a folder name without a slash or a leading dot.");
    if (beside.includes(name)) return refused("A folder with this name is already there.");
    this.folders.set(parent, [...beside, name].sort());
    const reply = this.open(path);
    if (name === "orchard" && !this.lostProject) {
      this.lostProject = true;
      throw new Error("This sample loses its first reply.");
    }
    return reply;
  }
}
