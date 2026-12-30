import {
  createContext,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { View } from "react-native";
import {
  UnsupportedVersion,
  type Client,
  type MachineClient,
  type MachineState,
} from "@crowbar/client-runtime";
import type { AppearancePreference } from "../design/tokens";
import { ConnectionIndicator, Notice, ReturnSendsContext, styles } from "../components/ui";
import { connectionCopy, SettledConnection } from "./connection";
import { announcePoliteHint } from "./platform";

type Session = {
  client: Client;
  machine?: MachineClient;
  select: (id: string | undefined) => void;
  incoming: string;
  clearLink: () => void;
  appearance: AppearancePreference;
  setAppearance: (appearance: AppearancePreference) => void;
  streamHaptics: boolean;
  setStreamHaptics: (on: boolean) => void;
  returnSends: boolean;
  setReturnSends: (on: boolean) => void;
};

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({
  value,
  children,
}: {
  readonly value: Session;
  readonly children: ReactNode;
}) {
  return (
    <SessionContext.Provider value={value}>
      <ReturnSendsContext.Provider value={value.returnSends}>
        {children}
      </ReturnSendsContext.Provider>
    </SessionContext.Provider>
  );
}

export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error("No active session");
  return context;
}

/** The connection, without a re-render for every streamed token. */
export function useHost() {
  const machine = useSession().machine!;
  const live = useSyncExternalStore(machine.subscribe, () => {
    const { sync, transport } = machine.getState();
    return sync === "live" && transport === "online";
  });
  return { machine, live };
}

/** Re-renders only when the selected value changes, so never select a freshly built object. */
export function useMachineValue<Value>(select: (state: MachineState) => Value) {
  const machine = useSession().machine!;
  return useSyncExternalStore(machine.subscribe, () => select(machine.getState()));
}

export function useAccess() {
  const { machine, live } = useHost();
  const transport = useMachineValue((state) => state.transport);
  const operate = useMachineValue((state) => state.registration.scopes.includes("lever:operate"));
  return { machine, live, operate, transport };
}

export function useTurnIds(thread: string) {
  const machine = useSession().machine!;
  return useSyncExternalStore(machine.subscribe, () => machine.threadTurns(thread).ids);
}

export function useTurn(thread: string, turn: string) {
  const machine = useSession().machine!;
  return useSyncExternalStore(machine.subscribe, () => machine.threadTurns(thread).byId.get(turn));
}

export function useLatestTurn(thread: string) {
  const { machine } = useHost();
  const turn = useTurnIds(thread).at(-1) ?? "";
  const state = useSyncExternalStore(
    machine.subscribe,
    () => machine.threadTurns(thread).byId.get(turn)?.state,
  );
  return state && { turn, state };
}

const connections = new WeakMap<MachineClient, SettledConnection>();

function connectionFor(machine: MachineClient) {
  const known = connections.get(machine);
  if (known) return known;
  const connection = new SettledConnection(machine, announcePoliteHint);
  connections.set(machine, connection);
  return connection;
}

function useConnection() {
  const connection = connectionFor(useSession().machine!);
  const kind = useSyncExternalStore(connection.subscribe, connection.getState);
  return { connection, kind };
}

/** Why there has been no connection for longer than a moment. */
export function useAway() {
  const { kind } = useConnection();
  return kind === null || kind === "live" || kind === "read-only" ? undefined : kind;
}

export function ConnectionTitle({
  title,
  align,
  barButtons,
  onSettings,
}: {
  readonly title: string;
  readonly align?: "center" | "leading";
  readonly barButtons?: number;
  readonly onSettings?: () => void;
}) {
  const machine = useSession().machine!;
  const { connection, kind } = useConnection();
  const name = useSyncExternalStore(machine.subscribe, () => machine.getState().registration.name);
  const { tone, status, spoken, detail, action } = connectionCopy(kind);
  return (
    <ConnectionIndicator
      title={title}
      machine={name}
      status={status}
      tone={tone}
      align={align}
      barButtons={barButtons}
      accessibilityLabel={`${title}, ${name}, ${spoken}`}
      menuTitle={`${name}\n${detail}`}
      items={[
        ...(action ? [{ id: "recover", title: action, icon: "arrow.clockwise" }] : []),
        ...(onSettings ? [{ id: "settings", title: "Settings", icon: "gearshape" }] : []),
        ...(!action && !onSettings ? [{ id: "status", title: spoken, disabled: true }] : []),
      ]}
      onSelect={(id) => {
        if (id === "recover") connection.recover();
        else onSettings?.();
      }}
    />
  );
}

export function StorageNotice() {
  const cacheFailed = useMachineValue((state) => state.cacheFailed);
  const draftFailed = useMachineValue((state) => state.draftFailed);
  if (!cacheFailed && !draftFailed) return null;
  return (
    <View style={styles.group}>
      {draftFailed && (
        <Notice text="Could not save your drafts. Free up storage before closing Crowbar." />
      )}
      {cacheFailed && <Notice text="Could not save recent turns. Check available storage." />}
    </View>
  );
}

export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function run(
    action: () => Promise<void>,
    failure = "Could not confirm this action. Check the thread before trying again.",
    tag?: string,
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setPending(tag ?? null);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof UnsupportedVersion ? reason.message : failure);
    }
    lock.current = false;
    setBusy(false);
    setPending(null);
  }
  /** For what the person starts next by another way, which this failure says nothing about. */
  const forgetError = () => setError("");
  return { busy, pending, error, run, forgetError };
}
