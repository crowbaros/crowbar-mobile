import type { NativeStackScreenProps } from "@react-navigation/native-stack";

export type Routes = {
  Threads: { archiving?: readonly string[] } | undefined;
  Thread: { id: string; auto?: true };
  Settings: undefined;
  Pair: undefined;
  New: undefined;
};
export type Screen<Name extends keyof Routes> = NativeStackScreenProps<Routes, Name>;
