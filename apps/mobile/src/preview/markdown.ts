import { Snapshot } from "@crowbar/contracts";
import { thread, turn } from "./fixtures";

const fence = "```";

const prose = [
  "# Station guide",
  "",
  "The guide opens with **the next departure**, then the *walk* and the ~~old map~~ new map. Set `showPlatform` in `RouteCard.tsx` to keep the platform on screen, or read [the rider notes](https://example.org/riders).",
  "",
  "This second paragraph is here to be selected together with the first one. A selection should run from one to the other without stopping at the gap.",
  "",
  "## What riders see",
  "",
  "- Departure time, always first",
  "- Platform, with a `track` label",
  "  - Shown below the time at larger text sizes",
  "  - Hidden for buses",
  "- Walking time",
  "",
  "### Order of work in `RouteCard`",
  "",
  "1. Measure the longest station name",
  "2. Wrap it onto a second line when it no longer fits beside the time, instead of cutting it short",
  "3. Check both text sizes",
  "",
  "#### Checks",
  "",
  "- [x] Short names",
  "- [ ] Names in two scripts",
  "",
  "> Keep the scheduled time visible. Riders trust the board more when they can see what changed.",
  "",
  "> [!NOTE]",
  "> Live departures need a signal. The saved timetable does not.",
  "",
  "---",
  "",
  "| Line | Destination | Leaves | Platform | Walk | Notes |",
  "| :--- | :--- | ---: | :---: | ---: | :--- |",
  "| Blue | Lake Street | 8:16 | 4 | 6 min | Step-free at both ends |",
  "| Red | Central Station | 8:21 | 11 | 9 min | Change at `Union Square` |",
  "| Night bus | Harbor | 0:40 | – | 2 min | Weekends only |",
  "",
  "That is every element the guide uses.",
].join("\n");

const code = [
  "The card keeps its own state. The long line below scrolls sideways, or wraps with the button in the header.",
  "",
  fence + "ts",
  'import { departures, type Departure } from "./timetable";',
  "",
  "/** The next train a rider can still catch on foot. */",
  "export async function nextDeparture(station: string, walkMinutes = 6): Promise<Departure | null> {",
  "  const now = Date.now();",
  "  for (const departure of await departures(station)) {",
  "    // Leave a minute to find the platform.",
  "    if (departure.leaves - now > (walkMinutes + 1) * 60_000) return departure;",
  "  }",
  "  return null;",
  "}",
  fence,
  "",
  "The same check in Python:",
  "",
  fence + "python",
  "@dataclass(frozen=True)",
  "class Departure:",
  '    """One row of the board."""',
  "    platform: str",
  "    leaves: float = 0.0",
  "",
  "def catchable(rows: list[Departure], walk: int) -> list[Departure]:",
  "    return [row for row in rows if row.leaves > walk * 60]  # seconds",
  fence,
  "",
  "To try it:",
  "",
  "1. Install the tools",
  "   " + fence + "sh",
  "   pnpm install --frozen-lockfile",
  '   pnpm test timetable | grep "passed"',
  "   " + fence,
  "2. Change the default walk",
  "   " + fence + "diff",
  "   -const walkMinutes = 6;",
  "   +const walkMinutes = 8;",
  "   " + fence,
  "3. Open the guide again",
  "",
  fence + "json",
  '{ "station": "Central Station", "platform": 4, "stepFree": true, "lines": ["Blue", "Red"] }',
  fence,
  "",
  "A block with no language stays plain:",
  "",
  fence,
  "Central Station  08:16  4",
  "Lake Street      08:42  1",
  fence,
].join("\n");

const untrusted = [
  "Images are never loaded. They become links: ![Map of the station](https://example.org/map.png) and ![](https://example.org/untitled.png).",
  "",
  "Only web and email links open: [timetable](https://example.org/timetable), <station@example.org>, [a file](src/RouteCard.tsx), [this app](crowbar-dev://preview/settings/dark), [a phone number](tel:+15550100).",
  "",
  "> The same holds in a quote: [quoted app link](crowbar-dev://preview/settings/dark).",
  "",
  "| Where | Link |",
  "| --- | --- |",
  "| Table | [table app link](crowbar-dev://preview/settings/dark) |",
  "",
  '<div onclick="alert(1)">Raw HTML stays <b>text</b>.</div>',
  "",
  "A shell `a || b` and prose with || bars || are not hidden.",
].join("\n");

const question = [
  "Rewrite the station guide so a first-time rider can use it without help.",
  "Keep these points in mind:",
  "",
  ...Array.from({ length: 6 }, (_, index) =>
    [
      `${index + 1}. Riders arrive from the east entrance and look for the board first.`,
      "   The lift is opposite the ticket machines, and the blue signs lead to it.",
      "",
    ].join("\n"),
  ),
  "Write it for someone carrying a suitcase.",
].join("\n");

export const catalogMarkdown = [
  "Body with **bold**, *italic*, ~~struck~~, `inline_code()` and [a link](https://example.org).",
  "",
  "> A quote sits back.",
  "",
  fence + "ts",
  "// Comment, keyword, string, number, type",
  'const gate: Gate = open("B", 12);',
  fence,
].join("\n");

export const streamedMarkdown = [prose, code].join("\n\n");

export function markdownSample(streaming: boolean) {
  const item = thread("markdown", "Write the station guide", { working: streaming });
  return Snapshot.parse({
    projects: [{ id: "app", name: "Wayfinder" }],
    threads: [item],
    turns: streaming
      ? [turn("markdown", 1, "Write the station guide.", "", { state: "running" })]
      : [
          turn("markdown", 1, question, prose, { cut: [{ type: "message" }] }),
          turn("markdown", 2, "What if a page tries something odd?", untrusted),
          turn("markdown", 3, "Now show me the code.", code),
        ],
  });
}
