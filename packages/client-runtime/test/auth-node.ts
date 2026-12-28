import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { WebSocket as NodeSocket } from "ws";
import { postTransport, type AuthPlatform } from "../src/auth.ts";

export function nodePlatform(): AuthPlatform {
  const vault = new Map<string, string>();
  return {
    async createKey() {
      const { publicKey, privateKey } = generateKeyPairSync("ec", {
        namedCurve: "P-256",
      });
      const { x, y } = publicKey.export({ format: "jwk" });
      return {
        handle: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
        jwk: { kty: "EC", crv: "P-256", x: x!, y: y! },
      };
    },
    async sign(handle, input) {
      return sign("sha256", Buffer.from(input), {
        key: handle,
        dsaEncoding: "ieee-p1363",
      }).toString("base64url");
    },
    async digest(input) {
      return createHash("sha256").update(input).digest("base64url");
    },
    nonce: () => randomUUID(),
    async load(id) {
      return vault.get(id) ?? null;
    },
    async save(id, value) {
      vault.set(id, value);
    },
    async remove(id) {
      vault.delete(id);
    },
    post: postTransport(fetch),
    socket(url, headers) {
      return new NodeSocket(url, {
        headers,
        followRedirects: false,
      }) as unknown as WebSocket;
    },
  };
}
