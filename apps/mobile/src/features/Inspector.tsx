import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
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
import { useWorkspaceLayout, type InspectorPayload } from "../layout/workspace";
import {
  createChangesLoader,
  createTextLoader,
  initialChangesState,
  initialTextState,
  type InspectorChangesState,
  type InspectorTextState,
} from "./inspectorLoader";

function TextInspector({
  payload,
  cacheKey,
}: {
  readonly payload: Extract<InspectorPayload, { kind: "text" }>;
  readonly cacheKey: string;
}) {
  const { machine, live } = useMachine();
  const { getInspectorCache, setInspectorCache } = useWorkspaceLayout();
  const [state, setState] = useState<InspectorTextState>(
    () => (getInspectorCache(cacheKey) as InspectorTextState | undefined) ?? initialTextState(),
  );
  const loaderRef = useRef<ReturnType<typeof createTextLoader> | null>(null);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- bind generation-guarded text output loader to machine and payload
  useEffect(() => {
    const seeded =
      (getInspectorCache(cacheKey) as InspectorTextState | undefined) ?? initialTextState();
    const loader = createTextLoader(
      async (offset) => {
        const reply = await machine.request({
          type: "read_text",
          thread: payload.thread,
          turn: payload.turn,
          source: payload.source,
          offset,
        });
        if (reply.type !== "text") throw new Error();
        return reply;
      },
      (next) => {
        setInspectorCache(cacheKey, next);
        setState(next);
      },
      seeded,
    );
    loaderRef.current = loader;
    return () => {
      loader.cancel();
      if (loaderRef.current === loader) loaderRef.current = null;
    };
  }, [machine, payload, cacheKey, getInspectorCache, setInspectorCache]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch initial page once when live and not yet loaded
  useEffect(() => {
    if (live) void loaderRef.current?.ensureLoaded();
  }, [live, cacheKey]);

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
    <Page>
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
  const { getInspectorCache, setInspectorCache } = useWorkspaceLayout();
  const [state, setState] = useState<InspectorChangesState>(
    () =>
      (getInspectorCache(cacheKey) as InspectorChangesState | undefined) ?? initialChangesState(),
  );
  const loaderRef = useRef<ReturnType<typeof createChangesLoader> | null>(null);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- bind generation-guarded changed-files loader to machine and payload
  useEffect(() => {
    const seeded =
      (getInspectorCache(cacheKey) as InspectorChangesState | undefined) ?? initialChangesState();
    const loader = createChangesLoader(
      async () => {
        const reply = await machine.request({
          type: "turn_changes",
          thread: payload.thread,
          turn: payload.turn,
        });
        if (reply.type !== "turn_changes") throw new Error();
        return reply.files;
      },
      (next) => {
        setInspectorCache(cacheKey, next);
        setState(next);
      },
      seeded,
    );
    loaderRef.current = loader;
    return () => {
      loader.cancel();
      if (loaderRef.current === loader) loaderRef.current = null;
    };
  }, [machine, payload, cacheKey, getInspectorCache, setInspectorCache]);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch changed files once when live and not yet loaded
  useEffect(() => {
    if (live) void loaderRef.current?.ensureLoaded();
  }, [live, cacheKey]);

  const loading = state.status === "loading";

  return (
    <Page>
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

export function InspectorView({
  payload,
  cacheKey,
}: {
  readonly payload: InspectorPayload;
  readonly cacheKey: string;
}) {
  if (payload.kind === "text") {
    return <TextInspector key={cacheKey} payload={payload} cacheKey={cacheKey} />;
  }
  return <ChangesInspector key={cacheKey} payload={payload} cacheKey={cacheKey} />;
}
