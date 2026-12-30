# Architecture

Crowbar mobile separates protocol validation, host synchronization, and iOS presentation into strict layers. Complexity lives in `packages/client-runtime` and `apps/mobile/src/native/`; feature screens stay thin and declarative.

## Dependency direction

Dependencies flow strictly downward. Upward or sideways boundary crossings are lint errors (`crowbar/layer-imports`).

```text
packages/contracts          (pure Zod schemas, scopes, v1 fixtures)
        ▲
packages/client-runtime     (auth, DPoP, WS replay, SQLite cache/drafts via ports)
        ▲
apps/mobile/src/
  ├── design/               (semantic color, surface, spacing & font tokens)
  ├── components/ui/        (design-system primitives; only layer importing design tokens directly for chrome)
  ├── native/               (iOS ports: Keychain/Secure Enclave, SQLite, local Expo Swift modules)
  ├── layout/               (adaptive workspace shell, width classes, session store hooks)
  ├── features/             (declarative screens & pure feature logic; never imports native/ or preview/)
  ├── router/               (root stack, route presets, explicit navigation intents)
  └── preview/              (in-memory scripted desktop host & scenes; dev-only, stripped in production)
```

### Hard package invariants

- **`packages/contracts`** imports only `zod` and sibling contract files. No runtime I/O, no timers, no React.
- **`packages/client-runtime`** takes narrow ports (`Cache`, `Auth`, HTTP/WebSocket upgrade headers) and never imports `react`, `react-native`, `expo-*`, or Node-only APIs in `src/`. Another host or test harness must be able to drive it directly.
- **`apps/mobile/src/features/`** never imports from `native/`, `preview/`, `expo-sqlite`, `expo-secure-store`, or `apps/mobile/modules/`. All host communication flows through `useHost()` / `useSession()` in `layout/session.tsx`.
- **`apps/mobile/src/preview/`** is reachable only from `apps/mobile/index.ts` under `APP_VARIANT !== "production"` and `EXPO_PUBLIC_CROWBAR_PREVIEW === "1"`. Production bundles must exclude it completely (`scripts/check-ios-bundle.ts` and `crowbar/no-preview-in-production`).

## State and React Compiler

- Runtime state lives in `MachineClient` and enters React through `useSyncExternalStore` in `layout/session.tsx`. Derive view data during render rather than copying it into component state.
- The machine state changes with every streamed token, so no component subscribes to all of it. Each selects what it needs: `useMachineValue` for one value, `useTurn` for a transcript row, `useHost` or `useAccess` for the connection. This relies on the runtime keeping the identity of every record an event did not change.
- Text and file lists read from the host live in one in-memory store per machine (`features/outputStore.ts`), shared by transcript rows and the Inspector. Go through it, never `machine.request` in a component, so no page is requested twice. A copy is only trusted while the item's own record and the host's epoch are the ones it was read under (`isCurrent`), and the UI says so while it is not. After a host restart alone, reading its last page again shows whether the pages before it still hold and what has followed. The store is dropped when the machine is switched, forgotten, or revoked. Transcript rows unmount when scrolled away, so whether they are open lives beside it, not in the row.
- File diffs live beside it in `DiffCache` (`packages/client-runtime`). It reads every file of an open turn, visible ones first, and publishes only whole files. Pages are never joined across connections. A diff never changes once its turn has ended, so one that was read stays right after a reconnect or a host restart.
- What a search finds lives in `MessageSearch` (`packages/client-runtime`), in memory only. It has one request out at a time and drops every match with the text it belongs to. The host has two places for searches of all devices, so a refusal is asked again before it is shown.
- A project's actions, runs and notes live in `ProjectActions` and `ProjectNotes` (`packages/client-runtime`), in memory only, and are read while a pane shows them. Events and lists come on two connections, so either can be ahead. A list tells what stands at its cursor, and only events after that change it. Only a read that began after a run was known can say that it is gone. Once events could have gone missing, a run is "last seen running" until the host names it again.
- What a thread gave to delegates lives in `Tasks` (`packages/client-runtime`), in memory only, because the snapshot has none of it. Reading a thread's tasks also starts their events, and a new connection or snapshot can end those, so every open thread is read again then. An event can arrive after the reply that already counts it, so each task keeps the sequence it came with. The host pages by when a group was made, and an old turn can still give work away, so only reading to the end tells which groups a turn has. Lever makes a new group at once and tells of its tasks one by one, so a group can be stopped only once a read has given all of it and the events have come as far as that read: until then the phone may not know of jobs that would end with it.
- The host sends each text of a turn whole unless the turn's `cut` names it. It cuts long ones only once nothing in the turn can change, so a text being read whole can become its own first 64 KB: the store keeps the whole one until as much has been read. Read only cut texts, and measure them natively (`TextPane`): one page can be a megabyte, which a React Native `Text` lays out in full.
- Expo enables the React Compiler via `experiments.reactCompiler: true` in `apps/mobile/app.config.ts`. Release builds bail out silently unless checked, so `apps/mobile/test/reactCompilerCoverage.test.ts` compiles every file in `apps/mobile/src/` with Metro's release Babel pipeline and fails on any compile error or skip.
- Do not write manual `useMemo`, `useCallback`, or `React.memo` (`crowbar/no-manual-memo`), and do not add `"use no memo"` directives to hide a bailout—fix the underlying code.
- Effects (`useEffect`, `useLayoutEffect`) exist only to synchronize with external systems (AppState, Linking, navigation headers, native module lifecycles, preview DB teardown). Every effect must carry a reasoned suppression (`crowbar/no-unreasoned-state-sync` + `crowbar/require-suppression-reason`).

## Native modules and prebuild

- `apps/mobile/ios/` is disposable and regenerated by `expo prebuild --clean --platform ios`. Keep all native code inside `apps/mobile/modules/` and Expo config in `apps/mobile/app.config.ts`.
- Keep local Expo modules minimal and focused on gaps where React Native cannot deliver native iOS behavior (Secure Enclave signing, native `UIMenu`/context menus, native split chrome, native image viewing, native composer input).
- **Diffs are parsed in JS and drawn natively.** `components/ui/diffDocument.ts` turns a diff into display rows and hands them over once, as one string. After that only the document's id crosses the bridge, never its text as a view prop, which Expo would compare on the main thread. The view knows every row's exact height, from the same line breaks it draws with. Never give its table an estimated height: correcting one moves the text under the reader. Syntax colors follow for the rows around the visible ones, and each hunk has one highlighter state for the old side and one for the new.
- Any change to `apps/mobile/modules/`, native dependencies, or `app.config.ts` requires rebuilding the simulator dev client (`pnpm ios:simulator`). TSX/TS changes reload over Metro Fast Refresh.
