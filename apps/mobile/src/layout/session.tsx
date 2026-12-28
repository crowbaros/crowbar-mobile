import {
  createContext,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  UnsupportedVersion,
  type Client,
  type MachineClient,
} from "@crowbar/client-runtime";
import type { Appearance } from "../design/theme";
import { Action, Copy } from "../design/theme";

type Session = {
  client: Client;
  machine?: MachineClient;
  select: (id: string | undefined) => void;
  incoming: string;
  clearLink: () => void;
  appearance: Appearance;
  setAppearance: (appearance: Appearance) => void;
};

export const SessionContext = createContext<Session | null>(null);
export function useSession() {
  const context = useContext(SessionContext);
  if (!context) throw new Error("No active session");
  return context;
}

export function useMachine() {
  const machine = useSession().machine!;
  const state = useSyncExternalStore(machine.subscribe, machine.getState);
  const live = state.sync === "live" && state.transport === "online";
  const operate = state.registration.scopes.includes("lever:operate");
  return { machine, ...state, live, operate };
}

export function Status() {
  const {
    machine,
    live,
    operate,
    registration,
    transport,
    cacheFailed,
    draftFailed,
  } = useMachine();
  const status =
    transport === "unsupported"
      ? UnsupportedVersion.guidance
      : transport === "revoked"
        ? "Could not authenticate. Check the clocks on both devices and retry. If access was revoked, pair again in Settings."
        : transport === "offline"
          ? "Machine offline or asleep. Showing saved threads."
          : transport === "connecting"
            ? "Connecting…"
            : live
              ? operate
                ? "Live"
                : "Read only"
              : "Syncing…";
  return (
    <>
      <Copy kind="note" accessibilityLiveRegion="polite">
        {registration.name} · {status}
      </Copy>
      {draftFailed && (
        <Copy kind="note" accessibilityRole="alert">
          Could not save your drafts. Free up storage before closing Crowbar.
        </Copy>
      )}
      {cacheFailed && (
        <Copy kind="note" accessibilityRole="alert">
          Could not save recent turns. Check available storage.
        </Copy>
      )}
      {(transport === "revoked" || transport === "unsupported") && (
        <Action title="Retry" onPress={() => machine.retryAuthentication()} />
      )}
    </>
  );
}

export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(
    action: () => Promise<void>,
    failure = "Could not confirm this action. Check the thread before trying again.",
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof UnsupportedVersion ? reason.message : failure);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
