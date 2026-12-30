import { isAtWork, type ActionRun, type RunAsk, type RunPlace } from "@crowbar/client-runtime";
import type { ProjectCopy } from "@crowbar/contracts";
import { visibleText } from "../components/ui";
import { copyName } from "./copyNames";
import { runStates } from "./stateLabels";

/** The host doesn't say which of the project's folders an action was set up for. */
export const ITS_FOLDER = "Its project folder";

export const placeName = (copy: RunPlace, copies?: readonly ProjectCopy[]) =>
  copy === null ? ITS_FOLDER : copyName(copy, copies);

function elapsedWords(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const two = (value: number) => String(value).padStart(2, "0");
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${two(minutes % 60)}m`;
  return minutes ? `${minutes}m ${two(seconds % 60)}s` : `${seconds}s`;
}

type Shown = Pick<ActionRun, "run" | "lost" | "stopping" | "unsure">;

/** A few words for how it stands. Only this host, now, can tell that it still goes on. */
export function runLabel(item: Shown, live = true) {
  if (item.lost) return "Result unknown";
  if ((!live || item.unsure) && isAtWork(item)) return "Last seen running";
  return item.stopping && isAtWork(item) ? "Stopping…" : runStates[item.run.status].label;
}

const UNCONFIRMED =
  "Could not confirm that this action started. Check the project before running it again.";

/** What became of an ask: a few words for a row, and what to read, if anything. */
export function askWords(ask: RunAsk, maybe?: Shown, live = true) {
  switch (ask.status) {
    case "asked":
      return { label: "Starting…" };
    case "refused":
      return { label: "Not started", text: `Not started. ${ask.reason}` };
    case "unconfirmed":
      return {
        label: "Not confirmed",
        text: maybe
          ? `No answer came. This may be the run you asked for: ${maybe.lost || !isAtWork(maybe) ? outcomeLine(maybe) : runLabel(maybe, live)}.`
          : UNCONFIRMED,
      };
  }
}

/** Whether it ended in a way that is worth a color. */
export const wentWrong = ({ run, lost }: Shown) => !lost && runStates[run.status].wrong;

/** The desktop's line for a run that has ended. */
export function outcomeLine(item: Shown) {
  const { status, elapsed_ms, exit_code } = item.run;
  const ended = !item.lost && !isAtWork(item);
  return [
    runLabel(item),
    ended && elapsed_ms >= 1000 && elapsedWords(elapsed_ms),
    ended && status !== "succeeded" && exit_code !== null && `Exit code ${exit_code}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

const ESC = "\u001b";
// A color or a cursor move, a title or a link with its end, and any shorter code. A title without an
// end is only its first two characters, or it would take the lines after it along.
const CODES = new RegExp(
  `${ESC}(?:\\[[0-?]*[ -/]*[@-~]|[\\]PX^_][^\\u0000-\\u001f\\u007f-\\u009f]*(?:\\u0007|${ESC}\\\\)|[ -/]*[0-~])?`,
  "g",
);
const OTHER_CONTROLS = /(?![\t\n])\p{Cc}/gu;

const byLine = (text: string) => text.split("\n").map(visibleText).join("\n");

/** Text of several lines, for the eye. */
export const visibleLines = (text: string) => byLine(text.replace(/\r\n?/g, "\n"));

/** The host sends what a terminal would get. A line that was written over shows as it was last. */
export function plainOutput(text: string) {
  const lines = text
    .replace(CODES, "")
    .replace(/\r+(?=\n|$)/g, "")
    .replace(/[^\n]*\r/g, "")
    .replace(OTHER_CONTROLS, "");
  return byLine(lines).trimEnd();
}
