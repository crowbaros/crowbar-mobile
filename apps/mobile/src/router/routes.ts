import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { MatchTarget } from "./match";

export type Routes = {
  Threads: { archiving?: readonly string[] } | undefined;
  Thread: { id: string; auto?: true; match?: MatchTarget };
  Settings: undefined;
  Pair: undefined;
  New: undefined;
  /** Model, effort and access of a thread, or of the next new one. */
  Model: { thread: string | null };
  /** Queued messages and background commands of a thread. */
  Activity: { thread: string };
};
export type Screen<Name extends keyof Routes> = NativeStackScreenProps<Routes, Name>;
