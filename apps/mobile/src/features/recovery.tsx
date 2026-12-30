import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import { Alert } from "react-native";
import { hasDraft, Retries, type MachineClient, type StopFailure } from "@crowbar/client-runtime";
import type { Turn } from "@crowbar/contracts";
import { useTheme } from "../design/tokens";
import { announcePoliteHint } from "../layout/platform";
import { useAccess, useLatestTurn, useMachineValue } from "../layout/session";
import { useThreadChange } from "./choices";
import type { TurnRef } from "./disclosures";
import { canRetryNow, recoveryFor } from "./failure";

export type Recovery = {
  readonly retry?: {
    readonly disabled: boolean;
    readonly underWay: boolean;
    readonly run: () => void;
  };
  readonly chooseModel?: { readonly disabled: boolean; readonly run: () => void };
  readonly notes: readonly string[];
};

const CONTINUE =
  "Continue from where you stopped. Check what already finished, and do not repeat it.";

function problemOf(failure: StopFailure) {
  if (failure.cause === "unconfirmed")
    return "Not confirmed. Check the thread before trying again.";
  if (failure.cause === "unanswered")
    return "Not sent. No answer came from your machine, so you can try again.";
  return `Not sent. ${failure.reason}`;
}

const stores = new WeakMap<MachineClient, Retries>();

function retriesFor(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const created = new Retries(machine, (failure) => announcePoliteHint(problemOf(failure)));
  stores.set(machine, created);
  return created;
}

type Recoveries = {
  readonly retries: Retries;
  /** The turn whose question is on screen, or comes up by itself if the host has one. */
  readonly asking: string | undefined;
  readonly retry: (target: TurnRef) => void;
  readonly chooseModel: () => void;
};

const RecoveryContext = createContext<Recoveries | undefined>(undefined);

type Way = {
  readonly machine: MachineClient;
  readonly retries: Retries;
  readonly changes: ReturnType<typeof useThreadChange>["changes"];
  readonly mode: "Light" | "Dark";
  /** Asked once the host has answered, because the person can have left by then. */
  readonly inFront: () => boolean;
  readonly onEngage: () => void;
  /** Call the result once the message is sent. */
  readonly followSend: () => (() => void) | undefined;
  readonly setAsking: (turn: string | undefined) => void;
};

/** What is true now counts, also when the question is answered. */
async function retryTurn(target: TurnRef, way: Way, agreed?: string) {
  const { machine, retries, changes, inFront, onEngage, followSend, setAsking } = way;
  onEngage();
  const offer = retries.offer(target);
  if (!offer || !canRetryNow(machine, target)) return setAsking(undefined);
  const ask = retries.asked(target) ?? offer.warning;
  // From the start, or a question of the host's would flash up in the card before it is on screen.
  setAsking(target.turn);
  if (ask !== null && ask !== agreed) return question(target, way, ask);
  const follow = followSend();
  let outcome: Awaited<ReturnType<Retries["send"]>> | undefined;
  await changes.whileSending(target.thread, async () => {
    outcome = await retries.send(target, ask !== null);
  });
  if (outcome === "asks" && inFront()) return void retryTurn(target, way);
  setAsking(undefined);
  if (outcome === "sent") follow?.();
}

function question(target: TurnRef, way: Way, ask: string) {
  const { machine, retries, mode, inFront, setAsking } = way;
  const key = "thread:" + target.thread;
  const isEmpty = () => !hasDraft(machine.getState().drafts, key);
  function leave() {
    setAsking(undefined);
    retries.forget(target);
  }
  function continueInstead() {
    leave();
    if (!isEmpty()) return;
    machine.draft(key, CONTINUE);
    announcePoliteHint("Message written. Check it, then send.");
  }
  Alert.alert(
    "Retry this message?",
    ask,
    [
      {
        text: "Retry anyway",
        // The thread can have been left from under the question, which then waits in its turn.
        onPress: () => void (inFront() ? retryTurn(target, way, ask) : setAsking(undefined)),
      },
      ...(isEmpty() ? [{ text: "Continue instead", onPress: continueInstead }] : []),
      { text: "Cancel", style: "cancel", onPress: leave },
    ],
    { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
  );
}

/** Sends a failed turn's message again. It outlives rows, which unmount as they scroll away. */
export function RecoveryProvider({
  thread,
  inFront,
  onEngage,
  onChooseModel,
  followSend,
  children,
}: Pick<Way, "inFront" | "onEngage" | "followSend"> & {
  readonly thread: string;
  readonly onChooseModel: () => void;
  readonly children: ReactNode;
}) {
  const { machine } = useAccess();
  const { mode } = useTheme();
  const { changes } = useThreadChange(thread);
  const [asking, setAsking] = useState<string>();
  const retries = retriesFor(machine);

  function retry({ turn }: TurnRef) {
    const target = { thread, turn };
    void retryTurn(target, {
      machine,
      retries,
      changes,
      mode,
      inFront,
      onEngage,
      followSend,
      setAsking,
    });
  }

  function chooseModel() {
    onEngage();
    onChooseModel();
  }

  return (
    <RecoveryContext.Provider value={{ retries, asking, retry, chooseModel }}>
      {children}
    </RecoveryContext.Provider>
  );
}

/** The ways on from a turn, and what to say about them. The question comes up by itself. */
export function useRecovery(turn: Turn): Recovery {
  const recoveries = useContext(RecoveryContext);
  if (!recoveries) throw new Error("RecoveryProvider missing");
  const { retries, asking, retry, chooseModel } = recoveries;
  const { live, transport } = useAccess();
  const registration = useMachineValue((state) => state.registration);
  const thread = useMachineValue(({ snapshot }) =>
    snapshot.threads.find(({ id }) => id === turn.thread),
  );
  const newest = useLatestTurn(turn.thread)?.turn === turn.turn;
  const { change } = useThreadChange(turn.thread);
  const state = useSyncExternalStore(retries.subscribe, () => retries.get(turn));
  const recovery = recoveryFor({
    turn,
    thread,
    access: { registration, transport },
    newest,
    live,
    busy: change !== undefined && change.status !== "failed",
  });
  const news =
    state?.status === "failed"
      ? problemOf(state.failure)
      : state?.status === "asks" && asking !== turn.turn
        ? `Not sent yet. ${state.ask}`
        : undefined;
  return {
    retry: recovery.retry && {
      ...recovery.retry,
      underWay: state?.status === "underWay",
      run: () => retry(turn),
    },
    chooseModel: recovery.chooseModel && { ...recovery.chooseModel, run: chooseModel },
    notes: recovery.retry && news ? [...recovery.notes, news] : recovery.notes,
  };
}
