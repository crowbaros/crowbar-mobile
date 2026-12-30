import { useState } from "react";
import { Alert, View } from "react-native";
import type { MachineClient } from "@crowbar/client-runtime";
import type { Wait } from "@crowbar/contracts";
import { Button, Copy, IconButton, ListRow, ListSection } from "../components/ui";
import { spacing, useTheme, type Appearance } from "../design/tokens";
import { useAction, useHost, useMachineValue } from "../layout/session";
import { useEnding } from "./endings";
import { useToday } from "./useToday";
import { sessionJobs, waitLines, waitsReader, waitTitle } from "./waitWords";

/** What will start a turn in the thread later. Undefined when Lever could not read that. Key by thread. */
export function useWaits(thread: string) {
  const [read] = useState(() => waitsReader(thread));
  const supported = useMachineValue((state) => state.registration.features.includes("delegation"));
  const waits = useMachineValue((state) => read(state.snapshot.waits));
  return { waits: supported ? waits : none, supported };
}
const none: readonly Wait[] = [];

/** A section of the Activity sheet. */
export function Waits({ thread }: { readonly thread: string }) {
  const { waits } = useWaits(thread);
  const { live } = useHost();
  if (!waits) return live ? <Unread /> : null;
  if (!waits.length) return null;
  return (
    <ListSection title={live ? "Waits" : "Last seen waiting for"}>
      {waits.map((wait) => (
        <WaitRow key={wait.id} wait={wait} />
      ))}
    </ListSection>
  );
}

function Unread() {
  const { machine } = useHost();
  const { run, busy, error } = useAction();
  return (
    <View style={{ gap: spacing.sm, alignItems: "flex-start" }}>
      <Copy kind="note">Lever could not read what this thread waits for.</Copy>
      {error ? <Copy kind="note">{error}</Copy> : null}
      <Button
        title="Try again"
        variant="secondary"
        size="compact"
        loading={busy}
        onPress={() =>
          // Its event brings them.
          void run(async () => {
            await machine.request({ type: "waits" });
          }, "That did not work either.")
        }
      />
    </View>
  );
}

/** Jobs can start and end while the question is up, and nobody has agreed to end those. */
function askAboutJobs(machine: MachineClient, shown: Wait, mode: Appearance, onAgreed: () => void) {
  function agree() {
    const { waits } = machine.getState().snapshot;
    const now = waits?.find(({ id, thread }) => id === shown.id && thread === shown.thread);
    if (now && now.note !== shown.note) askAboutJobs(machine, now, mode, onAgreed);
    else onAgreed();
  }
  Alert.alert(
    "Stop all Claude Code jobs in this thread?",
    sessionJobs(shown),
    [
      { text: "Stop all jobs", style: "destructive", onPress: agree },
      { text: "Cancel", style: "cancel" },
    ],
    { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
  );
}

function WaitRow({ wait }: { readonly wait: Wait }) {
  const { machine } = useHost();
  const { mode } = useTheme();
  const today = useToday();
  const { id, thread, ends_session_jobs: endsJobs } = wait;
  const { offered, underWay, problem, ask } = useEnding({ kind: "wait", thread, id });
  const title = waitTitle(wait, today);

  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <View style={{ flex: 1 }}>
        <ListRow
          title={title}
          subtitle={underWay ? "Stopping…" : (problem ?? waitLines(wait, today))}
          wholeSubtitle
        />
      </View>
      {/* Beside the row, which is one element to VoiceOver and would hide a button inside it. */}
      {offered ? (
        <View style={{ paddingRight: spacing.sm }}>
          <IconButton
            icon="stop.fill"
            accessibilityLabel={`Stop wait, ${title}`}
            variant="quiet"
            inSheet
            loading={underWay}
            onPress={endsJobs ? () => askAboutJobs(machine, wait, mode, ask) : ask}
          />
        </View>
      ) : null}
    </View>
  );
}
