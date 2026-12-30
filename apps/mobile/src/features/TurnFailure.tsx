import { useEffect, useState } from "react";
import type { Turn } from "@crowbar/contracts";
import { Button, Copy, FailureCard, OutputText, OutputWell } from "../components/ui";
import { textWindow } from "./content";
import { useExpanded } from "./disclosures";
import { describeFailure } from "./failure";
import { useRecovery } from "./recovery";

/** The host sends an error whole, however long it is. */
const MOST_TEXT = 48_000;
/** A longer timer fires at once. */
const LONGEST_TIMER = 2 ** 31 - 1;

/** The time, kept until `at` has passed. */
function useNow(at: number | null) {
  const [now, setNow] = useState(() => Date.now());

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- follow the clock past the moment a usage limit ends
  useEffect(() => {
    if (at === null || now >= at * 1000) return;
    const left = Math.max(0, at * 1000 - Date.now());
    const timer = setTimeout(() => setNow(Date.now()), Math.min(left, LONGEST_TIMER));
    return () => clearTimeout(timer);
  }, [at, now]);

  return now;
}

/** Why a turn failed, and what the person can do about it here. */
export function TurnFailure({
  turn,
  onExpand,
}: {
  readonly turn: Turn;
  readonly onExpand?: () => void;
}) {
  const now = useNow(turn.details?.failure?.resets_at ?? null);
  const { tone, summary, error } = describeFailure(turn, now);
  const { retry, chooseModel, notes } = useRecovery(turn);
  const [expanded, setExpanded] = useExpanded(turn, "failure");

  function toggle() {
    if (!expanded) onExpand?.();
    setExpanded(!expanded);
  }

  return (
    <FailureCard
      tone={tone}
      summary={summary}
      notes={notes}
      actions={
        retry || chooseModel || error ? (
          <>
            {retry ? (
              <Button
                title={retry.underWay ? "Retrying…" : "Retry"}
                size="compact"
                loading={retry.underWay}
                disabled={retry.disabled && !retry.underWay}
                onPress={retry.run}
              />
            ) : null}
            {chooseModel ? (
              <Button
                title="Choose model"
                size="compact"
                disabled={chooseModel.disabled}
                onPress={chooseModel.run}
              />
            ) : null}
            {error ? (
              <Button
                title={expanded ? "Hide technical details" : "Show technical details"}
                size="compact"
                variant="ghost"
                onPress={toggle}
              />
            ) : null}
          </>
        ) : undefined
      }
    >
      {error && expanded ? <RawError text={error} /> : null}
    </FailureCard>
  );
}

function RawError({ text }: { readonly text: string }) {
  const { pieces, hidden } = textWindow(text, MOST_TEXT, false);
  return (
    <OutputWell>
      {pieces.map((piece, i) => (
        <OutputText key={i}>{piece}</OutputText>
      ))}
      {hidden ? <Copy kind="note">The rest is on your desktop.</Copy> : null}
    </OutputWell>
  );
}
