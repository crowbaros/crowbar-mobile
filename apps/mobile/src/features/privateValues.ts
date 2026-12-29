import type { SecretAnswer, SecretField } from "@crowbar/contracts";

type Input = { readonly clear: () => void };
type Send = (answer: SecretAnswer) => Promise<void>;

/**
 * What a person types into a private request. It is held here, in memory, and by the native fields,
 * and wiping takes it from both.
 */
export function privateValues(fields: readonly SecretField[]) {
  const values = new Map<string, string>();
  const inputs = new Map<string, Input>();

  function wipe() {
    values.clear();
    for (const input of inputs.values()) input.clear();
  }

  return {
    attach(name: string, input: Input | null) {
      if (input) inputs.set(name, input);
      else inputs.delete(name);
    },
    set(name: string, value: string) {
      if (value) values.set(name, value);
      else values.delete(name);
    },
    complete: () => fields.every(({ name, optional }) => optional || values.has(name)),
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
