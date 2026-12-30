import { AuthError } from "./auth.ts";

/**
 * It is certain that this was not done, by the host's own answer or because it never went out. After
 * any other error but a 403 nobody knows.
 */
export class RefusedError extends Error {}

/** Why it is certain that nothing was done, or undefined where nobody knows. */
export function refusalOf(error: unknown): string | undefined {
  if (error instanceof RefusedError) return error.message;
  if (error instanceof AuthError && error.status === 403)
    return "This device can read threads but not change them.";
  return undefined;
}
