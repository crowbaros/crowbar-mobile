declare module "react-native/react-private-interface" {
  import type { NativeSyntheticEvent } from "react-native";

  export type FocusedInput = NativeSyntheticEvent<unknown>["currentTarget"];

  /** Which text input has the keyboard. Scroll views and `Keyboard.dismiss` take focus from it. */
  export const TextInputState: {
    readonly registerInput: (input: FocusedInput) => void;
    readonly unregisterInput: (input: FocusedInput) => void;
    readonly focusInput: (input: FocusedInput) => void;
    readonly blurInput: (input: FocusedInput) => void;
  };
}
