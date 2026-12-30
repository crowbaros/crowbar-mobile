import { useEffect } from "react";
import type { ProjectNews } from "@crowbar/client-runtime";
import { ActionToast, Button, Notice } from "../components/ui";
import { useAnnounced } from "../layout/platform";
import { useMachineValue } from "../layout/session";
import { newsText, useProjectActions, useProjects } from "./projectRequests";
import { undoTime } from "./undoTime";

/** What went wrong with a project, or what it waits for. The newest one, as others follow it. */
export function ProjectNotice() {
  const { standings, adding } = useProjects();
  const projects = useMachineValue(({ snapshot }) => snapshot.projects);
  const { ready, archive, dismiss, dismissAdding } = useProjectActions();
  const [id, standing] =
    Array.from(standings)
      .filter(([, { status }]) => status === "failed" || status === "waiting")
      .at(-1) ?? [];
  const said =
    standing?.status === "failed"
      ? standing.reason
      : "Waiting on desktop. Windows in this project have to close first.";
  const name = projects.find((project) => project.id === id)?.name;
  const text = standing && `“${name}”: ${said}`;
  useAnnounced(text);
  return (
    <>
      {adding?.status === "failed" && (
        <Notice
          text={`“${adding.name}”: ${adding.reason}`}
          action={<Button title="Dismiss" variant="ghost" size="compact" onPress={dismissAdding} />}
        />
      )}
      {id !== undefined && text && (
        <Notice
          text={text}
          tone={standing.status === "failed" ? "error" : "info"}
          action={
            <>
              {standing.status === "failed" && standing.review && (
                <Button
                  title="Review again"
                  variant="ghost"
                  size="compact"
                  disabled={!ready}
                  onPress={() => void archive(id)}
                />
              )}
              <Button title="Dismiss" variant="ghost" size="compact" onPress={() => dismiss(id)} />
            </>
          }
        />
      )}
    </>
  );
}

/** Says what was done, with the next step for as long as an Undo of a thread stays. */
export function ProjectToast({
  news,
  onNewThread,
}: {
  readonly news: ProjectNews;
  readonly onNewThread: (project: string) => void;
}) {
  const { ready, operate, restore, dismissNews } = useProjectActions();
  const archived = news.type === "archived";

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- take the toast away after the time that VoiceOver's setting asks for
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    void undoTime().then((time) => {
      if (!gone) timer = setTimeout(dismissNews, time);
    });
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [news, dismissNews]);

  return (
    <ActionToast
      message={newsText(news)}
      actionLabel={archived ? "Undo" : "New thread"}
      actionDisabled={archived ? !ready : !operate}
      onAction={() => {
        if (archived) return restore(news.project);
        dismissNews();
        onNewThread(news.project);
      }}
    />
  );
}
