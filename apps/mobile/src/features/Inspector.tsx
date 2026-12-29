import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { TextSource } from "@crowbar/contracts";
import {
  Button,
  CodeBlock,
  Copy,
  ListRow,
  ListSection,
  Notice,
  Page,
  styles,
} from "../components/ui";
import { useMachine } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import {
  createChangesLoader,
  createTextLoader,
  initialChangesState,
  initialTextState,
  type InspectorChangesState,
  type InspectorTextState,
} from "./inspectorLoader";

export type InspectorPayload =
  | {
      readonly kind: "text";
      readonly thread: string;
      readonly turn: string;
      readonly title: string;
      readonly source: TextSource;
      readonly preview?: string;
    }
  | {
      readonly kind: "changes";
      readonly thread: string;
      readonly turn: string;
      readonly title: string;
      readonly count: number;
      readonly incomplete: boolean;
      readonly withOthers: number;
    };

function normalizeCachedText(cached: InspectorTextState | undefined): InspectorTextState {
  if (!cached) return initialTextState();
  return cached.status === "loading" ? { ...cached, status: "idle" } : cached;
}

function normalizeCachedChanges(cached: InspectorChangesState | undefined): InspectorChangesState {
  if (!cached) return initialChangesState();
  return cached.status === "loading" ? { ...cached, status: "idle" } : cached;
}

function TextInspector({
  payload,
  cacheKey,
}: {
  readonly payload: Extract<InspectorPayload, { kind: "text" }>;
  readonly cacheKey: string;
}) {
  const { machine, live } = useMachine();
  const {
    getInspectorCache,
    setInspectorCache,
    getInspectorScrollOffset,
    setInspectorScrollOffset,
  } = useWorkspaceLayout();
  const [state, setState] = useState<InspectorTextState>(() =>
    normalizeCachedText(getInspectorCache(cacheKey) as InspectorTextState | undefined),
  );
  const loaderRef = useRef<ReturnType<typeof createTextLoader> | null>(null);
  const requestTargetRef = useRef({
    thread: payload.thread,
    turn: payload.turn,
    source: payload.source,
  });

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- keep latest text request target ref synchronized for loader callbacks
  useEffect(() => {
    requestTargetRef.current = {
      thread: payload.thread,
      turn: payload.turn,
      source: payload.source,
    };
  }, [payload.thread, payload.turn, payload.source]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- bind generation-guarded text output loader to machine and cacheKey
  useEffect(() => {
    const seeded = normalizeCachedText(
      getInspectorCache(cacheKey) as InspectorTextState | undefined,
    );
    const loader = createTextLoader(
      async (offset) => {
        const target = requestTargetRef.current;
        const reply = await machine.request({
          type: "read_text",
          thread: target.thread,
          turn: target.turn,
          source: target.source,
          offset,
        });
        if (reply.type !== "text") throw new Error();
        return reply;
      },
      (next) => {
        if (next.status === "ready") setInspectorCache(cacheKey, next);
        setState(next);
      },
      seeded,
    );
    loaderRef.current = loader;
    return () => {
      loader.cancel();
      if (loaderRef.current === loader) loaderRef.current = null;
    };
  }, [machine, cacheKey, getInspectorCache, setInspectorCache]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch initial page once when live and not yet loaded
  useEffect(() => {
    if (live) void loaderRef.current?.ensureLoaded();
  }, [live, cacheKey, machine]);

  const loading = state.status === "loading";
  const body =
    state.text ||
    payload.preview ||
    (loading
      ? "Loading…"
      : state.status === "error"
        ? ""
        : live
          ? "No output."
          : "Connect to load this output.");

  return (
    <Page
      initialScrollOffset={getInspectorScrollOffset(cacheKey)}
      onScrollOffset={(offset) => setInspectorScrollOffset(cacheKey, offset)}
    >
      <View style={styles.group}>
        {body ? <CodeBlock inset>{body}</CodeBlock> : null}
        <Notice text={state.error} />
        {live ? (
          <Button
            title={
              state.status === "error"
                ? "Try again"
                : state.nextOffset === null
                  ? "Refresh output"
                  : state.nextOffset > 0
                    ? "Load more"
                    : "Read output"
            }
            variant="secondary"
            loading={loading}
            onPress={() => void loaderRef.current?.loadMoreOrRefresh()}
          />
        ) : null}
      </View>
    </Page>
  );
}

function ChangesInspector({
  payload,
  cacheKey,
}: {
  readonly payload: Extract<InspectorPayload, { kind: "changes" }>;
  readonly cacheKey: string;
}) {
  const { machine, live } = useMachine();
  const {
    getInspectorCache,
    setInspectorCache,
    getInspectorScrollOffset,
    setInspectorScrollOffset,
  } = useWorkspaceLayout();
  const [state, setState] = useState<InspectorChangesState>(() =>
    normalizeCachedChanges(getInspectorCache(cacheKey) as InspectorChangesState | undefined),
  );
  const loaderRef = useRef<ReturnType<typeof createChangesLoader> | null>(null);
  const requestTargetRef = useRef({
    thread: payload.thread,
    turn: payload.turn,
  });

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- keep latest changes request target ref synchronized for loader callbacks
  useEffect(() => {
    requestTargetRef.current = { thread: payload.thread, turn: payload.turn };
  }, [payload.thread, payload.turn]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- bind generation-guarded changed-files loader to machine and cacheKey
  useEffect(() => {
    const seeded = normalizeCachedChanges(
      getInspectorCache(cacheKey) as InspectorChangesState | undefined,
    );
    const loader = createChangesLoader(
      async () => {
        const target = requestTargetRef.current;
        const reply = await machine.request({
          type: "turn_changes",
          thread: target.thread,
          turn: target.turn,
        });
        if (reply.type !== "turn_changes") throw new Error();
        return reply.files;
      },
      (next) => {
        if (next.status === "ready") setInspectorCache(cacheKey, next);
        setState(next);
      },
      seeded,
    );
    loaderRef.current = loader;
    return () => {
      loader.cancel();
      if (loaderRef.current === loader) loaderRef.current = null;
    };
  }, [machine, cacheKey, getInspectorCache, setInspectorCache]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch changed files once when live and not yet loaded
  useEffect(() => {
    if (live) void loaderRef.current?.ensureLoaded();
  }, [live, cacheKey, machine]);

  const loading = state.status === "loading";

  return (
    <Page
      initialScrollOffset={getInspectorScrollOffset(cacheKey)}
      onScrollOffset={(offset) => setInspectorScrollOffset(cacheKey, offset)}
    >
      <View style={styles.group}>
        {payload.incomplete ? (
          <Notice tone="warn" text="Some changes could not be counted." />
        ) : null}
        {payload.withOthers > 0 ? (
          <Copy kind="note">Shared changes · {payload.withOthers}</Copy>
        ) : null}
        {state.files && state.files.length > 0 ? (
          <ListSection
            title={`${state.files.length} changed ${state.files.length === 1 ? "file" : "files"}`}
          >
            {state.files.map((file) => (
              <ListRow key={file.path} title={file.path} detail={file.kind} />
            ))}
          </ListSection>
        ) : state.status === "error" ? null : (
          <Copy kind="note">
            {loading
              ? "Loading changed files…"
              : live
                ? state.status === "ready"
                  ? "No file list returned."
                  : "Loading changed files…"
                : "Connect to view changed files."}
          </Copy>
        )}
        <Notice text={state.error} />
        {live ? (
          <Button
            title={state.status === "error" ? "Try again" : "Refresh files"}
            variant="secondary"
            loading={loading}
            onPress={() => void loaderRef.current?.refresh()}
          />
        ) : null}
      </View>
    </Page>
  );
}

export function InspectorView({ payload }: { readonly payload: InspectorPayload }) {
  if (payload.kind === "text") {
    const cacheKey = `text:${payload.thread}:${payload.turn}:${JSON.stringify(payload.source)}`;
    return <TextInspector key={cacheKey} payload={payload} cacheKey={cacheKey} />;
  }
  const cacheKey = `changes:${payload.thread}:${payload.turn}`;
  return <ChangesInspector key={cacheKey} payload={payload} cacheKey={cacheKey} />;
}
