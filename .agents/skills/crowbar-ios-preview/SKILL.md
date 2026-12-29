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
4. Use that launcher for every UI action. For example, `open org.crowbaros.crowbar.dev 'crowbar-dev://preview/composer/dark'` opens the seeded draft, and `crowbar-dev://preview/catalog/light` opens the Component Catalog. A fresh link resets that simulator's sample, drafts and navigation.

Outside T3, use `pnpm ios:preview` and `pnpm ios:preview show composer dark` with a configured simulator. If T3 reports missing session access, explain that a fresh session is needed for its managed controls. Use a standalone simulator driver only when authorized.

## Automated audit and scenarios

Run the deterministic layout/accessibility audit and scripted scenarios with your pinned `agent-device` launcher and target arguments:

```sh
# Sweep affected scenes across Light and Dark (writes report.md + annotated PNGs):
pnpm ios:audit sweep --scenes threads,thread,composer,catalog --themes light,dark \
  --out /tmp/crowbar-audit/after --agent-device "$agent_device_command" \
  -- "${agent_device_target_args[@]}"

# Every scene, at a larger text size and sideways (the sweep restores both settings):
pnpm ios:audit sweep --scenes all --text-size accessibility-large --orientation landscape \
  --out /tmp/crowbar-audit/large --agent-device "$agent_device_command" \
  -- "${agent_device_target_args[@]}"

# Compare against a baseline capture (exits non-zero on regressions):
pnpm ios:audit compare --before /tmp/crowbar-audit/before \
  --after /tmp/crowbar-audit/after --out /tmp/crowbar-audit/diff \
  --fail-on-regression

# Run deterministic multi-step flow scenarios:
pnpm ios:scenarios --agent-device "$agent_device_command" \
  -- "${agent_device_target_args[@]}"
```

## Observe and verify

- Start with the affected scene (see `pnpm ios:preview --help` for every name, including `catalog` for design-system primitives).
- Inspect the rendered screenshots and annotated audit PNGs yourself—check layout hierarchy, clipping, safe areas, contrast, and touch ergonomics across **Light** and **Dark** and across Compact (iPhone) and Wide (iPhone Duo / iPad) viewports when relevant.
- For composer work, verify `composer` raises the software keyboard, keeps the input uncovered, and keeps `Send` reachable. Restore any simulator settings you changed.
- Check the same state after the edit. Fast Refresh handles TSX and styles; rebuild (`pnpm ios:simulator`) only when native inputs change. Run `pnpm check`. Report actions, observations, evidence, and any states you could not reach.
- Use dummy text only. Never use a pairing grant, real credentials, or a live host for samples. Never commit audit PNGs or reports to Git; upload PR evidence to GitHub. Close only sessions and processes you started.
