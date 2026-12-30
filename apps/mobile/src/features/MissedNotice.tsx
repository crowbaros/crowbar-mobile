import { useSyncExternalStore } from "react";
import { Button, Notice } from "../components/ui";
import { missedLabel, useStops } from "./stops";

/** Says which messages had left the queue before they could be taken back. */
export function MissedNotice({
  thread,
  dismissible = false,
}: {
  readonly thread: string;
  /** Where nothing else ends the notice. */
  readonly dismissible?: boolean;
}) {
  const { stops } = useStops();
  const missed = useSyncExternalStore(stops.subscribe, () => stops.missed(thread));
  if (!missed) return null;
  return (
    <Notice
      tone="info"
      text={missedLabel(missed)}
      action={
        dismissible ? (
          <Button
            title="Dismiss"
            variant="ghost"
            size="compact"
            onPress={() => stops.forgetMissed(thread)}
          />
        ) : undefined
      }
    />
  );
}
