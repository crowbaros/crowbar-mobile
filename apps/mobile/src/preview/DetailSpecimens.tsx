import { useState } from "react";
import { View } from "react-native";
import { State } from "@crowbar/contracts";
import {
  ActivityLine,
  Copy,
  DisclosureStack,
  HarnessMark,
  HarnessRail,
  ListRow,
  ListSection,
  ListSwitchRow,
  StatusPill,
  styles,
  SuggestionChip,
} from "../components/ui";
import { compactionStates } from "../features/stateLabels";

const harnesses = [
  { kind: "codex", name: "Codex" },
  { kind: "claude-code", name: "Claude Code" },
  { kind: "opencode", name: "OpenCode" },
  { kind: "antigravity", name: "Antigravity" },
  { kind: "acp", name: "Local agent" },
];

/** What a host with `details` adds to rows, turns and the model sheet. */
export function DetailSpecimens({ since }: { readonly since: number }) {
  const [fast, setFast] = useState(true);
  const [shown, setShown] = useState("codex");
  const [last, setLast] = useState("Nothing chosen yet");
  return (
    <View style={styles.group}>
      <Copy kind="label" accessibilityRole="header">
        Harness marks and details
      </Copy>
      <ListSection>
        {harnesses.map(({ kind, name }) => (
          <ListRow
            key={kind}
            title="Check the platform signs"
            subtitle={`${name} · 4h`}
            mark={{
              icon: <HarnessMark kind={kind} name={name} size={14} tone="muted" />,
              label: `on ${name}`,
            }}
          />
        ))}
        <ListRow
          key="titling"
          title="Group the stops by the tram"
          titling
          statusLabel="a title is being written"
          subtitle="GPT-6.3 · now"
        />
        <ListRow
          key="finished"
          title="Choose colors for the route map"
          subtitle="GPT-6.3 · 25m"
          statusLabel="Finished"
          trailing={<StatusPill label="Finished" />}
        />
        <ListSwitchRow
          key="fast"
          title="Fast"
          subtitle="Faster replies that can use more credits."
          value={fast}
          onChange={setFast}
        />
        <ListSwitchRow
          key="changing"
          title="Fast, changing"
          value
          loading
          disabled
          onChange={() => {}}
        />
        <ListSwitchRow key="unknown" title="Fast, unknown" value={null} onChange={() => {}} />
      </ListSection>
      <View style={{ flexDirection: "row" }}>
        <HarnessRail
          items={harnesses.map(({ kind, name }) => ({
            id: kind,
            kind,
            name,
            active: kind === "codex",
          }))}
          shown={shown}
          onShow={setShown}
        />
      </View>
      <DisclosureStack>
        {State.options.map((state) => {
          const running = state === "running";
          return (
            <ActivityLine
              key={state}
              icon="arrow.down.right.and.arrow.up.left"
              title={compactionStates[state].label}
              tone={compactionStates[state].tone}
              active={running}
              since={running ? since : undefined}
            />
          );
        })}
      </DisclosureStack>
      <SuggestionChip
        text="Now add the night buses that stop at Central Station after midnight, and mark the ones that need a ticket from the machine."
        onTake={() => setLast("Suggestion taken")}
        onDismiss={() => setLast("Suggestion dismissed")}
      />
      <Copy kind="note">{last}</Copy>
    </View>
  );
}
