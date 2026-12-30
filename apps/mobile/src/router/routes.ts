import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { MatchTarget } from "./match";

export type Routes = {
  Threads: { archiving?: readonly string[] } | undefined;
  /** `from` is the thread below that gave it its work. */
  Thread: { id: string; auto?: true; match?: MatchTarget; from?: string };
  Settings: undefined;
  Pair: undefined;
  New: undefined;
  /** Model, effort and access of a thread, or of the next new one. */
  Model: { thread: string | null };
  /** Where the next new thread works. */
  Place: undefined;
  /** Queued messages and background commands of a thread. */
  Activity: { thread: string };
  /** The folders of the person's home, to open one as a project or create one. */
  AddProject: undefined;
};
export type Screen<Name extends keyof Routes> = NativeStackScreenProps<Routes, Name>;
