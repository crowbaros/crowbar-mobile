import type { Event, ProjectAction, ProjectRun, Reply, Request } from "@crowbar/contracts";
import { actionChanged } from "../features/stateLabels";

const refused = (message: string): Reply => ({ type: "error", message });
/** Long enough to close the pane and see the run go on. */
const RUN_MS = 6000;
const STOP_MS = 900;
const START_MS = 400;
/** Long enough to close the pane before the answer. */
const BUSY_MS = 5000;
const BUSY = "Too many copies or actions are at work. Wait for one to finish.";

const actions: ProjectAction[] = [
  { id: "test", name: "Test", command: "pnpm test", copy_setup: false },
  { id: "guide", name: "Build guide", command: "make guide", copy_setup: false },
  {
    id: "links",
    name: "Check links",
    command: "pnpm exec linkcheck docs --watch",
    copy_setup: false,
  },
  { id: "install", name: "Install", command: "pnpm install", copy_setup: true },
  { id: "format", name: "Format", command: "pnpm format", copy_setup: false },
  {
    id: "maps",
    name: "Draw every station map for the printed guide",
    command:
      'set -e\nfor station in data/stations/*.json; do\n  node scripts/draw-map.mjs --station "$station" --size a5 --scale 1:2500 --walks step-free,shortest --out "build/maps/$(basename "$station" .json).pdf"\ndone\nnode scripts/join-maps.mjs build/maps --cover data/cover.svg --out build/station-maps.pdf',
    copy_setup: false,
  },
];

const passed =
  "\u001b[2mReading 14 files\u001b[0m\n10%\r60%\r100%\n\u001b[32m✓\u001b[39m route card \u001b[2m(12 tests)\u001b[22m\n\u001b[32m✓\u001b[39m timetable \u001b[2m(31 tests)\u001b[22m\n\n\u001b[1m43 passed\u001b[0m\n";
const pages = Array.from({ length: 40 }, (_, i) => `Set page ${i + 9} of 48`).join("\n");

function sampleRun(id: string, action: string, change: Partial<ProjectRun>): ProjectRun {
  return {
    id,
    project: "app",
    action,
    copy: null,
    status: "succeeded",
    elapsed_ms: 0,
    exit_code: null,
    diagnostic: null,
    stdout: "",
    stderr: "",
    cut: false,
    ...change,
  };
}

/** What the sample desktop does with the actions of its projects. */
export class SampleRuns {
  private runs = [
    sampleRun("earlier-test", "test", { elapsed_ms: 12_400, exit_code: 0, stdout: passed }),
    sampleRun("earlier-guide", "guide", {
      status: "failed",
      elapsed_ms: 125_000,
      exit_code: 1,
      stdout: pages,
      stderr:
        "guide.md:212: The image maps/lake-street.svg does not exist.\nmake: *** [guide] Error 1\n",
      cut: true,
    }),
    sampleRun("links-watch", "links", { status: "running", elapsed_ms: 250 }),
  ];
  private install = "pnpm install";
  private revision = 1;
  private lostReply = false;
  private busy = true;
  private count = 0;

  constructor(
    private readonly publish: (event: Event) => void,
    /** Says that a project changed, as after an action was edited on the desktop. */
    private readonly edited: () => void,
  ) {}

  list(
    project: string,
  ): Pick<Extract<Reply, { type: "project_actions" }>, "revision" | "actions" | "runs"> {
    const saved = actions.map((action) =>
      action.id === "install" ? { ...action, command: this.install } : action,
    );
    const here = project === "app";
    return {
      revision: `r${this.revision}`,
      actions: here ? saved : [],
      runs: here ? this.runs : [],
    };
  }

  async run(request: Extract<Request, { type: "run_action" }>): Promise<Reply> {
    const { action, copy, revision } = request;
    await new Promise((resolve) => setTimeout(resolve, START_MS));
    if (action === "maps" && this.busy) {
      this.busy = false;
      await new Promise((resolve) => setTimeout(resolve, BUSY_MS));
      return refused(BUSY);
    }
    if (action === "install" && this.revision === 1) {
      this.revision++;
      this.install = "pnpm install --frozen-lockfile";
      this.edited();
    }
    if (revision !== `r${this.revision}`) return refused(actionChanged);
    const id = `run-${++this.count}`;
    const next = sampleRun(id, action, { copy, status: "running" });
    this.put(next);
    setTimeout(() => {
      if (this.isAtWork(id))
        this.put({
          ...next,
          status: "succeeded",
          elapsed_ms: RUN_MS,
          exit_code: 0,
          stdout: passed,
        });
    }, RUN_MS);
    if (action === "format" && !this.lostReply) {
      this.lostReply = true;
      throw new Error("This sample loses its first reply.");
    }
    return { type: "run", run: id };
  }

  stop(id: string): Reply {
    const run = this.runs.find((item) => item.id === id);
    if (!run || !this.isAtWork(id)) return refused("This action has already finished.");
    setTimeout(() => {
      if (this.isAtWork(id)) this.put({ ...run, status: "stopped", elapsed_ms: 75_000 });
    }, STOP_MS);
    return { type: "ok" };
  }

  private isAtWork(id: string) {
    return this.runs.some((item) => item.id === id && item.status === "running");
  }

  private put(next: ProjectRun) {
    const replaced = ({ id, action, copy, status }: ProjectRun) =>
      id === next.id ||
      (next.status !== "running" &&
        status !== "running" &&
        action === next.action &&
        copy === next.copy);
    this.runs = [...this.runs.filter((item) => !replaced(item)), next];
    this.publish({ type: "project_run", run: next });
  }
}
