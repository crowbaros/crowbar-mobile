import { z } from "zod";

export const Scope = z.enum([
  "lever:read",
  "lever:operate",
  "lever:secrets",
  "remote:manage",
  "os:read",
  "os:operate",
]);
export type Scope = z.infer<typeof Scope>;

export const Scopes = z
  .array(Scope)
  .refine((values) => new Set(values).size === values.length, "Duplicate scope")
  .transform((values) => Scope.options.filter((scope) => values.includes(scope)));
export type Scopes = z.infer<typeof Scopes>;

export const V1Scopes = Scopes.refine(
  (values) => !values.some((scope) => scope.startsWith("os:")),
  "Reserved scope",
);
export const MachineId = z.string().regex(/^[a-f0-9]{32}$/);
export type MachineId = z.infer<typeof MachineId>;
export const Machine = z.strictObject({ id: MachineId, name: z.string() });
export type Machine = z.infer<typeof Machine>;

/** Parts of the contract a host can have beyond plain v1. */
export const Feature = z.enum([
  "details",
  "commands",
  "history",
  "delegation",
  "diffs",
  "attachments",
  "projects",
]);
export type Feature = z.infer<typeof Feature>;

/** A host ignores the names it does not know. */
export const Negotiate = z.strictObject({
  versions: z.array(z.string()),
  scopes: Scopes,
  features: z.array(z.string()).optional(),
});
export type Negotiate = z.infer<typeof Negotiate>;
export const Capabilities = z.discriminatedUnion("version", [
  z.strictObject({
    version: z.literal("v1"),
    machine: Machine,
    scopes: V1Scopes,
    features: z.array(Feature).optional(),
  }),
  z.strictObject({ version: z.literal("unsupported") }),
]);
export type Capabilities = z.infer<typeof Capabilities>;

const unsigned = z
  .string()
  .refine(
    (value) =>
      /^(0|[1-9][0-9]{0,19})$/.test(value) &&
      (value.length < 20 || value <= "18446744073709551615"),
  );
export const TurnId = unsigned;
export type TurnId = z.infer<typeof TurnId>;
/** Names a group of tasks to page back from, and never a turn. */
export const TaskPage = unsigned;
export type TaskPage = z.infer<typeof TaskPage>;
export const Cursor = z.strictObject({ epoch: MachineId, sequence: unsigned });
export type Cursor = z.infer<typeof Cursor>;
export const Resume = z.strictObject({ after: Cursor.nullable().default(null) });
export type Resume = z.infer<typeof Resume>;

export const SortKey = z
  .string()
  .refine(
    (value) =>
      /^(0|-?[1-9][0-9]{0,18})$/.test(value) && BigInt.asIntN(64, BigInt(value)) === BigInt(value),
  );
export type SortKey = z.infer<typeof SortKey>;
