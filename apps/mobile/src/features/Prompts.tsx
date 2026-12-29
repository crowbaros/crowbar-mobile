import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { Keyboard } from "react-native";
import type { MachineClient } from "@crowbar/client-runtime";
import type { Prompt, Thread } from "@crowbar/contracts";
import {
  Button,
  Copy,
  Field,
  ListChoiceRow,
  ListRows,
  PromptCard,
  PromptChip,
  PromptDock,
  PromptInset,
  type PromptKind,
} from "../components/ui";
import { announcePoliteHint } from "../layout/platform";
import { useAccess, useAction, useHost, useMachineValue } from "../layout/session";
import { privateValues, type PrivateEntry } from "./privateValues";
import { accessNote, promptAccess, type PromptAccess } from "./promptAccess";
import { permissionAnswers } from "./promptAnswers";
import {
  createPromptDrafts,
  pickOption,
  pickOther,
  questionDraft,
  questionResponses,
  queueView,
  waitingFor,
  waitingKind,
  waitingSummary,
  type Waiting,
} from "./promptQueue";
import { desktopWaits } from "./stateLabels";

const draftsOf = new WeakMap<MachineClient, ReturnType<typeof createPromptDrafts>>();

function usePromptDrafts() {
  const { machine } = useHost();
  const drafts = draftsOf.get(machine) ?? createPromptDrafts(machine);
  draftsOf.set(machine, drafts);
  return drafts;
}

function cardKind(item: Waiting): PromptKind {
  if (item.type === "desktop") return "desktop-wait";
  return item.prompt.type === "questions" ? "question" : item.prompt.type;
}

/** What every card needs to stand among the others that wait. */
type Frame = Pick<
  Parameters<typeof PromptCard>[0],
  "kind" | "label" | "position" | "hidden" | "onCollapse"
>;

/** Tells VoiceOver what came up while the thread was in front, by itself or as its turn came. */
function useArrivals(
  thread: string,
  items: readonly Waiting[],
  current: Waiting | undefined,
  watching: boolean,
) {
  const known = useRef({ thread, keys: new Set(items.map(({ key }) => key)), at: current?.key });

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- announce requests that arrive, or come to the front, while this thread is open
  useEffect(() => {
    const { keys, thread: before, at } = known.current;
    const news =
      before === thread
        ? items.filter((item) => !keys.has(item.key) || (item === current && item.key !== at))
        : [];
    known.current = { thread, keys: new Set(items.map(({ key }) => key)), at: current?.key };
    if (watching) for (const item of news) announcePoliteHint(waitingSummary(item));
  }, [thread, items, current, watching]);
}

/** Everything `thread` waits for, one at a time, above the rest of the dock. */
export function Prompts({
  thread,
  watching,
  onEngage,
  status,
  children,
}: {
  readonly thread: Pick<Thread, "id" | "pending" | "desktop_waiting">;
  /** The screen is focused and the app is in the foreground. */
  readonly watching: boolean;
  readonly onEngage: () => void;
  /** What the thread is doing, right above the composer. */
  readonly status?: ReactNode;
  readonly children?: ReactNode;
}) {
  const { live, transport } = useAccess();
  const scopes = useMachineValue((state) => state.registration.scopes);
  const epoch = useMachineValue((state) => state.cursor?.epoch);
  const drafts = usePromptDrafts();
  const closed = useSyncExternalStore(drafts.subscribe, drafts.closed);
  const items = waitingFor(thread, epoch);
  const [shown, setShown] = useState<string>();
  const { current, at, collapsed, arrived } = queueView(items, closed, shown);
  // Held by key, so that a request that sorts before this one can't slip under a finger. A desktop
  // wait has nothing to press, so it makes way for one unless the person turned to it.
  if (current?.type === "prompt" && current.key !== shown) setShown(current.key);
  useArrivals(thread.id, items, current, watching);

  function collapse() {
    onEngage();
    Keyboard.dismiss();
    drafts.close(items);
  }

  function expand() {
    onEngage();
    if (arrived[0]) setShown(arrived[0].key);
    drafts.open(items);
  }

  if (!current) return <PromptDock status={status}>{children}</PromptDock>;

  // All of them stay mounted: a private value lives only in its card, and so does an answer that
  // is on its way.
  const cards = items.map((item) => {
    const frame = {
      kind: cardKind(item),
      label: waitingKind(item),
      hidden: item !== current,
      onCollapse: collapse,
      position:
        items.length > 1
          ? {
              at: at + 1,
              of: items.length,
              onNext: () => {
                onEngage();
                Keyboard.dismiss();
                setShown(items[(at + 1) % items.length]!.key);
              },
            }
          : undefined,
    };
    if (item.type === "desktop")
      return (
        <PromptCard
          key={item.key}
          {...frame}
          title={desktopWaits[item.wait]}
          subtitle="Approve or cancel this request on your CrowbarOS machine."
        />
      );
    return (
      <PromptView
        key={item.key}
        id={item.key}
        prompt={item.prompt}
        thread={thread.id}
        access={promptAccess(item.prompt.type, scopes, transport, live && watching)}
        frame={frame}
        onEngage={onEngage}
      />
    );
  });

  return (
    <PromptDock
      card={cards}
      collapsed={collapsed}
      status={status}
      onUse={onEngage}
      chip={({ compact, open }) => (
        <PromptChip
          kind={cardKind(arrived[0] ?? current)}
          label={waitingSummary(arrived[0] ?? current)}
          waiting={items.length}
          arrived={arrived.length}
          compact={compact}
          onExpand={() => {
            open();
            expand();
          }}
        />
      )}
    >
      {children}
    </PromptDock>
  );
}

type Props<Type extends Prompt["type"] = Prompt["type"]> = {
  /** Where the answers in progress are kept. */
  readonly id: string;
  readonly prompt: Extract<Prompt, { type: Type }>;
  readonly thread: string;
  readonly access: PromptAccess;
  readonly frame: Frame;
  readonly onEngage: () => void;
};

function PromptView({ prompt, ...props }: Props) {
  if (prompt.type === "permission") return <Permission prompt={prompt} {...props} />;
  if (prompt.type === "questions") return <Questions prompt={prompt} {...props} />;
  // Unmounting the fields is what clears them when access goes.
  if (props.access === "denied")
    return (
      <PromptCard
        {...props.frame}
        title={prompt.reason}
        status={accessNote("secret", "denied", true)}
      />
    );
  return <PrivateAnswer prompt={prompt} {...props} />;
}

/** Says a failed answer aloud too, because the card shows it away from the button. */
async function announced(answer: Promise<void>, failure: string) {
  try {
    await answer;
  } catch (reason) {
    announcePoliteHint(failure);
    throw reason;
  }
}

/** Sends one answer. Once the host has taken it, the card only waits to be removed. */
function useAnswer({
  thread,
  prompt,
  access,
  onEngage,
}: Omit<Props, "prompt"> & { readonly prompt: Pick<Prompt, "id" | "type"> }) {
  const { machine, live } = useHost();
  const { busy, pending, error, run } = useAction();
  const [taken, setTaken] = useState(false);

  function answer(id: string, responses: Record<string, string> = {}) {
    onEngage();
    const failure = "Could not confirm your answer. If the request stays, try again.";
    void run(
      async () => {
        const sent = machine.request({
          type: "answer",
          thread,
          prompt: prompt.id,
          answer: id,
          responses,
        });
        await announced(
          sent.then(() => {}),
          failure,
        );
        setTaken(true);
      },
      failure,
      id,
    );
  }

  return {
    answer,
    error: error || undefined,
    pending: taken ? undefined : pending,
    enabled: access === "enabled" && !busy && !taken,
    status: accessNote(prompt.type, access, live),
  };
}

function Permission(props: Props<"permission">) {
  const { prompt, access, frame } = props;
  const { answer, enabled, pending, error, status } = useAnswer(props);
  const answers = permissionAnswers(prompt.answers);
  return (
    <PromptCard
      {...frame}
      title={prompt.title}
      notes={answers.flatMap(({ title, warning }) => (warning ? [`${title}: ${warning}`] : []))}
      detail={prompt.detail || undefined}
      status={status}
      error={error}
      actions={
        access === "denied"
          ? undefined
          : answers.map(({ id, title, main }) => (
              <Button
                key={id}
                title={title}
                variant={main ? "primary" : "secondary"}
                disabled={!enabled}
                loading={pending === id}
                onPress={() => answer(id)}
              />
            ))
      }
    />
  );
}

function Questions(props: Props<"questions">) {
  const { id, prompt, access, frame, onEngage } = props;
  const { questions } = prompt;
  const { answer, enabled, pending, error, status } = useAnswer(props);
  const drafts = usePromptDrafts();
  const progress = useSyncExternalStore(drafts.subscribe, () => drafts.progress(id));
  const [opened, setOpened] = useState<string>();
  const responses = questionResponses(questions, progress);
  const answered = Object.values(responses).filter(Boolean).length;
  const single = questions.length === 1;

  return (
    <PromptCard
      {...frame}
      title={single ? questions[0]!.prompt : undefined}
      status={
        status ??
        (single || answered === questions.length
          ? undefined
          : `${answered} of ${questions.length} answered`)
      }
      error={error}
      actions={
        access === "denied"
          ? undefined
          : [
              <Button
                key="submit"
                title={single ? "Submit answer" : "Submit answers"}
                variant="primary"
                disabled={!enabled || answered < questions.length}
                loading={pending === "reply"}
                onPress={() => answer("reply", responses)}
              />,
            ]
      }
    >
      {questions.map((question) => {
        const { options, multi_select: multi } = question;
        const own = questionDraft(progress, question);
        const set = (next: typeof own) => {
          onEngage();
          drafts.answer(id, question.id, next);
        };
        return (
          <QuestionGroup
            key={question.id}
            title={single ? undefined : question.prompt}
            hint={multi ? "Choose all that apply." : undefined}
          >
            {options.length > 0 && (
              <ListRows>
                {options.map((option) => (
                  <ListChoiceRow
                    key={option.id}
                    title={option.label}
                    answer
                    multiSelect={multi}
                    disabled={!enabled}
                    selected={own.selected.includes(option.label)}
                    onPress={() => set(pickOption(own, option.label, multi))}
                  />
                ))}
                <ListChoiceRow
                  key="other"
                  title="Other…"
                  answer
                  multiSelect={multi}
                  disabled={!enabled}
                  selected={own.other}
                  onPress={() => {
                    setOpened(question.id);
                    set(pickOther(own, multi));
                  }}
                />
              </ListRows>
            )}
            {own.other && (
              <PromptInset>
                <Field
                  label="Your answer"
                  multiline
                  autoFocus={opened === question.id}
                  // It would take the keyboard again each time its card comes back.
                  onBlur={() => setOpened(undefined)}
                  value={own.text}
                  editable={enabled}
                  onChangeText={(text) => set({ ...own, text })}
                />
              </PromptInset>
            )}
          </QuestionGroup>
        );
      })}
    </PromptCard>
  );
}

function QuestionGroup({
  title,
  hint,
  children,
}: {
  readonly title?: string;
  readonly hint?: string;
  readonly children: ReactNode;
}) {
  return (
    <>
      {(title || hint) && (
        <PromptInset>
          {title && <Copy kind="label">{title}</Copy>}
          {hint && <Copy kind="note">{hint}</Copy>}
        </PromptInset>
      )}
      {children}
    </>
  );
}

function PrivateAnswer({ prompt, thread, access, frame, onEngage }: Props<"secret">) {
  const { machine, live } = useHost();
  const { busy, pending, error, run } = useAction();
  const [entry, setEntry] = useState<PrivateEntry>();
  const [values] = useState(() => privateValues(prompt.fields, setEntry));
  const { form, complete } = entry ?? values.entry();
  const [taken, setTaken] = useState(false);
  const enabled = access === "enabled" && !busy && !taken;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- wipe private values from memory and from the native fields before those go
  useLayoutEffect(() => () => values.wipe(), [values]);

  function submit(how: "provide" | "decline") {
    onEngage();
    const failure =
      how === "provide"
        ? "Could not confirm that this arrived. Your entry is kept. If the request stays, send it again."
        : "Could not confirm that this was declined. Your entry is cleared. If the request stays, decline it again.";
    void run(
      async () => {
        const sent = values[how](async (answer) => {
          await machine.request({ type: "answer_secret", prompt: prompt.id, thread, answer });
        });
        await announced(sent, failure);
        setTaken(true);
      },
      failure,
      how,
    );
  }

  return (
    <PromptCard
      {...frame}
      title={prompt.reason}
      subtitle="Never enter your CrowbarOS login or administrator password."
      status={accessNote("secret", access, live)}
      error={error || undefined}
      actions={[
        <Button
          key="decline"
          title="Decline"
          disabled={!enabled}
          loading={busy && pending === "decline"}
          onPress={() => submit("decline")}
        />,
        <Button
          key="provide"
          title="Send privately"
          variant="primary"
          disabled={!enabled || !complete}
          loading={busy && pending === "provide"}
          onPress={() => submit("provide")}
        />,
      ]}
    >
      <PromptInset key={form}>
        {prompt.fields.map((field) => (
          <Field
            key={field.name}
            ref={(input) => values.attach(field.name, input)}
            label={field.label + (field.optional ? " (optional)" : "")}
            secureTextEntry
            editable={enabled}
            autoCorrect={false}
            autoCapitalize="none"
            spellCheck={false}
            importantForAutofill="noExcludeDescendants"
            autoComplete="off"
            textContentType="none"
            onChangeText={(value) => values.set(field.name, value)}
          />
        ))}
      </PromptInset>
    </PromptCard>
  );
}
