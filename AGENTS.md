# Crowbar mobile

Crowbar mobile is the iOS companion for [CrowbarOS](https://github.com/crowbaros/crowbaros) Lever threads over Tailscale—targeting **iPhone, iPhone Duo, and iPad**. Two people build it, Jim Martin and Jason Alexander, each working with coding agents.

**North star:** Working with Lever on your phone or tablet should feel like working with Lever on your computer—quiet, calm, native iOS craft (_"Quiet surface. Sharp mind."_), never a stack of generic buttons.

## Ways to hurt yourself

1. **Leaking local or private material.** Never commit local machine names, simulator identifiers, Apple Team IDs, signing profiles, pairing grants, private answers, or PR-only screenshots/audit artifacts.
2. **Killing by pattern.** Never `pkill -f`, `pgrep | kill`, or kill a PID matched by name or path. Stop only PIDs you spawned or verify `/proc/<pid>/cwd` belongs to this worktree.
3. **Treating `apps/mobile/ios/` as source.** Clean `expo prebuild` replaces that directory. Put native changes in `apps/mobile/app.config.ts` and `apps/mobile/modules/`.
4. **Mixing preview and real hosts.** Simulator previews and automated scenarios use the in-memory sample desktop and dummy text only. Never pass a real pairing grant, live host, or real credential to preview tooling.

## Hit every surface and state

Before calling a change done, check which of these apply and state what you verified:

- **Appearance:** `Light` and `Dark` (plus `System` following iOS).
- **Width classes:** Compact (iPhone / folded iPhone Duo), Medium (unfolded Duo / narrow split), Expanded (landscape Duo / iPad).
- **Typography and keyboard:** Default and larger Dynamic Type; software keyboard insets, focus, and Send/Steer reachability.
- **Connection and access states:** `live`, `offline`, `reconnecting`, `error`/`revoked`, `read-only`, `empty`.
- **Reverse states:** Every way in has a way out and a way to see it (archive/restore, read/mark unread, expand/collapse, pair/forget).
- **Contracts and docs:** Wire changes go in `packages/contracts` pinned to `crowbaros`. Update `docs/internals/` only when a documented decision, constraint, or trap changes.

## Verifying

- Run `pnpm check` from the repository root before handing back. It runs TypeScript typechecking, Oxlint (`oxlint-plugin-crowbar`), Oxfmt check, `knip`, React Compiler coverage, and contract/runtime/plugin tests.
- When changing entrypoints, config, or preview code, also verify preview exclusion in production:
  `APP_VARIANT=production EXPO_PUBLIC_CROWBAR_PREVIEW=1 pnpm ios:bundle --source-maps external && pnpm exec tsx scripts/check-ios-bundle.ts`
- For any iOS UI or layout change, follow the [Crowbar iOS preview skill](.agents/skills/crowbar-ios-preview/SKILL.md): run `pnpm ios:audit` (and relevant `pnpm ios:scenarios`), open the rendered captures, check clipping, safe areas, hierarchy, contrast, keyboard behavior, and touch ergonomics across `Light` and `Dark`, and fix rough edges before handing back.
- Proof of a fix is not automatically a permanent test. Follow the keep bar and deterministic testing rules in [testing.md](docs/internals/testing.md).
- Real pairing, Secure Enclave signing, and Tailscale connectivity follow the [physical verification checklist](docs/verification.md).

## Branches, pull requests, and guardrail exceptions

- `main` changes through pull requests from short-lived branches. Commit locally as you go; push, open a PR, or merge only when asked.
- One PR does one thing. Squash-merge titles are plain-language conventional commits: `fix(mobile): streaming turns no longer jump scroll position`. Scopes: `mobile`, `runtime`, `contracts`, `lint`, `preview`, `docs`, `ci`.
- Fill in [`.github/pull_request_template.md`](.github/pull_request_template.md). Under **Verification**, state exact commands, observations, and anything you could not run. Upload before/after captures or clips to GitHub—never commit them. End with the model and harness that did the work.
- **Guardrail exceptions:** A failing lint or architectural check names the pattern the change left. Fix the code. If a narrow exception is genuinely unavoidable, add a suppression with `-- <reason>` and list it under **Guardrail exceptions** in the PR with what following the pattern would take; the human accepts or refuses each one before merge.

## Documentation discipline

Most changes do not need a doc update. Agents can read the code.

- `docs/internals/` records architectural decisions, cross-boundary invariants, UX commitments, and traps that are hard to see from source alone.
- Never maintain feature catalogs, field inventories, or PR summaries that drift. Rewrite or delete stale prose when a documented decision changes.
- Keep temporary plans, scratch notes, and audit output outside the repo (or in ignored scratch paths).

## Where code lives

- `packages/contracts` — Zod v1 HTTP/WebSocket schemas, scope rules, and host-pinned fixtures. No platform runtime logic.
- `packages/client-runtime` — Pairing, DPoP auth, reconnects, replay ordering, SQLite snapshot/draft store behind narrow ports. Platform-agnostic.
- `apps/mobile` — Expo custom dev client: `design/` (semantic tokens), `components/ui/` (design-system primitives), `layout/` (adaptive workspace shell & session), `features/` (declarative screens), `router/` (stack & explicit navigation intents), `native/` (iOS ports), `preview/` (in-memory sample desktop), `modules/` (local Expo Swift modules).
- `oxlint-plugin-crowbar` — Custom Oxlint rules enforcing architecture, design-system usage, security, and deterministic tests.
- `scripts/` — Simulator build/preview, deterministic layout/a11y audit (`ios:audit`), scripted simulator scenarios (`ios:scenarios`), and production bundle checks.

### Internal docs by area

Read the matching doc before changing code in that area:

| Area                                                     | Read first                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------- |
| Package boundaries, ports & state lifecycle              | [architecture.md](docs/internals/architecture.md)                   |
| Adaptive layout (iPhone/Duo/iPad) & navigation           | [layout-and-navigation.md](docs/internals/layout-and-navigation.md) |
| Visual identity, semantic tokens & UI craft              | [design-and-ux.md](docs/internals/design-and-ux.md)                 |
| Desktop Lever parity & what is still missing             | [lever-parity.md](docs/internals/lever-parity.md)                   |
| Deterministic testing, keep bar & simulator audits       | [testing.md](docs/internals/testing.md)                             |
| Secrets, Secure Enclave, preview isolation & v1 fixtures | [security-and-protocol.md](docs/internals/security-and-protocol.md) |

## Taste

- Complexity belongs in `packages/client-runtime` and native adapters; feature screens stay declarative and dumb.
- Native iOS controls (`UINavigationBar`, `UIMenu`, sheets, swipe actions, SF Symbols) over generic stacked JS buttons.
- Inferred types over redundant annotations; `any` is banned.
- Let the React Compiler memoize; do not write manual `useMemo`/`useCallback`/`memo`.
- React effects are only for syncing with external systems (subscriptions, native handles, navigation headers) and must carry a `-- <reason>` suppression explaining what they sync with.
- Default to no comments; write one only for a non-obvious constraint or external quirk.
- If a guardrail fights the task in front of you, say so loudly and get human sign-off before bypassing it.
