import { useEffect, useSyncExternalStore } from "react";
import { ProjectPlaces, type MachineClient } from "@crowbar/client-runtime";
import { useAccess, useMachineValue } from "../layout/session";
import { choiceVersion } from "./choiceStore";

const stores = new WeakMap<MachineClient, ProjectPlaces>();

function placesFor(machine: MachineClient) {
  const known = stores.get(machine);
  if (known) return known;
  const created = new ProjectPlaces(machine);
  stores.set(machine, created);
  return created;
}

const useAnswers = () =>
  useMachineValue((state) =>
    state.sync === "live" && state.registration.features.includes("projects")
      ? choiceVersion(state)
      : null,
  );

/** What Lever says of starting in this project, asked again whenever who works there changes. */
export function useProjectStart(project: string | null) {
  const places = placesFor(useAccess().machine);
  const version = useAnswers();
  const working = useMachineValue(({ snapshot }) =>
    snapshot.threads
      .flatMap((thread) => (thread.project === project && thread.working ? [thread.id] : []))
      .sort()
      .join(),
  );
  const known = useSyncExternalStore(places.subscribe, () =>
    project === null ? undefined : places.start(project),
  );

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- ask the host who else works in the project's folder
  useEffect(() => {
    if (project !== null && version !== null) places.look(project);
  }, [places, project, version, working]);

  const copies = useSyncExternalStore(places.subscribe, () =>
    project === null ? undefined : places.copies(project)?.list,
  );

  return {
    known,
    /** Only what the sheet has read. */
    copies,
    /** `known` as it is when called. */
    now: () => (project === null ? undefined : places.start(project)),
    look: () => {
      if (project !== null) places.look(project);
    },
  };
}

export function useProjectCopies(project: string | null) {
  const places = placesFor(useAccess().machine);
  const version = useAnswers();
  const copies = useSyncExternalStore(places.subscribe, () =>
    project === null ? undefined : places.copies(project),
  );
  const load = () => {
    if (project !== null) places.loadCopies(project);
  };

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- read the project's saved copies from the host
  useEffect(() => {
    if (project !== null && version !== null) places.loadCopies(project);
  }, [places, project, version]);

  return { copies, load };
}
