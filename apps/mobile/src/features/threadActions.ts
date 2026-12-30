import { useSyncExternalStore } from "react";
import { Alert, Keyboard } from "react-native";
import * as Crypto from "expo-crypto";
import {
  Deletions,
  Forks,
  type Deleted,
  type ForkPoint,
  type MachineClient,
} from "@crowbar/client-runtime";
import type { Thread, Turn } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import { announcePoliteHint } from "../layout/platform";
import { useAccess, useHost, useMachineValue } from "../layout/session";
import { useThreadsUnderWay } from "./choices";
import { attachedIn, delegatesAtWork } from "./delegates";
import { latestReply } from "./latestReply";
import { waitingCount } from "./stateLabels";
import { threadMenu, type ThreadMenuState } from "./threadMenu";
import { createThreadTasks } from "./threadTasks";
import { threadTitle } from "./threadTitle";

function sayDeleted({ title, warning }: Deleted) {
  if (warning) Alert.alert(`Deleted “${title}”`, warning);
  else announcePoliteHint(`Deleted ${title}.`);
}

function createStores(machine: MachineClient) {
  return {
    deletions: new Deletions(machine, sayDeleted),
    forks: new Forks(machine, () => Crypto.randomUUID()),
    tasks: createThreadTasks(machine),
  };
}

const stores = new WeakMap<MachineClient, ReturnType<typeof createStores>>();

function storesFor(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const created = createStores(machine);
  stores.set(machine, created);
  return created;
}

/** The place in another thread that a fork was made from. */
export type ForkOf = NonNullable<NonNullable<Thread["history"]>["fork_of"]>;

/** Opens a fork, unless the person has gone elsewhere since they asked for it. */
export type OpenFork = (fork: string) => boolean;

function useStores() {
  return storesFor(useHost().machine);
}

export function useDeletions() {
  const { deletions } = useStores();
  return useSyncExternalStore(deletions.subscribe, deletions.all);
}

export function useForkState() {
  const { forks } = useStores();
  return useSyncExternalStore(forks.subscribe, forks.get);
}

export function useLeftCopy(fork: string) {
  const { forks } = useStores();
  const left = useSyncExternalStore(forks.subscribe, forks.getLeftCopies).has(fork);
  return { left, forget: () => forks.forgetLeftCopy(fork) };
}

/** What went wrong with the last thing that was asked of the thread, and how to be rid of it. */
export function useThreadProblem(thread: string | undefined) {
  const { deletions, forks, tasks } = useStores();
  const fork = useForkState();
  const deletion = useDeletions().get(thread ?? "");
  const problem = useSyncExternalStore(tasks.subscribe, tasks.problems).get(thread ?? "");
  if (fork?.thread === thread && fork?.status === "unconfirmed")
    return { text: "Could not confirm the fork.", canRepeat: true, dismiss: () => forks.forget() };
  if (fork?.thread === thread && fork?.status === "refused")
    return { text: fork.reason, dismiss: () => forks.forget() };
  if (thread && deletion?.status === "failed")
    return { text: deletion.reason, dismiss: () => deletions.forget(thread) };
  if (thread && problem) return { ...problem, dismiss: () => tasks.say(thread, null) };
  return undefined;
}

export function useThreadActions() {
  const { machine } = useHost();
  const { mode } = useTheme();
  const { deletions, forks, tasks } = storesFor(machine);

  function clear(thread: string) {
    deletions.forget(thread);
    tasks.say(thread, null);
  }

  /** Only the last thing asked of a thread has a say. */
  function begin(thread: string) {
    if (forks.get()?.thread === thread) forks.hide();
    clear(thread);
  }

  function opened(fork: string | null, open: OpenFork) {
    if (fork && !open(fork)) announcePoliteHint("The fork is in Threads.");
  }

  /** Asking for a fork that is not confirmed once more finds the same one, so that is not forgotten. */
  async function forkAt(point: ForkPoint, text: string, open: OpenFork) {
    clear(point.thread);
    const fork = await forks.ask(point, text);
    opened(fork, open);
    return fork !== null;
  }

  return {
    forkAt,

    /** `onConfirm` comes before the request. The machine is the one that was selected at the question. */
    confirmDelete(thread: Thread, onConfirm?: () => void) {
      Keyboard.dismiss();
      Alert.alert(
        "Delete this thread?",
        `“${threadTitle(thread)}”\n\nThis removes the draft, messages, answers, notes, saved attachments and record of acts. Lever asks the harness to delete its session. Project files stay in place. You can’t undo deletion or recall messages already sent.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete thread",
            style: "destructive",
            onPress: () => {
              onConfirm?.();
              begin(thread.id);
              void deletions.ask(thread.id);
            },
          },
        ],
        { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
      );
    },

    /** Calls off a delete that waits for windows. */
    keepThread: (thread: string) => deletions.keep(thread),

    async forkAgain(open: OpenFork) {
      opened(await forks.again(), open);
    },

    /** A menu can stay open for longer than the thread that this one came from. */
    openOriginal(thread: string, from: ForkOf, open: (id: string, turn: string) => void) {
      if (machine.getState().snapshot.threads.some(({ id }) => id === from.thread))
        return open(from.thread, from.turn);
      begin(thread);
      tasks.say(thread, "The original thread is gone.", "info");
    },

    /** Through `reply` if the person was shown one, and else through the newest. */
    async fork(thread: string, reply: string | undefined, open: OpenFork) {
      clear(thread);
      const found = reply ? { turn: reply } : await latestReply(machine, thread);
      if ("problem" in found) {
        begin(thread);
        return tasks.say(thread, found.problem);
      }
      const { turn } = found;
      await forkAt({ thread, turn, part: { type: "reply" }, before: false }, "", open);
    },

    /** `turns` and `finished` as the menu showed them. */
    async finish(thread: string, turns: number, finished: boolean) {
      begin(thread);
      if (!(await tasks.finish(thread, turns, finished))) return;
      announcePoliteHint(finished ? "Thread finished" : "Thread active");
    },

    retitle(thread: Thread) {
      begin(thread.id);
      void tasks.retitle(thread);
    },
  };
}

function queuedThreads(turns: readonly Turn[]) {
  const ids = turns.flatMap((turn) => (waitingCount(turn.thread, [turn]) ? [turn.thread] : []));
  // As text, so that a streamed word that changes nothing here renders nothing.
  return JSON.stringify(Array.from(new Set(ids)));
}

/** Builds the menu of any thread as things stand. */
export function useThreadMenu() {
  const { live, operate, transport } = useAccess();
  const threads = useMachineValue((state) => state.snapshot.threads);
  const projects = useMachineValue((state) => state.snapshot.projects);
  const supported = useMachineValue((state) => state.registration.features.includes("history"));
  const queued = useMachineValue((state) => queuedThreads(state.snapshot.turns));
  const underWay = useThreadsUnderWay();
  const deletions = useDeletions();
  const fork = useForkState();
  const forking = fork?.status === "asked" || fork?.status === "again";
  return (
    thread: Thread,
    { place, busy, reply }: Pick<ThreadMenuState, "place" | "reply"> & { readonly busy: boolean },
  ) => {
    const deletion = deletions.get(thread.id);
    return threadMenu(thread, {
      place,
      operate,
      held: !live || busy,
      advanced: supported && transport !== "revoked",
      queued: (JSON.parse(queued) as string[]).includes(thread.id),
      underWay: underWay.has(thread.id),
      forking,
      deleting: deletion?.status === "deleting" && !deletion.slow,
      projectArchived: projects.some(
        ({ id, details }) => id === thread.project && Boolean(details?.archived),
      ),
      reply,
      delegate: {
        child: thread.delegation !== undefined,
        attachedIn: attachedIn(threads, thread.id),
        atWork: delegatesAtWork(threads, thread.id),
      },
      original: threads.find(({ id }) => id === thread.history?.fork_of?.thread),
    });
  };
}
