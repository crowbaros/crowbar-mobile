import type { Reply, Request } from "@crowbar/contracts";
import { RefusedError } from "./errors.ts";

const AGAIN_MS = 1000;
const MOST_REFUSALS = 3;

export const pause = () => new Promise<void>((resolve) => setTimeout(resolve, AGAIN_MS));

/**
 * Asks for something that changes nothing. The host has four places for what all devices ask of
 * projects, so a refusal is asked again before it counts, unless `final` knows it for an answer.
 */
export async function readPatiently<Type extends Reply["type"]>(
  send: (request: Request) => Promise<Reply>,
  request: Request & { readonly type: Type },
  current: () => boolean,
  final: (error: RefusedError) => boolean = () => false,
): Promise<Extract<Reply, { type: Type }>> {
  for (let refusals = 0; ;) {
    try {
      const reply = await send(request);
      if (reply.type !== request.type) throw new Error("Unexpected reply.");
      return reply as Extract<Reply, { type: Type }>;
    } catch (error) {
      if (!(error instanceof RefusedError) || final(error) || ++refusals > MOST_REFUSALS)
        throw error;
      await pause();
      if (!current()) throw error;
    }
  }
}
