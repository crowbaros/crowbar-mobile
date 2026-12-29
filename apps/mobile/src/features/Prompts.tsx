import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { Prompt } from "@crowbar/contracts";
import {
  Button,
  Copy,
  Field,
  ListChoiceRow,
  ListSection,
  PromptCard,
  styles,
} from "../components/ui";
import { useAction, useMachine } from "../layout/session";
import { choose, questionResponses } from "./content";
import type { promptAccess } from "./promptAccess";

type Props = { readonly prompt: Prompt; readonly thread: string; readonly enabled: boolean };

export function PromptView({
  prompt,
  thread,
  access,
}: Omit<Props, "enabled"> & { readonly access: ReturnType<typeof promptAccess> }) {
  const enabled = access === "enabled";
  if (prompt.type === "secret") {
    return access !== "denied" ? (
      <PrivateAnswer prompt={prompt} thread={thread} enabled={enabled} />
    ) : (
      <PromptCard
        kind="secret"
        eyebrow="Private request"
        title="Answer on an authorized device"
        subtitle="This device does not have permission to send private values."
      />
    );
  }
  return <Answer prompt={prompt} thread={thread} enabled={enabled} />;
}

function PrivateAnswer({
  prompt,
  thread,
  enabled,
}: Props & {
  readonly prompt: Extract<Prompt, { type: "secret" }>;
}) {
  const { machine } = useMachine();
  const { busy, error, run } = useAction();
  const [pendingAction, setPendingAction] = useState<"provide" | "decline" | null>(null);
  const values = useRef(new Map<string, string>());
  const [ready, setReady] = useState(prompt.fields.every((field) => field.optional));
  const [generation, reset] = useState(0);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- wipe in-memory secret values immediately on unmount
  useEffect(() => {
    const pending = values.current;
    return () => pending.clear();
  }, []);

  function submit(provide: boolean) {
    void run(async () => {
      setPendingAction(provide ? "provide" : "decline");
      const entries = Object.fromEntries(values.current);
      values.current.clear();
      reset((n) => n + 1);
      setReady(prompt.fields.every((field) => field.optional));
      const answer = provide
        ? ({ type: "provide", values: entries } as const)
        : ({ type: "decline" } as const);
      await machine.request({
        type: "answer_secret",
        prompt: prompt.id,
        thread,
        answer,
      });
    }, "Could not confirm the private answer. Check the request on your machine.").then(() =>
      setPendingAction(null),
    );
  }

  return (
    <PromptCard
      kind="secret"
      eyebrow="Private request"
      title={prompt.reason}
      subtitle="Never enter your CrowbarOS login or administrator password."
      error={error || undefined}
      actions={
        <>
          <Button
            title="Decline"
            variant="secondary"
            size="compact"
            disabled={!enabled || busy}
            loading={busy && pendingAction === "decline"}
            onPress={() => submit(false)}
          />
          <Button
            title="Send privately"
            variant="primary"
            size="compact"
            disabled={!enabled || !ready || busy}
            loading={busy && pendingAction === "provide"}
            onPress={() => submit(true)}
          />
        </>
      }
    >
      {prompt.fields.map((field) => (
        <Field
          key={field.name + ":" + generation}
          label={field.label + (field.optional ? " (optional)" : "")}
          secureTextEntry
          editable={enabled && !busy}
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          importantForAutofill="noExcludeDescendants"
          autoComplete="off"
          textContentType="none"
          onChangeText={(value) => {
            if (value) values.current.set(field.name, value);
            else values.current.delete(field.name);
            setReady(prompt.fields.every((f) => f.optional || values.current.has(f.name)));
          }}
        />
      ))}
    </PromptCard>
  );
}

function Answer({
  prompt,
  thread,
  enabled,
}: Props & { readonly prompt: Exclude<Prompt, { type: "secret" }> }) {
  const { machine } = useMachine();
  const { busy, error, run } = useAction();
  const [pendingChoice, setPendingChoice] = useState<string | null>(null);
  const [selected, setSelected] = useState(new Map<string, string[]>());
  const [custom, setCustom] = useState(new Map<string, string>());

  function answer(answerId: string, responses: Record<string, string> = {}) {
    void run(async () => {
      setPendingChoice(answerId);
      await machine.request({
        type: "answer",
        thread,
        prompt: prompt.id,
        answer: answerId,
        responses,
      });
    }, "Could not confirm your answer. Check whether the request is still waiting.").then(() =>
      setPendingChoice(null),
    );
  }

  if (prompt.type === "permission") {
    return (
      <PromptCard
        kind="permission"
        eyebrow="Permission request"
        title={prompt.title}
        detail={prompt.detail || undefined}
        error={error || undefined}
        actions={prompt.answers.map((choice, index) => (
          <Button
            key={choice.id}
            title={choice.label}
            variant={index === 0 ? "primary" : "secondary"}
            size="compact"
            disabled={busy || !enabled}
            loading={busy && pendingChoice === choice.id}
            onPress={() => answer(choice.id)}
          />
        ))}
      />
    );
  }

  const responses = questionResponses(prompt.questions, selected, custom);
  const singleQuestion = prompt.questions.length === 1;
  return (
    <PromptCard
      kind="question"
      eyebrow="Question"
      title={singleQuestion ? prompt.questions[0].prompt : "Questions"}
      error={error || undefined}
      actions={
        <Button
          title="Submit answer"
          variant="primary"
          size="compact"
          disabled={!enabled || busy || !Object.values(responses).every(Boolean)}
          loading={busy}
          onPress={() => answer("reply", responses)}
        />
      }
    >
      {prompt.questions.map((q) => (
        <View key={q.id} style={styles.group}>
          {!singleQuestion && <Copy kind="label">{q.prompt}</Copy>}
          {q.multi_select && <Copy kind="note">Choose all that apply.</Copy>}
          {q.options.length > 0 && (
            <ListSection>
              {q.options.map((option) => (
                <ListChoiceRow
                  key={option.id}
                  title={option.label}
                  multiSelect={q.multi_select}
                  disabled={busy || !enabled}
                  selected={selected.get(q.id)?.includes(option.label) ?? false}
                  onPress={() => {
                    setCustom(new Map(custom).set(q.id, ""));
                    setSelected(
                      new Map(selected).set(
                        q.id,
                        choose(selected.get(q.id) ?? [], option.label, q.multi_select),
                      ),
                    );
                  }}
                />
              ))}
            </ListSection>
          )}
          <Field
            label={q.options.length ? "Or write an answer" : "Answer"}
            value={custom.get(q.id) ?? ""}
            editable={enabled && !busy}
            onChangeText={(text) => {
              setSelected(new Map(selected).set(q.id, []));
              setCustom(new Map(custom).set(q.id, text));
            }}
          />
        </View>
      ))}
    </PromptCard>
  );
}
