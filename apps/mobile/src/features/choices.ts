import { useEffect, useState } from "react";
import type { Instance } from "@crowbar/contracts";
import { useMachine } from "../layout/session";

export const DEFAULT_EFFORT_ID = "__default__";
export const NO_PROJECT_ID = "__none__";

export function namedOption({ id, name }: { readonly id: string; readonly name: string }) {
  return { id, title: name || id };
}

type ChoiceResult = {
  readonly key: string;
  readonly instances: readonly Instance[];
  readonly failed: boolean;
};

export function useChoices(project: string | null, thread: string | null) {
  const { machine, live, operate, liveGeneration, cursor, registration } = useMachine();
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${registration.id}:${liveGeneration ?? 0}:${cursor?.epoch ?? ""}:${project ?? ""}:${thread ?? ""}:${attempt}`;
  const [result, setResult] = useState<ChoiceResult | null>(null);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- fetch available Lever harnesses and models from host
  useEffect(() => {
    if (!live || !operate) return;
    let active = true;
    void machine
      .request({ type: "choices", project, thread })
      .then((reply) => {
        if (!active) return;
        if (reply.type !== "choices" || !reply.instances.length) {
          throw new Error();
        }
        setResult({ key: requestKey, instances: reply.instances, failed: false });
      })
      .catch(() => {
        if (active) {
          setResult({ key: requestKey, instances: [], failed: true });
        }
      });
    return () => {
      active = false;
      setResult(null);
    };
  }, [machine, live, operate, project, thread, requestKey]);

  const currentResult = result?.key === requestKey ? result : null;
  const instances = live && operate && currentResult ? currentResult.instances : [];
  const loading = live && operate && currentResult === null;
  const failed = live && operate && Boolean(currentResult?.failed);

  return {
    instances,
    loading,
    failed,
    retry: () => setAttempt((count) => count + 1),
  };
}
