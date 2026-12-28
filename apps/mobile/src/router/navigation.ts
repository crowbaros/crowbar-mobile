import { StackActions } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { Routes } from "./routes";

type StackNav<Name extends keyof Routes> = NativeStackNavigationProp<Routes, Name>;

export function selectThread<Name extends keyof Routes>(
  navigation: StackNav<Name>,
  id: string,
): void {
  const top = navigation.getState().routes.at(-1);
  if (top?.name === "Thread") {
    const currentId = (top.params as Routes["Thread"] | undefined)?.id;
    if (currentId === id) return;
    navigation.replace("Thread", { id });
    return;
  }
  navigation.dispatch(StackActions.push("Thread", { id }));
}

export function replaceWithThread<Name extends keyof Routes>(
  navigation: StackNav<Name>,
  id: string,
): void {
  navigation.replace("Thread", { id });
}

export function openNewThread<Name extends keyof Routes>(navigation: StackNav<Name>): void {
  navigation.navigate("New");
}

export function openThreadOptions<Name extends keyof Routes>(
  navigation: StackNav<Name>,
  id: string,
): void {
  navigation.navigate("Options", { id });
}

export function openSettings<Name extends keyof Routes>(navigation: StackNav<Name>): void {
  navigation.navigate("Settings");
}

export function openPair<Name extends keyof Routes>(navigation: StackNav<Name>): void {
  navigation.navigate("Pair");
}
