import {
  stagedKey,
  type AttachmentFiles,
  type Cache,
  type Staged,
  type Taken,
} from "@crowbar/client-runtime";
import type { Attachment, Quote, Reply, Request, Thread, Turn } from "@crowbar/contracts";
import { ago, directions, thread, turn } from "./fixtures";
import { sampleImages } from "./images";

const passage =
  "The next departure, its platform and how long the walk takes. A rider should be able to read all three at a glance.";
const refusal =
  "Too many attachments are waiting. Send or cancel some, or try again in ten minutes.";

const image = (id: string, name: string | null, width: number, height: number): Attachment => ({
  type: "image",
  image: id,
  name,
  width,
  height,
});
const timetable: Attachment = {
  type: "document",
  name: "timetable.pdf",
  mime_type: "application/pdf",
  bytes: 184_320,
};

/** As `compose_message` in crowbaros writes them. */
export function composeMessage(quotes: readonly Quote[], text: string) {
  if (quotes.length === 0) return text;
  const sections = quotes.flatMap(({ text: quoted, comment }) => [
    quoted
      .trimEnd()
      .split("\n")
      .map((line) => (line ? `> ${line}` : ">"))
      .join("\n"),
    comment.trim(),
  ]);
  return [...sections, text.trim()].filter(Boolean).join("\n\n");
}

export function attachmentThread(): { thread: Thread; turns: Turn[] } {
  return {
    thread: thread("attachments", "Compare the station screens", {
      project: "notes",
      updated: ago({ days: 6 }),
    }),
    turns: [
      turn(
        "attachments",
        1,
        composeMessage(
          [
            { text: passage, comment: "Does this still hold on the small screen?" },
            { text: "Platform 3\n\nBoarding now", comment: "" },
          ],
          "Here are both boards and the printed plan.",
        ),
        "It holds on both. The small screen drops the walking time first, which is the right order.",
        {
          images: ["wide", "map"],
          attachments: [
            image("wide", "Departures board.png", 1600, 900),
            image("map", "Route map.png", 1200, 900),
            timetable,
          ],
        },
      ),
      turn("attachments", 2, "", "That is the phone screen, with the next train at the top.", {
        images: ["tall"],
        attachments: [image("tall", null, 900, 1600)],
      }),
      turn(
        "attachments",
        3,
        "Which name should the last stop have?",
        "Your notes call it Harbour East, so I used that on the map too.",
        {
          images: ["map", "transparent"],
          changes: { files: 1, incomplete: false, with_others: 0 },
          rows: [
            {
              type: "steer",
              at: 0,
              text: "The names are in here.",
              attachments: [
                { type: "document", name: "notes.txt", mime_type: "text/plain", bytes: 2_140 },
              ],
            },
          ],
          attachments: [image("map", "Route map.png", 1200, 900)],
        },
      ),
    ],
  };
}

const stops =
  "Central Station\nLake Street\nUnion Square\nHarbour East\nMill Lane\nStation Road\nMarket Street\nRiverside\nHillside\nOld Town\nNorth Gate\nSouth Gate\nThe Docks\nThe Park\nThe Airport";

/** A quote long enough to be shortened, with one line after it. */
export function quoteThread(): { thread: Thread; turns: Turn[] } {
  return {
    thread: thread("quotes", "Check the list of stops", { updated: ago({ hours: 7 }) }),
    turns: [
      turn(
        "quotes",
        1,
        composeMessage([{ text: stops, comment: "Is one missing?" }], ""),
        // Long enough that all of the opened message is in sight above the composer.
        "No. All fifteen are on the map.\n\nThe order is that of the blue line, from the center to the airport. Hillside and Old Town changed places in spring, and your list already has that.\n\nTwo of them share a platform with the red line. I marked both, so a rider can see where to change.",
      ),
    ],
  };
}

const numbers = (count: number) =>
  Array.from({ length: count }, (_, i) => (i % 90) + 10).join("\n");

/** Messages with more lines than a bubble can hold: one the host has as a text, a quote and a steer. */
export function longMessageThread(): { thread: Thread; turns: Turn[] } {
  const id = "long-message";
  const quoted = composeMessage([{ text: numbers(13_000), comment: "Are these the same?" }], "");
  return {
    thread: thread(id, "Number the platform signs", { updated: ago({ hours: 7 }), working: true }),
    turns: [
      // As much as the host sends of one message.
      turn(id, 1, numbers(21_800), "These are the numbers of all signs."),
      turn(id, 2, quoted, directions, {
        state: "running",
        rows: [{ type: "steer", at: directions.length, text: numbers(5000) }],
      }),
    ],
  };
}

const station: Staged = { kind: "image", id: "station", name: "Station.png", bytes: 612_000 };
const routeMap: Staged = { kind: "image", id: "route", name: "Route map.png", bytes: 498_000 };
const document: Staged = {
  kind: "document",
  id: "timetable",
  name: "timetable.pdf",
  bytes: 184_320,
};

export function draftAttachments(cache: Cache, machine: string) {
  const quote: Staged = {
    kind: "quote",
    id: "quote-1",
    text: "It holds on both.",
    comment: "In large text too?",
  };
  cache.draft(machine, "thread:attachments", "Which of these fits the small screen?");
  const staged = JSON.stringify([quote, station, document]);
  cache.draft(machine, stagedKey("thread:attachments"), staged);
}

const picked: Record<string, readonly Taken[]> = {
  photos: [station, routeMap],
  camera: [{ kind: "image", id: "photo", name: "Photo.png", bytes: 731_000 }],
  files: [document, { kind: "refused", name: "recording.mov", why: "too_large" }],
};

/** Stands in for the pickers and the files, so a sample needs neither. A pasted image is `Station.png`. */
export function sampleFiles(): AttachmentFiles {
  let made = 0;
  return {
    hasCamera: true,
    choose: async (source) => source,
    take: async (batch) =>
      (picked[batch] ?? [station]).map((item) =>
        item.kind === "refused" ? item : { ...item, id: `${item.id}-${++made}` },
      ),
    drop: () => {},
    // Base64 of nothing but zeros.
    read: async (_machine, _id, _offset, length) =>
      "A".repeat(Math.ceil(length / 3) * 4 - ((3 - (length % 3)) % 3)) +
      "=".repeat((3 - (length % 3)) % 3),
    url(_machine, id) {
      const { mime_type, data_base64 } = sampleImages[id.startsWith("route") ? "map" : "wide"]!;
      return `data:${mime_type};base64,${data_base64}`;
    },
    remove: () => {},
    keepOnly: (_machine, ids) => ids,
    keepMachines: () => {},
  };
}

type UploadRequest = Extract<Request, { type: "begin_upload" | "append_upload" | "cancel_upload" }>;

/** Counts what it is sent and keeps none of it. The scene's first upload is refused. */
export class SampleUploads {
  private readonly held = new Map<string, { attachment: Attachment; received: number }>();
  private made = 0;

  constructor(private refuses: boolean) {}

  reply(request: UploadRequest): Reply {
    if (request.type === "begin_upload") {
      if (this.refuses) {
        this.refuses = false;
        return { type: "error", message: refusal };
      }
      const { name, bytes, kind } = request;
      const upload = `upload-${++this.made}`;
      this.held.set(upload, {
        received: 0,
        attachment:
          kind === "image"
            ? image(name.startsWith("Route") ? "map" : "wide", name, 1600, 900)
            : { type: "document", name, mime_type: "application/octet-stream", bytes },
      });
      return { type: "upload", upload, received: 0 };
    }
    const { upload } = request;
    const held = this.held.get(upload);
    if (!held)
      return { type: "error", message: "This attachment is unavailable. Attach it again." };
    if (request.type === "cancel_upload") {
      this.held.delete(upload);
      return { type: "ok" };
    }
    const { offset, data_base64: part } = request;
    const padding = part.endsWith("==") ? 2 : part.endsWith("=") ? 1 : 0;
    if (offset === held.received) held.received += (part.length / 4) * 3 - padding;
    return { type: "upload", upload, received: held.received };
  }

  claim(uploads: readonly string[]): Attachment[] {
    return uploads.flatMap((upload) => {
      const held = this.held.get(upload);
      this.held.delete(upload);
      return held ? [held.attachment] : [];
    });
  }
}
