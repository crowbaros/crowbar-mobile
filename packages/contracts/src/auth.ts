import { z } from "zod";
import { Machine, Scopes, V1Scopes } from "./core.ts";

const timestamp = z.int().nonnegative();
const credential = z.string().min(1);

export const PairingGrant = z.strictObject({
  machine: Machine,
  origin: z.string(),
  grant: credential,
  scopes: V1Scopes,
  expires_at: timestamp,
});
export type PairingGrant = z.infer<typeof PairingGrant>;

export const ExchangeRequest = z.strictObject({
  grant: credential,
  device_name: z.string(),
  scopes: Scopes,
});
export type ExchangeRequest = z.infer<typeof ExchangeRequest>;

export const PublicKey = z.strictObject({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: credential,
  y: credential,
});
export type PublicKey = z.infer<typeof PublicKey>;

export const ProofHeader = z.strictObject({
  typ: z.literal("dpop+jwt"),
  alg: z.literal("ES256"),
  jwk: PublicKey,
});
export type ProofHeader = z.infer<typeof ProofHeader>;

export const ExchangeProofClaims = z.strictObject({
  jti: credential,
  htm: z.string(),
  htu: z.string(),
  iat: timestamp,
});
export type ExchangeProofClaims = z.infer<typeof ExchangeProofClaims>;
export const ProofClaims = ExchangeProofClaims.extend({ ath: credential });
export type ProofClaims = z.infer<typeof ProofClaims>;

export const Confirmation = z.strictObject({ jkt: credential });
export type Confirmation = z.infer<typeof Confirmation>;

export const Session = z.strictObject({
  device_id: credential,
  token_type: z.literal("DPoP"),
  access_token: credential,
  cnf: Confirmation,
  scopes: V1Scopes,
  expires_at: timestamp,
});
export type Session = z.infer<typeof Session>;
export const Ticket = z.strictObject({
  ticket: credential,
  cnf: Confirmation,
  expires_at: timestamp,
});
export type Ticket = z.infer<typeof Ticket>;

export const Device = z.strictObject({
  device_id: credential,
  device_name: z.string(),
  scopes: V1Scopes,
  created_at: timestamp,
  last_used_at: timestamp,
});
export type Device = z.infer<typeof Device>;
export const DeviceList = z.strictObject({ devices: z.array(Device) });
export type DeviceList = z.infer<typeof DeviceList>;
export const RevokeRequest = z.strictObject({ device_id: credential });
export type RevokeRequest = z.infer<typeof RevokeRequest>;
