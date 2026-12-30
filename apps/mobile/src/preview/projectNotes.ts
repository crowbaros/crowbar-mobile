import type { ProjectNote, Reply, Request } from "@crowbar/contracts";
import { ago } from "./fixtures";

/** Smaller than the host's own, so that the sample list has more than one page. */
const PAGE = 10;

type Sample = Pick<ProjectNote, "kind" | "text"> & Partial<ProjectNote>;

const long = `The printed guide has to stay readable for people who hold it at arm’s length, on a moving bus, with one hand.

${Array.from(
  { length: 24 },
  (_, i) =>
    `${i + 1}. Check the page for stop ${i + 1} in daylight and under the yellow lamps of the late buses, and write down every name that breaks over two lines.`,
).join("\n")}

If one page fails, change the paper before the type.`;

const stops = [
  "Central Station",
  "Lake Street",
  "Union Square",
  "Mill Lane",
  "Market Street",
  "Riverside",
  "Harbor Gate",
  "Old Town",
  "Museum",
  "North Bridge",
  "University",
  "Botanic Garden",
  "City Hall",
  "Fish Market",
  "Hill Road",
  "Opera",
  "Stadium",
  "Water Tower",
  "West Quay",
  "Zoo",
];

const samples: Sample[] = [
  {
    kind: "decision",
    text: "The next departure stands above the map on every route card.",
    source: "crowbar-thread://thread#turn-8-reply",
    from_agent: true,
  },
  { kind: "decision", text: long, source: "docs/printing/paper.md" },
  {
    kind: "decision",
    text: "Station names are never shortened on a phone.",
    source: "crowbar-thread://gone#turn-3",
    source_unavailable: true,
  },
  {
    kind: "fact",
    text: "Night buses leave from the north side of the square after 23:40.",
    source: "https://example.org/timetable/night",
  },
  {
    kind: "fact",
    text: "The operator sends delays in whole minutes.",
    source: "crowbar-thread://elsewhere#turn-4",
    from_agent: true,
  },
  ...stops.map((name, i) => ({
    kind: "fact",
    text: `${name} has ${(i % 4) + 2} platforms, and ${i % 3 ? "a lift to each of them" : "stairs to the last one"}.`,
  })),
  {
    kind: "question",
    text: "Who tells us when a stop moves for roadworks?",
    source: "crowbar-thread://thread#turn-5",
  },
  { kind: "question", text: "Does the heavy snow plan also hold for the harbor line?" },
  {
    kind: "reference",
    text: "The city’s own map of step-free paths.",
    source: "https://example.org/maps/step-free",
  },
  { kind: "reference", text: "Colors of the lines, as printed.", source: "data/line-colors.json" },
];

const notes: ProjectNote[] = samples.map((sample, i) => ({
  id: `note-${i + 1}`,
  source: null,
  source_unavailable: false,
  from_agent: false,
  updated: ago(i < 4 ? { hours: i + 1 } : { days: i }),
  ...sample,
}));

export function notesPage({
  project,
  before,
}: Extract<Request, { type: "project_notes" }>): Pick<
  Extract<Reply, { type: "project_notes" }>,
  "notes" | "total" | "before"
> {
  const all = project === "app" ? notes : [];
  const from = before === null ? 0 : all.findIndex(({ id }) => id === before) + 1;
  const page = all.slice(from, from + PAGE);
  return {
    notes: page,
    total: all.length,
    before: all.length > from + PAGE ? page.at(-1)!.id : null,
  };
}
