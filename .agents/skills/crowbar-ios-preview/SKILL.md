---
name: crowbar-ios-preview
description: Run, inspect and verify Crowbar mobile UI changes in an iOS Simulator from a local or SSH-connected Mac. Use for React Native screens, layout, keyboard behavior, navigation, appearance, accessibility or sample states in crowbar-mobile.
---

# Crowbar iOS preview

Use the production screens with an in-memory sample desktop. Run commands from the mobile repository root. In a fresh worktree run `pnpm install --frozen-lockfile` once. The [setup guide](../../../docs/ios-preview.md) covers the Mac, SSH and native builds.

## Connect

1. In T3 Code call `device_list`. Pick an available iOS **simulator** on the configured Mac, preferring one named Crowbar. Use `device_open` with both IDs and keep its returned launcher and target arguments for that device. Leave other agents' devices alone.
2. Run `pnpm --silent ios:preview url`. If there is no preview for this worktree, start `pnpm ios:preview serve` in a long-running terminal. It prints a development link after Metro and any SSH tunnel are ready. For a concurrent worktree use a different simulator and a free `--port` on both hosts. Pass the same port to `url`.
3. With the launcher from step 1, run `open org.crowbaros.crowbar.dev '<development link>'`. Keep the whole URL quoted. Wait for **Sample desktop**. If the launcher has expired, request it again. Use the launcher's help for the installed version.
4. Use that launcher for every UI action. For example, `open org.crowbaros.crowbar.dev 'crowbar-dev://preview/composer/paper'` opens the seeded draft. The deep link works once the preview bundle is running. A fresh link resets that simulator's sample, drafts and navigation. The Settings screen also switches themes.

Outside T3, use `pnpm ios:preview` and `pnpm ios:preview show composer paper` with a configured simulator. If T3 reports missing session access, explain that a fresh session is needed for its managed controls. Use a standalone simulator driver only when authorized.

## Observe and verify

- Start with the affected scene. See `pnpm ios:preview --help` for every name. Use `threads` for Current and Archived, `thread` for scrollback and work details, `stream` for Steer and Stop, `permission` and `question` for responses, `error` for Retry, and `reconnecting` for the transition back to Live.
- Take an accessibility snapshot (`snapshot -i`) and a screenshot (`screenshot before.png`) with the pinned launcher. Use `press @eN --settle` or `fill @eN 'Sample text' --settle` with a real ref from the latest snapshot. Refresh refs after navigation. Open the images and inspect clipping, safe areas and contrast. Use `record start demo.mp4` and `record stop` for movement or timing.
- For composer work, open `composer`, focus Reply, confirm the software keyboard appears, type a line and check that Send stays reachable. For layout changes compare small and large iPhones, affected appearances (Light, Dark, Paper) and larger text as relevant. Restore any simulator settings you changed.
- Check the same state after the edit. Fast Refresh handles TSX and styles. Rebuild only when native inputs change. Run `pnpm check`. Report actions, observations, evidence and states you could not reach.
- Use dummy text only. Never use a pairing grant, real credentials or a live host for samples. The physical verification checklist is separate. Close only sessions and processes you started, keeping a requested live preview open.
