# Security, privacy, and protocol sync

Crowbar mobile talks directly to a user's CrowbarOS machine over Tailscale HTTPS. There is no cloud relay, no telemetry, and no push notification server.

## Storage and credential boundaries

- **Keychain / Secure Enclave (`apps/mobile/modules/crowbar-signing`, `apps/mobile/src/native/auth.ts`):** Holds device-only session credentials and wrapped P-256 signing keys for DPoP proofs.
- **SQLite cache (`apps/mobile/src/native/cache.ts`, `packages/client-runtime/src/cache.ts`):** Stores machine metadata, projects, threads, recent turns, replay cursors, and unsent drafts inside the app sandbox. Treat all cached content as private.
- **Turn images:** Held in memory only and dropped when the machine is forgotten, revoked, or switched. A 64 MB budget covers originals and thumbnails, except what is in use: the thumbnails of mounted rows and the originals of the open full-screen page and its neighbours. Treat their bytes as hostile: check the real type and pixel size before decoding. Sharing writes one copy with complete file protection and deletes it when the share sheet closes.
- **Found messages:** What a search brings back is text of the person’s threads, so it stays in memory. The results are dropped when the machine is forgotten or revoked. The route of an opened match keeps its excerpt until the thread is left, but the transcript stops showing it for good on a revoke. Never store or log it, or the text that was searched for.
- **File diffs:** Hold whole lines of the person's files, so they stay in memory, in JS and in the native view's store, and are dropped when the machine is forgotten, revoked, or switched. Never log one.
- **Files that wait with a draft (`modules/crowbar-composer-editor`, `packages/client-runtime/src/outbox.ts`):** Copied into the sandbox under random names, with complete file protection and left out of backups. Images are encoded again, which removes where and with what they were taken. The draft holds only a file's id, name and size. A file is deleted when it is removed, sent or its thread or machine goes, and at start when no draft names it. A thread counts as gone when a snapshot lacks it, because the host lists every thread there, archived ones included. **A revoke keeps them**, like the text beside them: it can come from a wrong clock, the app offers Retry, and a photo taken in the composer may exist nowhere else. Forgetting the machine deletes them.
- **Nothing is sent twice by the app.** Uploads can be repeated safely, because the host ignores a part that is not the next one. A `send` can't, so a mark is saved with the draft before it goes out, and leaves in the same write as the draft once the host has answered. After a lost reply or a restart in between, the app says that Lever may have it, and only a tap sends it again. **The one exception is the first message of a thread in a copy, and only after the host said `preparing`:** the same request goes out again with the same key, on the same connection, for at most 90 seconds, because Lever starts one thread for a key. Its key and the mark have to be on the disk before it goes out at all. Never clear the mark because the person typed. An attempt ends with its connection for the same reason.
- **Origin pinning:** Every registration is pinned to its `machineId` and HTTPS origin. A changed origin must trigger `OriginChangedError` and require explicit forgetting and fresh pairing—never silently follow a redirect or new host.
- **No offline action queue:** While offline, users may browse cached turns and edit local drafts, but mutations (`send`, `stop`, `answer`, `answer_secret`, `archive`, etc.) are never queued silently for later replay.

## Private requests (`answer_secret`)

Private credential prompts have strict invariants enforced in code review and lint (`crowbar/no-secret-persistence`):

- Values live only in memory, in the `privateValues` that the prompt's own card holds, and in its native fields—never in shared state, SQLite, `expo-sqlite/kv-store`, drafts, navigation params, error strings, or `console.*` output.
- Fields must use `secureTextEntry`, `autoCorrect={false}`, `autoCapitalize="none"`, `spellCheck={false}`, `autoComplete="off"`, and `textContentType="none"`.
- Values must clear at once when the host confirms them, on decline (before the request goes out), and on unmount. Clearing takes them from the native fields at once and also mounts new fields, because React Native's input state and the saved view state keep copies that `clear()` doesn't reach, least of all while the card is hidden.
- A send that is not confirmed keeps the values, so the person can try again, and says that it could not be confirmed. The host may have taken them and only the reply was lost: the prompt then goes away by event, and its card takes the values with it.
- A private card may be collapsed or out of turn, but it stays mounted, because nothing else holds what was typed. It unmounts, and so clears, when this device loses the right to answer.
- Desktop-only approvals (`root_ask`, `window_share`) are never answerable from the phone; UI renders passive status only.

## Agent text is untrusted

An answer comes from a model that may have read hostile text, so rendering it must not contact anyone or act on its own.

- **Images are never loaded.** An image URL can carry private data to its host. The parser turns every image into a link, so no image node exists for native code to fetch.
- **Links open only on a tap, and only `http`, `https`, and `mailto`** (`features/links.ts`). Every other scheme is refused and shown to the reader, including Crowbar's own. There are no link previews, which would fetch the page on a long press.
- **A link's words can lie, so its real address is shown.** It heads the long-press menu, and VoiceOver reads it except in a table, which the library gives it only as whole rows. A tap asks first when the words give a web address on another host.
- **Hostile text must not hang or crash the app.** The parser caps nesting, because everything after it recurses and each quote or list moves its text further off a phone's screen. The highlighter (`components/ui/highlight.ts`) has a fixed amount of work per block and shows the rest plain.
- **Raw HTML is shown as text.**
- **A diff shows the characters that could disguise it.** Bidi and other control characters are drawn as `\uFFFD` in code, file names, menus and spoken labels (`components/ui/visibleText.ts`), because they can make code read in another order than it runs and a script look like a text file. Copy and requests use them as they are. Lines are cut into rows of at most 400 characters, or one minified line would be a bitmap of hundreds of megabytes, and the highlighter's fixed amount of work covers diffs too.

These rest on `patches/react-native-enriched-markdown@1.2.0.patch`, because upstream loads images, drops HTML blocks, lets UIKit open links itself, previews a link's page on a long press and titles its menu with the link's words, and has no nesting limit. The same patch moves code out of lists and keeps copied text true to its source: tabs in code, hard breaks and escaped characters, and a selection that lasts while an answer streams. pnpm refuses to install if the version moves without the patch. When upgrading, carry the patch over and repeat the checks in the `markdown` preview scene.

**Never allow that package's install script.** It downloads tree-sitter grammars from npm by version with no hash to check them against, and they would be compiled into the app. Highlighting uses `@codemirror/legacy-modes` instead, pinned by the lockfile like any other dependency.

## Host features

Hosts update separately from the app, so each addition to `v1` is a named feature that both ends agree on whenever they connect (`Feature` in `packages/contracts`, the list the app reads in `packages/client-runtime/src/auth.ts`).

- **Name a feature only once the decoder reads all of it.** The host then sends its fields and events, and our schemas are strict, so one unknown field ends the connection.
- **`registration.features` decides whether a control exists.** Without the feature the control is absent, not disabled. `MachineClient.request` also refuses to send such a request.
- **A field that says "not known yet" is not a value.** `switches: null` on a thread and an absent `switches` on a Model mean that Lever has not read them. Never show either as off or as none.
- **A saved view remembers the features it was read with.** When they change, its cursor is dropped and a fresh snapshot replaces it together with the saved turns, because a resumed stream never fills in the new fields of records it already sent.

## Preview build isolation

- The scripted simulator preview (`apps/mobile/src/preview/`) is gated on `APP_VARIANT !== "production"` and `EXPO_PUBLIC_CROWBAR_PREVIEW === "1"`.
- `crowbar/no-preview-in-production` forbids importing `preview/` or reading `EXPO_PUBLIC_CROWBAR_PREVIEW` outside `apps/mobile/index.ts`, `apps/mobile/app.config.ts`, and `apps/mobile/src/preview/`.
- CI verifies that `APP_VARIANT=production EXPO_PUBLIC_CROWBAR_PREVIEW=1 pnpm ios:bundle --source-maps external` followed by `pnpm exec tsx scripts/check-ios-bundle.ts` excludes all preview modules and sample strings from the production bundle.

## Keeping v1 fixtures pinned to `crowbaros`

CI compares every file in `packages/contracts/fixtures/v1/` byte-for-byte against a pinned `crowbaros` commit: `auth.json`, `lever.json` and `protocol.json` for plain `v1`, and one file per host feature the app reads. When updating the protocol:

1. Copy all of them from the same `crowbaros` commit under `libs/crowbar-protocol/fixtures/remote/v1/`.
2. Update the pinned commit SHA in both `.github/workflows/ci.yml` and `README.md` in the same PR.
3. Update `packages/contracts/src/`, `packages/client-runtime/src/`, and `docs/internals/lever-parity.md` (moving resolved items out of _What is still missing_).
4. Keep local hostnames, Tailscale addresses, device IDs, signing identities, and pairing grants out of Git and shared PR evidence.
