# Preview Crowbar on an iPhone simulator

The development client runs on a Mac. Metro runs in the worktree you edit, which can be on Linux. The preview uses the app’s own screens, navigation, client and SQLite cache. A scripted desktop supplies the responses. No pairing, model calls or live data are needed.

## Start a preview

From the repository root, install dependencies with `pnpm install --frozen-lockfile` once per worktree. Run `pnpm ios:preview` to start Metro and open Crowbar Dev on the configured simulator. Accept **Open in Crowbar Dev** if iOS asks. Look for **Sample desktop** on the thread list.

Keep that terminal open. Edit a component to see Fast Refresh. Running `pnpm ios:preview` again reopens the same worktree's active preview. In another terminal, try the following commands.

```sh
pnpm ios:preview show thread light
pnpm ios:preview show composer dark
pnpm ios:preview show stream dark
```

Each `show` opens a fresh sample. In a link, `/held` after the theme (`crowbar-dev://preview/busy/dark/held`) lets a running turn say half of its text at once and then stand still, and gives `reconnecting` no answer. Tap Reply to raise the keyboard. Settings changes the app theme independently of the simulator’s appearance. The preview defaults to Light. Ctrl+C in the first terminal closes Metro and its tunnel.

| Scene                                           | What to check                                                                                                                |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `threads`, `empty`                              | Project groups, unread status, Current and Archived, an empty list                                                           |
| `projects`, `projects-archived`, `add-project`  | Projects with every icon, a long name or no threads, archived ones with Restore, and the folders of the sample home          |
| `thread`, `composer`                            | Earlier turns, work details, changed files and a multiline draft                                                             |
| `work`                                          | A long run of steps folded into one row, a failure in it, and long output that loads in pages                                |
| `commands`                                      | Commands and skills above the composer once you tap Reply, and picking one into the draft                                    |
| `search`, `search-match`                        | Messages the desktop found below the threads, and a thread opened at one, with turns missing after it                        |
| `model`                                         | The sheet for harness, model, effort and mode, over its thread                                                               |
| `stream`                                        | Streaming text, steering, stopping and completion                                                                            |
| `markdown`, `markdown-stream`                   | Every Markdown element, code in several languages, refused links, and the same text while streaming                          |
| `images`                                        | Turn images of many shapes, slow, failing and damaged ones, the full-screen viewer                                           |
| `attachments`                                   | Images, files and quotes in sent messages, and a draft with one of each whose first upload is refused                        |
| `quotes`                                        | A sent message whose long quote is shortened, with one line after it                                                         |
| `long-message`                                  | Messages of up to 21,800 lines in the Inspector. Use screenshots there, because `snapshot` takes minutes                     |
| `outcomes`, `queued`                            | Turns that stopped, failed or were interrupted, queued messages, and copying text the host cut                               |
| `timeline`, `compacting`                        | Compactions, declined work, a turn from another day and a suggested message, and a clock that began before the app connected |
| `thread-marks`                                  | A list with a title being written, finished threads and two harnesses of one kind                                            |
| `changes`, `changes-long`                       | Diffs of every kind, one that fails once, and as many changed lines as the host keeps for a turn                             |
| `failure`, `failure-read-only`, `interrupted`   | Failure cards with every button, with none, and a question that only the host knows                                          |
| `busy`                                          | A long answer to read back in, with thoughts, a subagent, a steer and queued messages                                        |
| `background`, `activity`, `background-held`     | Stopping a background command, one that won’t stop, taking back a message, a held queue                                      |
| `delegates`, `delegate`                         | Work given to delegates in every stage, one of them live beside or above its parent, and stopping a group                    |
| `waits`                                         | What wakes an idle thread later, one of them held, and the question before Claude Code’s jobs end                            |
| `thread-actions`, `fork`, `closing`             | Deleting, forking (the first answer is lost), a fork that can’t be deleted, a wait for windows                               |
| `project-actions`, `project-notes`              | Actions that ran, fail, run on, change and lose their first answer, and notes of every kind and source                       |
| `full-access`                                   | A thread that runs commands without asking                                                                                   |
| `permission`, `question`, `private`, `desktop`  | Decisions, custom answers, masked dummy input and desktop-only requests                                                      |
| `prompts`, `questions`, `approval`              | Several requests at once, a long set of questions, and a long command in the middle of a turn                                |
| `private-retry`                                 | A private answer that fails once                                                                                             |
| `offline`, `reconnecting`, `error`, `read-only` | Cached turns, navigation bar status, Reconnect, Retry and restricted controls                                                |
| `new-place`, `place`                            | A new thread’s project folder with somebody else at work in it, and the sheet of branches and copies                         |
| `settings`, `new`, `pair`, `catalog`            | Appearance, starting a local conversation, unpaired screen and the design-system Component Catalog                           |

## Automated layout audit and scripted scenarios

Run deterministic layout/accessibility checks and scripted multi-step flows against the running preview using your `agent-device` launcher:

```sh
pnpm ios:audit sweep --out /tmp/crowbar-audit/after --agent-device "$AGENT_DEVICE" -- "${TARGET_ARGS[@]}"
pnpm ios:audit sweep --scenes all --text-size accessibility-large --orientation landscape --out /tmp/crowbar-audit/large --agent-device "$AGENT_DEVICE" -- "${TARGET_ARGS[@]}"
pnpm ios:audit compare --before /tmp/crowbar-audit/before --after /tmp/crowbar-audit/after --out /tmp/crowbar-audit/diff --fail-on-regression
pnpm ios:scenarios --agent-device "$AGENT_DEVICE" -- "${TARGET_ARGS[@]}"
```

The scenarios turn the simulator upright and leave it so. `--list` names them, and `--case <id>` runs one.

The audit verifies zero render errors, zero clipped fixed chrome, zero overlapping sibling controls, zero controls under system bars or the software keyboard, and 44pt minimum touch targets, generating `report.md` and annotated PNGs. `--scenes all` covers every scene. The sweep opens held samples, so a running turn is captured halfway, and a scene that can't be captured counts as a failure without ending the sweep. `--text-size` and `--orientation` go into the capture names. At the end, or after Ctrl+C, the simulator gets its text size back and is upright or sideways as before. After a portrait sweep, a simulator that was in `landscape-right` comes back in `landscape-left`, because `agent-device` can’t tell which of the two it was. A control that is large enough, but partly out of sight in its scroll area, is listed as `clipped by scrolling` and doesn't count. Never commit generated audit output.

Some findings stay in the report and need no fix, because iOS draws or measures those controls that way and they work:

- iPhone Duo, folded: `Back` and `Search` in the system's bar at the right edge count as 38×38. They are drawn larger, and taps outside that frame work. The scenarios allow for exactly this, the audit lists it.
- iPhone Duo unfolded, and iPhone and iPad in landscape: `Threads`, `New thread` and `Settings` above the sidebar count as covered. Taps on them work.
- `Clear text` and `close` in the system's search field, which iOS makes 20×20 and 38×38.
- Sheets: `elementDetection` without a name or a place is the text of the app behind the sheet.
- "Not human-readable" is said of names that are what they should be: model names such as `GPT-6.3`, and images named after their file, such as `Station.png`. The second can come without the name.
- The contrast of the system's search field, whose glass the audit can't see through.
- `delegates` in the iPad’s landscape: `Add attachment` and `Model and access` are there twice, once in each conversation. The bar above each column says whose they are.
- Links within a sentence, which are as high as their line.

If most messages, code lines or `Toggle sidebar` turn up as findings at once, look at `warnings` in `snapshot --json`. After a very long screen such as `changes-long`, `agent-device` can give up its simulator reader until the app is relaunched (`circuit-disabled`), and XCTest, which it reads with instead, lists plain text as controls. Relaunch the app and repeat the sweep. The unfolded iPhone Duo is always read by XCTest, which can’t read `changes-long` at all: look at that one yourself.

Use dummy text only. Samples are held in a separate in-memory database and reset on a new scene or reload. Sends and decisions are local simulations. Pairing is disabled. Use a [physical phone](verification.md) for Secure Enclave signing, camera scans and real network checks.

## Work with agents

In T3 Code, enable **Use devices** and **Agents can use devices** in the development environment’s Devices settings. For a remote Mac, select **Add source → Machine over SSH**, enter the same SSH alias used below and test the connection. Start a fresh agent session after enabling access. Open **Device** in the thread’s right panel to watch or interact with the simulator.

Agents can run `pnpm ios:preview serve` to bring up Metro and the tunnel without choosing a simulator. The command prints the Expo launch link. Use `pnpm --silent ios:preview url` to retrieve it again. Open that link in Crowbar Dev with the device launcher, then use links of the form `crowbar-dev://preview/question/dark`. See the [agent skill](../.agents/skills/crowbar-ios-preview/SKILL.md) for the full workflow.

To compare two sizes, run `pnpm ios:preview open --device "Larger iPhone"` with the second simulator’s name. Pass `--device` to `show` to target it. Two simulators can share Metro while showing different samples. Concurrent worktrees need different simulators and ports. Use the same `--port` on every command for a given worktree.

## Recover a preview

- If the Mac sleeps or SSH drops, wake the Mac and run `pnpm ios:preview` again. The preview process exits when the tunnel closes.
- If a port is busy, `pnpm --silent ios:preview url` checks whether the server belongs to this worktree and has the sample desktop enabled. Leave unrelated servers running. Use `pnpm ios:preview --port 8082` to choose a different port.
- If a scene link opens the Expo launcher, use `pnpm ios:preview open`, wait for **Sample desktop** and retry the scene. If the simulator has no Crowbar Dev app, run `pnpm ios:simulator` first.
- If the software keyboard stays hidden, disable **I/O → Keyboard → Connect Hardware Keyboard** in Simulator for that phone.

## Set up a new machine

1. Install Node 24 or newer and the pnpm version pinned in the root package on both machines. On the Mac, install Xcode 26 or later, an iOS 26 or later simulator runtime and CocoaPods. Select Xcode under **Settings → Locations → Command Line Tools**. Verify that `xcrun simctl list devices available`, `node --version`, `pnpm --version` and `pod --version` work from the shell the preview will use.
2. Choose a dedicated simulator in Xcode. Keep the host and device choices local. With a remote Mac, verify noninteractive SSH and set `git config --local crowbar.iosHost <ssh-alias>`. Omit the host when developing directly on the Mac. Set `git config --local crowbar.iosDevice "<simulator name>"`. The environment variables `CROWBAR_IOS_HOST` and `CROWBAR_IOS_DEVICE` override these defaults.
3. Run `pnpm ios:simulator`. To install on multiple simulators from a single build, pass their names as separate quoted arguments. This sends the current build inputs to a disposable directory on the Mac over SSH, runs Expo prebuild and CocoaPods, and builds a Debug simulator app. Use it only with trusted worktrees. CocoaPods needs Xcode user script sandboxing disabled for this build. The command leaves the Mac’s checkout, signing settings and global Xcode preferences alone.
4. Run `pnpm ios:preview`. The server binds to loopback. For a remote Mac the command creates an SSH reverse forward on the same loopback port and checks it before printing the link. The default port is 8081. Rebuild after changing native modules, native dependencies or Expo config plugins.

The preview starts with `EXPO_PUBLIC_CROWBAR_PREVIEW=1` in development. Normal development starts with real pairing. Production builds exclude the preview modules even if the flag is set.
