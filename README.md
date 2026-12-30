# Crowbar

Follow and steer Lever threads from an iPhone over Tailscale. The
[CrowbarOS host](https://github.com/crowbaros/crowbaros/tree/main/lever/remote)
owns the threads, pairing grants and device list. There is no relay or push service.

- [Contracts](packages/contracts/src/) validates v1 HTTP and WebSocket messages.
- [Client runtime](packages/client-runtime/src/) owns pairing, DPoP, reconnects,
  event order, SQLite snapshots and drafts. It takes ports for signing, secure
  storage, HTTP, socket headers and SQLite. Another platform must supply those
  ports. A browser WebSocket alone cannot set the required upgrade headers.
- [Mobile app](apps/mobile/) uses an Expo custom development client, native
  navigation, the iOS Keychain and Secure Enclave. Pairing needs a physical
  iPhone. Expo Go cannot load the signing module.

## Preview the iPhone UI

Run `pnpm ios:preview` to open the development client with interactive sample threads. Use `pnpm ios:preview show composer dark` to jump to a multiline draft. The [preview guide](docs/ios-preview.md) covers first-time setup, remote Macs, T3 Code and the available scenes.

## Run the checks

Use Node 24 or later and pnpm 10.34.10. From the repository root run

```sh
pnpm install --frozen-lockfile
pnpm check
APP_VARIANT=production EXPO_PUBLIC_CROWBAR_PREVIEW=1 pnpm ios:bundle --source-maps external
pnpm exec tsx scripts/check-ios-bundle.ts
```

CI runs these checks on Linux. The bundle check verifies that production
excludes simulator samples even with the preview flag set.

CI also compares the v1 fixtures and those of the features the app reads with
[CrowbarOS 761d06e011](https://github.com/crowbaros/crowbaros/tree/761d06e0118d7719e78d5e59745db83fda5c9bc3/libs/crowbar-protocol/fixtures/remote/v1).
For a protocol update, copy every JSON file from the same revision
and update the pinned checkout in [CI](.github/workflows/ci.yml) and
this link together.

On Linux with Bubblewrap and unprivileged user namespaces, run the shared
client against a matching `crowbar-remote` executable. This check runs the real
authentication engine, HTTP listener, WebSocket, replay buffer and bridge on
loopback. It supplies a test Lever peer and simulated Tailscale Serve in an
isolated directory. It needs no tailnet access or account.

```sh
pnpm exec tsx packages/client-runtime/test/service.ts /path/to/crowbar-remote
```

## Install on an iPhone

Use a Mac with Xcode 26 or later, CocoaPods and a trusted iPhone on iOS 26
or later with Developer Mode enabled. Add your Apple Account in Xcode
under **Settings → Accounts**.
Select your paid team under **Signing & Capabilities** or set
`APPLE_TEAM_ID` locally. To use a free Apple ID, set `PERSONAL_TEAM=1`
and select your Personal Team or set `PERSONAL_TEAM_ID`. Set `BUNDLE_ID`
to a unique reverse-domain identifier if your team needs its own.

Run these from `apps/mobile` after installing workspace dependencies. The
generated iOS directory is disposable. Keep native changes in the config
and local Expo module because a clean prebuild replaces that directory.

```sh
export APP_VARIANT=development
pnpm exec expo prebuild --clean --platform ios
pnpm ios
```

For a standalone build, set `APP_VARIANT=production`, repeat the clean
prebuild, then run `pnpm ios --configuration Release`. Repeat prebuild
after changing team type. Use the same environment for prebuild, Xcode
and Metro. If Metro is already running for a different variant, restart it.

| Build       | Pairing link         | Bundle suffix |
| ----------- | -------------------- | ------------- |
| Crowbar Dev | `crowbar-dev://pair` | `.dev`        |
| Crowbar     | `crowbar://pair`     | none          |

Personal Team adds `.personal` to either suffix. Never check in signing
credentials, profiles, local team settings or device identifiers.

## Pair and use Lever

1. Join the same tailnet on both devices. On the desktop, follow the
   [host setup](https://github.com/crowbaros/crowbaros/blob/main/lever/remote/README.md)
   and run `crowbar remote enable`, then `crowbar remote pair`.
2. Scan the QR code in the app, paste the link or enter the HTTPS host
   and code. Both builds accept both schemes inside the app. Compare the
   displayed origin with the desktop before choosing **Pair**. A code
   works once for five minutes. Use `--read-only` to limit the session.
3. Select a project thread or start one. Use **Settings** to pair or
   switch machines. Use the inline composer menus to change the Model,
   effort and mode, and the header overflow menu to rename, mark unread
   or archive a thread. Use the iOS keyboard microphone to dictate a
   message.
4. If a machine sleeps, browse saved threads and edit drafts. Check the
   thread after reconnecting before manually resending an uncertain reply.
   The app never queues offline actions. Only the desktop can authorize
   root access or window shares.
5. Run `crowbar remote devices` and `crowbar remote revoke <id>` on
   the desktop to cut off a device. Revocation stops network access.
   It cannot erase copies already on the phone.

Each registration is pinned to its machine ID and HTTPS origin. If the
address changes, confirm it on the desktop. Choose **Forget machine** in
Settings to remove the old credential, cached threads and drafts from
this device. Pair again with a fresh code. If authentication fails, check
both clocks and use **Retry**. This only retries sign-in.

A fresh snapshot replaces the live view. Finished turns for threads still
on that machine remain available separately for offline reading. Opening a
thread while connected fetches its history from the host.

The session and wrapped key live in device-only
Keychain storage. SQLite holds machine metadata, projects, threads, recent
turns, replay cursors and drafts in the app sandbox. Treat this data as
private. Only submit third-party credentials through the masked private
request fields. Never put passwords in the composer or enter your
CrowbarOS password on the phone.

## Verification

[Issue 1641](https://github.com/crowbaros/crowbaros/issues/1641) tracks
the [two acceptance checks](docs/verification.md) separately. Verify
device signing and live network behavior on a physical iPhone.

The app icon comes from the [CrowbarOS brand kit](https://github.com/crowbaros/crowbaros/tree/993242fe405ef1bc26e562c77cf6a2be14bf1d2c/docs/branding/crowbaros-brand-kit).
The kit retains its artwork terms. The copied v1 fixtures retain the [host license](packages/contracts/fixtures/LICENSE).
