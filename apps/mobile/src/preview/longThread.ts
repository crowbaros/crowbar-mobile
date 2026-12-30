import type { Thread, Turn } from "@crowbar/contracts";
import { ago, sampleOutputs, thread, turn } from "./fixtures";

const LENGTH = 150;

const exchanges = [
  ["Does the first bus still meet the early train?", "Yes, with four minutes to spare."],
  [
    "Move the school trips to the front.",
    "They now come before the regular ones, and the two that ran empty are gone.",
  ],
  ["Which stops have no shelter?", "Mill Lane and Harbour East. Both have a bench."],
  [
    "Check the evening trips once more.",
    "The last three were a minute short at the bridge, so I moved each of them. Nothing else changed.",
  ],
  ["Keep the old names for now.", "Kept. The new ones are ready for whenever the signs change."],
] as const;

/** What there is to find in it, each in another place: a reply, a follow-up, Markdown and a text the host cut. */
const special: Record<number, () => Turn> = {
  4: () =>
    turn(
      "search-match",
      4,
      "What happens on days when the roads are closed?",
      "The hill road closes first, usually before six in the morning. Buses then turn at the library.\n\nWith **heavy snow** the whole northern loop is dropped, and riders are sent to the train instead. I added a note about that to the winter timetable.",
    ),
  40: () =>
    turn(
      "search-match",
      40,
      "Write the notice for riders.",
      "I’ll keep it to three lines.\n\nThe notice is ready. It names the stop, the reason and the next bus that runs.",
      {
        rows: [
          { type: "steer", at: 30, text: "Say what to do in snow, and link the winter timetable." },
        ],
      },
    ),
  60: () =>
    turn("search-match", 60, "Is the timetable at the stops already?", "At all but two of them."),
  90: () =>
    turn(
      "search-match",
      90,
      "List every stop with its platform.",
      sampleOutputs.answer!.slice(0, 1200),
      { cut: [{ type: "answer" }] },
    ),
  130: () =>
    turn(
      "search-match",
      130,
      "Who clears the stops?",
      "| Stop | Who |\n| --- | --- |\n| Mill Lane | The city, after **snow** or ice |\n| Harbour East | The harbour |",
    ),
  145: () =>
    turn(
      "search-match",
      145,
      "Compare the winter timetable with last year’s.",
      "Eleven trips are new and three are gone. The rest of the timetable is the same.",
    ),
};

/** So long that the host sends only its end, with matches far apart. */
export function longThread(): { thread: Thread; turns: Turn[] } {
  return {
    thread: thread("search-match", "Plan the winter timetable", { updated: ago({ minutes: 30 }) }),
    turns: Array.from({ length: LENGTH }, (_, i) => {
      const [message, answer] = exchanges[i % exchanges.length]!;
      return special[i + 1]?.() ?? turn("search-match", i + 1, message, answer);
    }),
  };
}
