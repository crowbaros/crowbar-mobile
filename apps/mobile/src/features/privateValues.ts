import type { SecretAnswer, SecretField } from "@crowbar/contracts";

type Input = { readonly clear: () => void };
type Send = (answer: SecretAnswer) => Promise<void>;

/** Never the values themselves, because this goes to React. */
export type PrivateEntry = {
  /** Which set of fields holds the values. A wipe starts a new one. */
  readonly form: number;
  readonly complete: boolean;
};

/**
 * What a person types into a private request. It is held here, in memory, and by the fields. Wiping
 * takes it from here and from the native fields at once. React Native and its saved view state keep
 * copies that only go with the fields, so whoever shows them has to key them by `form`.
 */
export function privateValues(
  fields: readonly SecretField[],
  changed: (entry: PrivateEntry) => void,
) {
  const values = new Map<string, string>();
  const inputs = new Map<string, Input>();
  let form = 0;

  function entry(): PrivateEntry {
    return { form, complete: fields.every(({ name, optional }) => optional || values.has(name)) };
  }

  function wipe() {
    values.clear();
    for (const input of inputs.values()) input.clear();
    form++;
    changed(entry());
  }

  return {
    attach(name: string, input: Input | null) {
      if (input) inputs.set(name, input);
      else inputs.delete(name);
    },
    set(name: string, value: string) {
      if (value) values.set(name, value);
      else values.delete(name);
      changed(entry());
    },
    entry,
    wipe,
    /** Keeps the values when the host does not confirm them, so that the person can try again. */
    async provide(send: Send) {
      await send({ type: "provide", values: Object.fromEntries(values) });
      wipe();
    },
    async decline(send: Send) {
      wipe();
      await send({ type: "decline" });
    },
  };
}
