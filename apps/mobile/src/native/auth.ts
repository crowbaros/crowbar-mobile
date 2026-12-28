import {
  Auth,
  postTransport,
  type AuthPlatform,
} from "@crowbar/client-runtime";
import { fetch } from "expo/fetch";
import * as Crypto from "expo-crypto";
import { requireNativeModule } from "expo-modules-core";
import * as SecureStore from "expo-secure-store";

const storageKey = (id: string) => "crowbar.session." + id;

export function createAuth() {
  const signer =
    requireNativeModule<Pick<AuthPlatform, "createKey" | "sign">>(
      "CrowbarSigning",
    );
  return new Auth({
    createKey: () => signer.createKey(),
    sign: (handle, input) => signer.sign(handle, input),
    nonce: () => Crypto.randomUUID(),
    async digest(input) {
      const value = await Crypto.digestStringAsync(
        Crypto.CryptoDigestAlgorithm.SHA256,
        input,
        {
          encoding: Crypto.CryptoEncoding.BASE64,
        },
      );
      return value.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    },
    load: (id) => SecureStore.getItemAsync(storageKey(id)),
    save: (id, value) =>
      SecureStore.setItemAsync(storageKey(id), value, {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      }),
    remove: (id) => SecureStore.deleteItemAsync(storageKey(id)),
    post: postTransport(fetch),
    socket(url, headers) {
      const NativeSocket = WebSocket as new (
        url: string,
        protocols: string[],
        options: { headers: Record<string, string> },
      ) => WebSocket;
      return new NativeSocket(url, [], { headers });
    },
  });
}
