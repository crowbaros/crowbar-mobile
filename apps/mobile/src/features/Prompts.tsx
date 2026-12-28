import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { Prompt } from "@crowbar/contracts";
import { Action, Copy, Field, Notice, styles } from "../design/theme";
import { useAction, useMachine } from "../layout/session";
import { choose, questionResponses } from "./content";
import type { promptAccess } from "./promptAccess";

type Props = { prompt: Prompt; thread: string; enabled: boolean };

export function PromptView({
  prompt,
  thread,
  access,
}: Omit<Props, "enabled"> & { access: ReturnType<typeof promptAccess> }) {
  const enabled = access === "enabled";
  if (prompt.type === "secret") {
    return access !== "denied" ? (
      <PrivateAnswer prompt={prompt} thread={thread} enabled={enabled} />
    ) : (
      <Copy>Private request · Answer on an authorized device.</Copy>
    );
  }
  return <Answer prompt={prompt} thread={thread} enabled={enabled} />;
}

function PrivateAnswer({
  prompt,
  thread,
  enabled,
}: Props & {
  prompt: Extract<Prompt, { type: "secret" }>;
}) {
  const { machine } = useMachine();
  const { busy, error, run } = useAction();
  const values = useRef(new Map<string, string>());
  const [ready, setReady] = useState(
    prompt.fields.every((field) => field.optional),
  );
  const [generation, reset] = useState(0);
  useEffect(() => {
    const pending = values.current;
    return () => pending.clear();
  }, []);
  function submit(provide: boolean) {
    void run(async () => {
      const entries = Object.fromEntries(values.current);
      values.current.clear();
      reset((n) => n + 1);
      setReady(prompt.fields.every((field) => field.optional));
      await machine.request({
        type: "answer_secret",
        prompt: prompt.id,
        thread,
        answer: provide
          ? { type: "provide", values: entries }
          : { type: "decline" },
      });
    }, "Could not confirm the private answer. Check the request on your machine.");
  }
  return (
    <View style={styles.group}>
      <Copy kind="label">Private request</Copy>
      <Copy>{prompt.reason}</Copy>
      <Copy kind="note">
        Never enter your CrowbarOS login or administrator password.
      </Copy>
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
            setReady(
              prompt.fields.every(
                (f) => f.optional || values.current.has(f.name),
              ),
            );
          }}
        />
      ))}
      <View style={styles.row}>
        <Action
          title="Send privately"
          disabled={!enabled || !ready || busy}
          onPress={() => submit(true)}
        />
        <Action
          title="Decline"
          disabled={!enabled || busy}
          onPress={() => submit(false)}
        />
      </View>
      <Notice text={error} />
    </View>
  );
}

function Answer({
  prompt,
  thread,
  enabled,
}: Props & { prompt: Exclude<Prompt, { type: "secret" }> }) {
  const { machine } = useMachine();
  const { busy, error, run } = useAction();
  const [selected, setSelected] = useState(new Map<string, string[]>());
  const [custom, setCustom] = useState(new Map<string, string>());
  function answer(answer: string, responses: Record<string, string> = {}) {
    void run(async () => {
      await machine.request({
        type: "answer",
        thread,
        prompt: prompt.id,
        answer,
        responses,
      });
    }, "Could not confirm your answer. Check whether the request is still waiting.");
  }
  if (prompt.type === "permission") {
    return (
      <View style={styles.group}>
        <Copy kind="label">{prompt.title}</Copy>
        {prompt.detail && (
          <Copy kind="code" selectable>
            {prompt.detail}
          </Copy>
        )}
        <View style={styles.row}>
          {prompt.answers.map((choice) => (
            <Action
              key={choice.id}
              title={choice.label}
              disabled={busy || !enabled}
              onPress={() => answer(choice.id)}
            />
          ))}
        </View>
        <Notice text={error} />
      </View>
    );
  }
  const responses = questionResponses(prompt.questions, selected, custom);
  return (
    <View style={styles.group}>
      {prompt.questions.map((q) => (
        <View key={q.id} style={styles.group}>
          <Copy kind="label">{q.prompt}</Copy>
          {q.multi_select && <Copy kind="note">Choose all that apply.</Copy>}
          {q.options.map((option) => (
            <Action
              key={option.id}
              title={option.label}
              disabled={busy || !enabled}
              selected={selected.get(q.id)?.includes(option.label) ?? false}
              onPress={() => {
                setCustom(new Map(custom).set(q.id, ""));
                setSelected(
                  new Map(selected).set(
                    q.id,
                    choose(
                      selected.get(q.id) ?? [],
                      option.label,
                      q.multi_select,
                    ),
                  ),
                );
              }}
            />
          ))}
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
      <Action
        title="Submit answer"
        disabled={!enabled || busy || !Object.values(responses).every(Boolean)}
        onPress={() => answer("reply", responses)}
      />
      <Notice text={error} />
    </View>
  );
}
