import {
  Capabilities,
  MachineId,
  Reply,
  Request,
  Session,
  Ticket,
  requiredScope,
  type ExchangeRequest,
  type Feature,
  type PublicKey,
  type Scope,
} from "@crowbar/contracts";
import { base64urlnopad } from "@scure/base";

export type Pairing = string | { host: string; code: string };
export type Registration = {
  id: string;
  name: string;
  origin: string;
  scopes: string[];
  /** What this host and the app both know beyond plain v1. */
  features: Feature[];
};
type Key = { handle: string; jwk: PublicKey };
type Credentials = { origin: string; key: Key; session: Session };
type Headers = Record<string, string>;

export interface AuthPlatform {
  createKey(): Promise<Key>;
  sign(handle: string, input: string): Promise<string>;
  digest(input: string): Promise<string>;
  nonce(): string;
  load(id: string): Promise<string | null>;
  save(id: string, value: string): Promise<void>;
  remove(id: string): Promise<void>;
  post(
    url: string,
    headers: Headers,
    body?: string,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<{ status: number; text: string }>;
  socket(url: string, headers: Headers): WebSocket;
}

type Fetch = (
  url: string,
  init: {
    method: "POST";
    headers: Headers;
    body?: string;
    signal: AbortSignal;
    redirect: "error";
    credentials: "omit";
  },
) => Promise<{ status: number; text(): Promise<string> }>;

export function postTransport(fetch: Fetch): AuthPlatform["post"] {
  return async (url, headers, body, timeoutMs = 15_000, signal) => {
    // Signing comes first and takes a while, so the caller may have given up already.
    if (signal?.aborted) throw new AuthError(0);
    const controller = new AbortController();
    let stop = () => {};
    const stopped = new Promise<never>((_, reject) => {
      stop = () => {
        reject(new AuthError(0));
        controller.abort();
      };
    });
    const timer = setTimeout(stop, timeoutMs);
    signal?.addEventListener("abort", stop);
    try {
      const response = await Promise.race([
        fetch(url, {
          method: "POST",
          headers,
          body,
          signal: controller.signal,
          redirect: "error",
          credentials: "omit",
        }),
        stopped,
      ]);
      const { status } = response;
      if (status === 200) return { status, text: await Promise.race([response.text(), stopped]) };
      // Otherwise the unread body keeps arriving.
      controller.abort();
      return { status, text: "" };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    }
  };
}

export class AuthError extends Error {
  constructor(public readonly status: number) {
    super("The remote request failed.");
  }
}

export class OriginChangedError extends AuthError {
  constructor(
    readonly id: string,
    readonly origin: string,
  ) {
    super(400);
  }
}

export class UnsupportedVersion extends Error {
  static readonly guidance = "Update Crowbar or CrowbarOS to a compatible version.";
  constructor() {
    super(UnsupportedVersion.guidance);
  }
}

export class RevokedError extends AuthError {
  constructor() {
    super(401);
  }
}

/** An answer that makes no sense, unlike a host's own 400. */
export class InvalidError extends AuthError {
  constructor() {
    super(400);
  }
}

function invalid(): never {
  throw new InvalidError();
}

function originFor(value: string) {
  const match = /^(?:https:\/\/)?([a-z0-9.-]+)(?::([1-9]\d{0,4}))?\/?$/i.exec(value);
  if (!match || match[1].length > 253 || Number(match[2]) > 65535) return invalid();
  const host = match[1].toLowerCase();
  for (const label of host.split(".")) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return invalid();
  }
  const port = match[2] && match[2] !== "443" ? ":" + match[2] : "";
  return "https://" + host + port;
}

export function parsePairing(input: Pairing): {
  origin: string;
  grant: string;
} {
  let host: string;
  let code: string;
  if (typeof input === "string") {
    const match = /^crowbar(?:-dev)?:\/\/pair\?([^#\s]+)$/.exec(input.trim());
    if (!match) return invalid();
    const fields = new Map<string, string>();
    for (const field of match[1].split("&")) {
      const part = /^(host|code)=([^=]+)$/.exec(field);
      if (!part || fields.has(part[1])) return invalid();
      try {
        fields.set(part[1], decodeURIComponent(part[2]));
      } catch {
        return invalid();
      }
    }
    host = fields.get("host") ?? "";
    code = fields.get("code") ?? "";
    if (!/^https:\/\//i.test(host)) return invalid();
  } else {
    host = input.host.trim();
    code = input.code.trim();
  }
  if (!/^[a-zA-Z0-9_-]{1,256}$/.test(code)) return invalid();
  return { origin: originFor(host), grant: code };
}

const scopes: Scope[] = ["lever:read", "lever:operate", "lever:secrets"];
const features: Feature[] = [
  "details",
  "commands",
  "history",
  "delegation",
  "diffs",
  "attachments",
  "projects",
];
/**
 * The host gives Lever 20 seconds for these, and says `preparing` after 15. No answer by then is
 * about Lever, not about the connection.
 */
export const patient: ReadonlySet<Request["type"]> = new Set([
  "waits",
  "end_wait",
  "tasks",
  "delegate_targets",
  "task_evidence",
  "project_start",
  "project_copies",
  "project_actions",
  "project_notes",
  "preview_project_archive",
  "list_folders",
  "open_project",
  "create_project",
  "make_project",
  "update_project",
  "archive_project",
  "restore_project",
  "remove_project",
  "prepare_copy",
  "cancel_copy",
  "run_action",
  "stop_action",
]);
const timeouts: Partial<Record<Request["type"], number>> = {
  choices: 25_000,
  read_image: 60_000,
  read_diff: 25_000,
  commands: 25_000,
  send: 25_000,
  search: 25_000,
  delete: 25_000,
  fork: 25_000,
  retry: 25_000,
};
const encode = (data: object) =>
  base64urlnopad.encode(new TextEncoder().encode(JSON.stringify(data)));
const now = () => Math.floor(Date.now() / 1000);

export class Auth {
  constructor(private readonly platform: AuthPlatform) {}

  private async headers(key: Key, htm: "POST" | "GET", htu: string, token?: string) {
    const header = { typ: "dpop+jwt", alg: "ES256", jwk: key.jwk };
    const ath = token === undefined ? undefined : await this.platform.digest(token);
    const claims = { htm, htu, iat: now(), jti: this.platform.nonce(), ath };
    const input = encode(header) + "." + encode(claims);
    const signature = await this.platform.sign(key.handle, input);
    const headers: Headers = { DPoP: input + "." + signature };
    if (token !== undefined) headers.Authorization = "DPoP " + token;
    return headers;
  }

  private async post(
    { origin, key, session }: { origin: string; key: Key; session?: Session },
    path: string,
    body?: object,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const url = origin + "/api/v1/" + path;
    const headers = await this.headers(key, "POST", url, session?.access_token);
    headers["Cache-Control"] = "no-store";
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await this.platform
      .post(url, headers, JSON.stringify(body), timeoutMs, signal)
      .catch(() => {
        throw new AuthError(0);
      });
    if (response.status === 401 && session) throw new RevokedError();
    if (response.status !== 200) throw new AuthError(response.status);
    try {
      return JSON.parse(response.text);
    } catch {
      return invalid();
    }
  }

  private async credentials(registration: Registration): Promise<Credentials> {
    const id = MachineId.parse(registration.id);
    const value = await this.platform.load(id);
    if (!value) throw new RevokedError();
    const creds: Credentials = JSON.parse(value);
    if (creds.origin !== registration.origin || creds.origin !== originFor(creds.origin)) {
      throw new RevokedError();
    }
    return creds;
  }

  private async negotiate(creds: Credentials, signal?: AbortSignal): Promise<Registration> {
    const { session, origin, key } = creds;
    const { x, y } = key.jwk;
    const jkt = await this.platform.digest(JSON.stringify({ crv: "P-256", kty: "EC", x, y }));
    if (jkt !== session.cnf.jkt || session.scopes.some((s) => !scopes.includes(s)))
      return invalid();
    const offer = { versions: ["v1"], scopes };
    const negotiate = (body: object) => this.post(creds, "auth/negotiate", body, undefined, signal);
    const data = await negotiate({ ...offer, features }).catch((error) => {
      // Hosts from before features refuse the field.
      if (!(error instanceof AuthError) || error instanceof InvalidError || error.status !== 400)
        throw error;
      return negotiate(offer);
    });
    const result = Capabilities.safeParse(data);
    if (!result.success) return invalid();
    if (result.data.version === "unsupported") throw new UnsupportedVersion();
    const capabilities = result.data;
    if (
      !capabilities.scopes.includes("lever:read") ||
      capabilities.scopes.some((s) => !session.scopes.includes(s))
    )
      throw new AuthError(403);
    const agreed = capabilities.features ?? [];
    return {
      ...capabilities.machine,
      origin,
      scopes: capabilities.scopes,
      features: features.filter((feature) => agreed.includes(feature)),
    };
  }

  async pair(
    input: Pairing,
    deviceName = "Phone",
    known: Registration[] = [],
  ): Promise<Registration> {
    const { origin, grant } = parsePairing(input);
    const key = await this.platform.createKey();
    const body: ExchangeRequest = {
      grant,
      device_name: deviceName.trim() || "Phone",
      scopes,
    };
    const parsed = Session.safeParse(await this.post({ origin, key }, "auth/exchange", body));
    if (!parsed.success) return invalid();
    const creds = { origin, key, session: parsed.data };
    const registration = await this.negotiate(creds);
    const existing = await this.platform.load(registration.id);
    const previous = existing
      ? JSON.parse(existing).origin
      : known.find((record) => record.id === registration.id)?.origin;
    if (previous && previous !== origin) throw new OriginChangedError(registration.id, previous);
    await this.platform.save(registration.id, JSON.stringify(creds));
    return registration;
  }

  /** The host keeps what was agreed last, so abort an attempt before a newer one replaces it. */
  async renew(registration: Registration, signal?: AbortSignal): Promise<Registration> {
    const creds = await this.credentials(registration);
    const parsed = Session.safeParse(
      await this.post(creds, "auth/renew", undefined, undefined, signal),
    );
    if (
      !parsed.success ||
      parsed.data.device_id !== creds.session.device_id ||
      parsed.data.access_token !== creds.session.access_token
    )
      throw new RevokedError();
    const refreshed = await this.negotiate({ ...creds, session: parsed.data }, signal);
    if (refreshed.id !== registration.id) throw new RevokedError();
    return refreshed;
  }

  async request(
    registration: Registration,
    request: Request,
    signal?: AbortSignal,
  ): Promise<Reply> {
    const creds = await this.credentials(registration);
    const operation = Request.safeParse(request);
    if (!operation.success) return invalid();
    const scope = requiredScope(operation.data);
    if (!creds.session.scopes.includes(scope) || !registration.scopes.includes(scope))
      throw new AuthError(403);
    const reply = Reply.safeParse(
      await this.post(
        creds,
        "lever/request",
        operation.data,
        timeouts[operation.data.type] ?? (patient.has(operation.data.type) ? 25_000 : undefined),
        signal,
      ),
    );
    if (!reply.success || (operation.data.type === "answer_secret" && reply.data.type !== "ok"))
      return invalid();
    return reply.data;
  }

  async socket(registration: Registration): Promise<WebSocket> {
    const creds = await this.credentials(registration);
    const parsed = Ticket.safeParse(await this.post(creds, "auth/ticket"));
    if (
      !parsed.success ||
      parsed.data.cnf.jkt !== creds.session.cnf.jkt ||
      parsed.data.expires_at <= now()
    )
      return invalid();
    const url = creds.origin + "/ws/v1";
    const headers = await this.headers(creds.key, "GET", url, parsed.data.ticket);
    return this.platform.socket(url.replace(/^https:/, "wss:"), headers);
  }

  async forget(id: string) {
    await this.platform.remove(MachineId.parse(id));
  }
}
