import type { NativeStackScreenProps } from "@react-navigation/native-stack";

export type Routes = {
  Threads: undefined;
  Thread: { id: string };
  Settings: undefined;
  Pair: undefined;
  New: undefined;
};
export type Screen<Name extends keyof Routes> = NativeStackScreenProps<Routes, Name>;
