import { createContext, useContext, useRef, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { UnsupportedVersion, type Client, type MachineClient } from "@crowbar/client-runtime";
import type { AppearancePreference } from "../design/tokens";
import { Button, Notice, StatusPill, styles } from "../components/ui";

type Session = {
  client: Client;
  machine?: MachineClient;
  select: (id: string | undefined) => void;
  incoming: string;
  clearLink: () => void;
  appearance: AppearancePreference;
  setAppearance: (appearance: AppearancePreference) => void;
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
  const { machine, live, operate, registration, transport, cacheFailed, draftFailed } =
    useMachine();
  const isError = transport === "revoked" || transport === "unsupported";
  const isOffline = transport === "offline";
  const status =
    transport === "unsupported"
      ? UnsupportedVersion.guidance
      : transport === "revoked"
        ? "Could not authenticate. Check the clocks on both devices and retry. If access was revoked, pair again in Settings."
        : isOffline
          ? "Machine offline or asleep. Showing saved threads."
          : transport === "connecting"
            ? "Connecting…"
            : live
              ? operate
                ? "Live"
                : "Read only"
              : "Syncing…";
  const label = `${registration.name} · ${status}`;

  return (
    <View style={styles.group}>
      {isError ? (
        <Notice
          tone="error"
          text={label}
          action={
            <Button
              title="Retry"
              variant="secondary"
              size="compact"
              onPress={() => machine.retryAuthentication()}
            />
          }
        />
      ) : isOffline ? (
        <Notice tone="warn" text={label} />
      ) : (
        <View accessibilityLiveRegion="polite">
          <StatusPill
            label={label}
            tone={live ? (operate ? "live" : "neutral") : "neutral"}
            dot={live ? (operate ? "live" : "muted") : "muted"}
            multiline
          />
        </View>
      )}
      {draftFailed && (
        <Notice
          tone="error"
          text="Could not save your drafts. Free up storage before closing Crowbar."
        />
      )}
      {cacheFailed && (
        <Notice tone="error" text="Could not save recent turns. Check available storage." />
      )}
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
  return { busy, pending, error, run };
}
