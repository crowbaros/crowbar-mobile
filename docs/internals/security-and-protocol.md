# Security, privacy, and protocol sync

Crowbar mobile talks directly to a user's CrowbarOS machine over Tailscale HTTPS. There is no cloud relay, no telemetry, and no push notification server.

## Storage and credential boundaries

- **Keychain / Secure Enclave (`apps/mobile/modules/crowbar-signing`, `apps/mobile/src/native/auth.ts`):** Holds device-only session credentials and wrapped P-256 signing keys for DPoP proofs.
- **SQLite cache (`apps/mobile/src/native/cache.ts`, `packages/client-runtime/src/cache.ts`):** Stores machine metadata, projects, threads, recent turns, replay cursors, and unsent drafts inside the app sandbox. Treat all cached content as private.
- **Turn images:** Held in memory only and dropped when the machine is forgotten, revoked, or switched. A 64 MB budget covers originals and thumbnails, except what is in use: the thumbnails of mounted rows and the originals of the open full-screen page and its neighbours. Treat their bytes as hostile: check the real type and pixel size before decoding. Sharing writes one copy with complete file protection and deletes it when the share sheet closes.
- **Origin pinning:** Every registration is pinned to its `machineId` and HTTPS origin. A changed origin must trigger `OriginChangedError` and require explicit forgetting and fresh pairing—never silently follow a redirect or new host.
- **No offline action queue:** While offline, users may browse cached turns and edit local drafts, but mutations (`send`, `stop`, `answer`, `answer_secret`, `archive`, etc.) are never queued silently for later replay.

## Private requests (`answer_secret`)

Private credential prompts have strict invariants enforced in code review and lint (`crowbar/no-secret-persistence`):

- Values live only in an in-memory `Map` ref inside the prompt component—never in SQLite, `expo-sqlite/kv-store`, drafts, navigation params, error strings, or `console.*` output.
- Fields must use `secureTextEntry`, `autoCorrect={false}`, `autoCapitalize="none"`, `spellCheck={false}`, `autoComplete="off"`, and `textContentType="none"`.
- Values must clear immediately on submit, decline, and component unmount.
- Desktop-only approvals (`root_ask`, `window_share`) are never answerable from the phone; UI renders passive status only.

## Preview build isolation

- The scripted simulator preview (`apps/mobile/src/preview/`) is gated on `APP_VARIANT !== "production"` and `EXPO_PUBLIC_CROWBAR_PREVIEW === "1"`.
- `crowbar/no-preview-in-production` forbids importing `preview/` or reading `EXPO_PUBLIC_CROWBAR_PREVIEW` outside `apps/mobile/index.ts`, `apps/mobile/app.config.ts`, and `apps/mobile/src/preview/`.
- CI verifies that `APP_VARIANT=production EXPO_PUBLIC_CROWBAR_PREVIEW=1 pnpm ios:bundle --source-maps external` followed by `pnpm exec tsx scripts/check-ios-bundle.ts` excludes all preview modules and sample strings from the production bundle.

## Keeping v1 fixtures pinned to `crowbaros`

CI compares the three files in `packages/contracts/fixtures/v1/` (`auth.json`, `lever.json`, `protocol.json`) byte-for-byte against a pinned `crowbaros` commit. When updating the protocol:

1. Copy all three JSON files from the same `crowbaros` commit under `libs/crowbar-protocol/fixtures/remote/v1/`.
2. Update the pinned commit SHA in both `.github/workflows/ci.yml` and `README.md` in the same PR.
3. Update `packages/contracts/src/`, `packages/client-runtime/src/`, and `docs/internals/lever-parity.md` (moving resolved items out of _Known v1 protocol gaps_).
4. Keep local hostnames, Tailscale addresses, device IDs, signing identities, and pairing grants out of Git and shared PR evidence.
