import { View } from "react-native";
import {
  isAtWork,
  type ActionAsk,
  type ActionRun,
  type ActionsState,
  type ActionText,
  type MachineClient,
} from "@crowbar/client-runtime";
import { Button, Notice, styles, visibleText } from "../components/ui";
import { useAnnouncedOnce } from "../layout/platform";
import { useHost } from "../layout/session";
import { useActions } from "./ProjectActions";
import { askRow, sameText, type OpenAction } from "./paneRules";
import { useProjectPane } from "./projectPane";
import { askWords, outcomeLine, runLabel } from "./runWords";

/** What it ran, as far as that is known. An action keeps its place in the list when it is edited. */
const nameOf = (as: ActionText | null | undefined) => (as ? visibleText(as.name) : "An action");

/** What the menu says while something runs. */
export function runningLabel({ runs }: ActionsState, live: boolean) {
  const running = runs.filter(isAtWork);
  const [first] = running;
  if (!first) return undefined;
  const sure = live && running.every(({ unsure }) => !unsure);
  if (running.length > 1)
    return `${running.length} actions ${sure ? "are" : "were last seen"} running`;
  return `${nameOf(first.as)} ${sure ? "is" : "was last seen"} running`;
}

type News = {
  /** New for each thing that is worth hearing. */
  readonly key: string;
  readonly action: string;
  readonly as: ActionText | null | undefined;
  readonly text: string;
  /** Nothing has come of it yet. */
  readonly open: boolean;
  readonly run?: string;
  readonly ask?: number;
  readonly putAway: () => void;
};

function runNews(item: ActionRun, live: boolean, store: MachineClient["actions"]): News {
  const { id, project, action } = item.run;
  const open = isAtWork(item);
  return {
    key: `run ${id}${item.lost ? " lost" : ""}`,
    action,
    as: item.as,
    text: open ? runLabel(item, live) : outcomeLine(item),
    open,
    run: id,
    putAway: () => store.putAwayRun(project, id),
  };
}

function askNews(
  { id, action, as, ask, maybe }: ActionAsk,
  project: string,
  runs: readonly ActionRun[],
  live: boolean,
  store: MachineClient["actions"],
): News {
  const run = runs.find((item) => item.run.id === maybe);
  const { label, text = label } = askWords(ask, run, live);
  return {
    key: `ask ${id} ${run ? `${run.run.status} ${run.lost}` : ""}`,
    action,
    as,
    text,
    open: ask.status === "asked",
    ask: id,
    putAway: () => store.putAwayAsk(project, id),
  };
}

const spoken = new WeakMap<MachineClient, Set<string>>();

function spokenOn(machine: MachineClient) {
  const known = spoken.get(machine);
  if (known) return known;
  const none = new Set<string>();
  spoken.set(machine, none);
  return none;
}

/**
 * Follows what this device asked for in the thread's project until its end was seen. One thing at a
 * time, and what has come to an end goes first.
 */
export function ActionNotice({
  project,
  onOpen,
}: {
  readonly project: string;
  /** The thread it stands in was meant, also when the app had opened it by itself. */
  readonly onOpen: () => void;
}) {
  const { machine, live } = useHost();
  const { pane, open } = useProjectPane();
  const state = useActions(machine, project);
  const covered = pane?.project === project && pane.view === "actions";
  const news = covered
    ? []
    : [
        ...state.runs
          .filter(({ mine, seen }) => mine && !seen)
          .map((item) => runNews(item, live, machine.actions)),
        ...state.asks
          .filter(({ seen }) => !seen)
          .map((item) => askNews(item, project, state.runs, live, machine.actions)),
      ];
  const shown = news.filter((item) => !item.open).at(-1) ?? news.at(-1);
  const text = shown && `${nameOf(shown.as)} · ${shown.text}`;
  useAnnouncedOnce(shown?.open ? undefined : text, shown?.key, spokenOn(machine));
  if (!shown || !text) return null;
  /** The row that has these words. */
  function rowOf({ action, as, run, ask }: News): OpenAction | undefined {
    const saved = state.actions?.find(({ id }) => id === action);
    if (saved && (run || (as && sameText(as, saved))))
      return { id: saved.id, command: saved.command, revision: state.revision };
    const id = run ?? (ask === undefined ? undefined : askRow(ask));
    return id === undefined ? undefined : { id, command: "" };
  }
  const sentence = !shown.run && !shown.open;
  return (
    <Notice
      tone="info"
      text={news.length > 1 ? `${text}${sentence ? "" : " ·"} ${news.length - 1} more` : text}
      action={
        <View style={[!sentence && styles.row, { gap: 0 }]}>
          <Button
            title="Details"
            variant="ghost"
            size="compact"
            onPress={() => {
              onOpen();
              open(project, "actions", rowOf(shown));
            }}
          />
          {shown.open ? null : (
            <Button title="Dismiss" variant="ghost" size="compact" onPress={shown.putAway} />
          )}
        </View>
      }
    />
  );
}
