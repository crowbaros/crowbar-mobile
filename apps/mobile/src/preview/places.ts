import type { ProjectCopy, Reply, Request } from "@crowbar/contracts";
import { sampleCopies } from "./copies";

type Of<Type extends Request["type"]> = Extract<Request, { type: Type }>;
type Asked = Of<"project_start" | "project_copies" | "prepare_copy" | "cancel_copy">;
type Start = Omit<Extract<Reply, { type: "project_start" }>, "type" | "cursor">;

/** Long enough to see that a copy is made, and to take it back. */
const copyDelay = 1500;
const lookDelay = 300;
const refused = (message: string): Reply => ({ type: "error", message });
const wait = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

const starts: Record<string, Start> = {
  app: {
    copy_by_default: false,
    branches: {
      current: "main",
      committed: true,
      names: [
        "main",
        "drawings",
        "fares",
        "night-map",
        "offline-maps",
        "paper-sizes",
        "station-signs",
        "winter-timetable",
      ],
      remote_default: "origin/main",
    },
    setup: ["Install"],
    notice:
      "“Compare two walking routes” is working here. Lever can’t tell which files it will change.",
  },
  notes: { copy_by_default: true, branches: null, setup: [], notice: null },
};

/** A project that was added in the sample. */
const plain: Start = { copy_by_default: false, branches: null, setup: [], notice: null };

/** Where new threads work on the sample desktop. */
export class SamplePlaces {
  private readonly copies: ProjectCopy[] = sampleCopies.map((copy) => ({ ...copy }));
  /** What each key was asked for, and the copy it gave. */
  private readonly made = new Map<string, { asked: string; copy?: ProjectCopy }>();
  private readonly launches = new Map<string, { asked: string; reply: Reply }>();
  private readonly fromBranch = new Set<string>();
  private lost = false;

  async reply(request: Asked, cursor: { epoch: string; sequence: string }): Promise<Reply> {
    switch (request.type) {
      case "project_start":
        await wait(lookDelay);
        return { type: "project_start", cursor, ...(starts[request.project] ?? plain) };
      case "project_copies":
        await wait(lookDelay);
        return {
          type: "project_copies",
          cursor,
          copies: request.project === "app" ? this.copies : [],
          before: null,
        };
      case "cancel_copy":
        this.made.delete(request.key);
        return { type: "ok" };
      case "prepare_copy":
        await wait(copyDelay);
        return this.prepare(request);
    }
  }

  /** Not done at first, so that the app has to ask again. */
  private prepare({ key, start }: Of<"prepare_copy">): Reply {
    const asked = JSON.stringify(start);
    const known = this.made.get(key);
    if (!known) {
      this.made.set(key, { asked });
      return { type: "preparing" };
    }
    if (known.asked !== asked) return refused("This key already names a different copy.");
    if (!known.copy) {
      const id = `c${this.copies.length + 1}`;
      known.copy = { id, branch: `lever/${id}`, unavailable: null };
      this.copies.unshift(known.copy);
      if (start.type === "branch") this.fromBranch.add(id);
    }
    return { type: "copy", copy: known.copy };
  }

  /** Starts one thread for a key. The first answer about a copy of a branch gets lost. */
  send(request: Of<"send">, start: () => Reply): Reply {
    const { target } = request;
    if (target.type !== "new" || target.place?.type !== "copy") return start();
    const { id, key } = target.place;
    const asked = JSON.stringify(request);
    const known = this.launches.get(key);
    if (known)
      return known.asked === asked
        ? known.reply
        : refused("This request ID already names a different launch. Use a new ID for new work.");
    const copy = this.copies.find((item) => item.id === id);
    if (!copy) return refused("This copy is unavailable.");
    if (copy.unavailable)
      return refused(
        "Another thread already uses this copy. Return to that thread or choose another copy.",
      );
    const reply = start();
    copy.unavailable = "Another thread works here.";
    this.launches.set(key, { asked, reply });
    if (this.fromBranch.has(id) && !this.lost) {
      this.lost = true;
      throw new Error("This sample loses its first answer.");
    }
    return reply;
  }
}
