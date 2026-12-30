# Desktop Lever parity

Crowbar mobile should feel like working with Lever from the computer—calm, direct, and low-friction—adapted naturally to touch and iOS universal layouts. The goal is full desktop parity, not the subset that `v1` happens to carry.

## Two waves

- **Wave 1 (`v1`)** brings the native look and feel and everything the pinned `v1` protocol already supports. Nothing in it waits on the host. Tracked in [#12](https://github.com/crowbaros/crowbar-mobile/issues/12), [#13](https://github.com/crowbaros/crowbar-mobile/issues/13), and [#14](https://github.com/crowbaros/crowbar-mobile/issues/14).
- **Wave 2 (parity)** closes the gaps between `v1` and desktop Lever, one capability at a time, as host support lands through [crowbaros#2107](https://github.com/crowbaros/crowbaros/issues/2107). Tracked in [#15](https://github.com/crowbaros/crowbar-mobile/issues/15), [#16](https://github.com/crowbaros/crowbar-mobile/issues/16), and [#17](https://github.com/crowbaros/crowbar-mobile/issues/17).

A Wave 2 capability ships only with its contract: pin the host fixtures, extend `packages/contracts`, then build the UI. Hosts update separately from the app, so the UI must stay honest against a host that lacks it.

## Target interaction model (Wave 1)

This describes where Wave 1 ends up, not what is built today.

### Thread list / Sidebar

- Project-grouped **inset rows** showing title, concise secondary metadata (model, draft badge, relative activity), and quiet status markers for **Unread**, **Working/Streaming**, and **Needs you** (pending prompt or desktop wait).
- **One search field, two searches.** Titles, projects and models are searched on the phone at once, with every word in any order. Where the host has `history`, it also searches the text of messages, for one literal phrase and never in archived threads, as on the desktop. So the two can disagree, and that is right. Matches are grouped by thread within each page the host sends, so another page never adds rows above the reader, unlike the desktop, whose pages replace each other. A match opens its thread at its turn, with a note above the part it was found in, because the words can be cut off there or drawn as Markdown.
- **The harness's mark** stands before the metadata, always, where the desktop shows it only in a row's details. Two harnesses of one kind look alike, so their names come first in the metadata. The desktop tells them apart by accent color, which has a meaning of its own here. **Finished** is a quiet pill and hides **Failed**, as on the desktop. **Failed** comes from `last_turn`, never from saved offline turns, which can predate a later success.
- **Current / Archived** filter via a native segmented control or header filter menu—not stacked toggle buttons.
- Native **swipe actions** on rows for Archive/Restore and Mark unread.
- Native navigation bar with a compact machine/connection status indicator (not a noisy text paragraph pushed into every page), Settings icon, and New Thread icon.
- Persistent sidebar on Expanded widths, floating and collapsible on Medium; root list pushing to Thread on Compact (iPhone / folded Duo).

### Projects

- **The order is Lever's own, with pinned projects first.** Lever stores no other. The desktop's Move up, Move down and Order by recent use live in its drawer, so mobile can't share them and doesn't offer them. A project without threads has a heading too. Threads whose project isn't in the list end up under **Other threads**.
- **A heading is the project's menu**, in the desktop's order and words, with **`+`** beside it for a new thread there. The desktop has a submenu for the icon, where mobile asks in an alert. It also opens the project's own conversation from the name, which the host has no request for.
- **Focus** is this device's own filter, as it is the drawer's own on the desktop. It covers the list, both searches and where **New thread** starts, and ends when the project is archived or gone. It never closes the open thread.
- **The list alone is the truth** (`packages/client-runtime/src/projectChanges.ts`). A request goes out once and never again by itself. After a lost answer, a fresh list decides. For a new project that is a guess by its folder's name, since nothing else ties the two together.
- **Archiving reads what it ends and asks about exactly that.** If the work changed meanwhile, the host refuses, and **Review again** reads it anew. The host says that it waits for windows, but never how that ended, so the notice goes with the archiving, a new connection or **Dismiss**. The alert has counts where the desktop also names windows, requests, waits and schedules.
- **Threads of an archived project** can't be restored or deleted on their own, so those items are dimmed.
- **Remove has no Undo** and names no folder, because the host never sends a project's folder. Opening the same folder again brings the same project back.
- **Add project** goes through the folders of the person's home and opens or creates one. The host lists 64 of a folder, and **Go to folder…** reaches the others.

### Conversation and docked inline composer

- Full-bleed calm transcript: subtle quiet surface for user turns, borderless prose for Agent responses, clear Markdown rendering (headings, code blocks, lists, inline code).
- Compact **disclosure rows** for work items, reasoning, subagent groups, and changed-file summaries. Tapping expands compact inline details or opens an inspector sheet (or trailing column on Expanded widths) for long paged output (`read_text`) and changed files.
- **Changed files open their diffs** where the host has the `diffs` feature: every file of the turn in one list, with sticky headers, the desktop's word marks, and syntax colors the desktop doesn't have. Lines always wrap, as on the desktop. `turn_changes` carries no line counts and doesn't say which files are binary, so those appear as each diff is read, and a total that can't be exact says **At least**. Lever keeps 64 KB of a file and 256 KB of a turn, and the app says where a diff was cut. There is no more context to expand, and no diff of a running turn or an archived thread.
- Inline thumbnails for generated/attached turn images (`read_image`) opening a zoomable full-screen viewer.
- **Docked inline composer** anchored above the keyboard (like desktop Lever and T3 Code), as a native Liquid Glass capsule that morphs between its resting and editing forms without losing the draft, selection, or focus:
  - Auto-growing multiline input with iOS dictation support and preserved per-thread drafts across navigation, rotation, and reconnects.
  - One compact **Model · Effort trigger** opening a native sheet for **Harness, Model, Effort, and Mode** (calling `set_model`, `set_effort`, `set_mode` in place, without leaving the thread). `Full access` stays visible on the composer whenever it is active, except while a keyboard and large text leave room for only the text and the button. Tapping a harness only shows its models: `set_model` needs both, and the person picks the model. Lever refuses these changes while a turn runs, so the sheet says so instead of letting them fail. Lever answers before its event shows a change, so `features/threadChanges.ts` keeps one record per thread outside the sheet: no message goes out until the thread shows the change. Time or an old copy never ends one: without an answer or an event the app asks for a fresh copy and settles it by that. A change that was not made is reported on the composer too. Only choices the host gave on this connection can be chosen from or sent with. Older ones just name things. A Model's **switches**, such as Fast, sit between Effort and Mode. The host's `null` for a thread's switches means that nobody has read them since it started, so it never shows or counts as off, and a change is then checked by reading the thread. A switch that is on although its Model does not list it stays in the sheet until it is turned off. Full access has two IDs, `full-access` and, for a harness such as Codex, `unrestricted`. A move between those kinds of harness leaves the thread at `choose-access`, and Lever takes no message until the person chooses.
  - **Commands and skills** come up above the composer as desktop's do: `/` at the start of any word lists both, `$` only skills. In a sentence only names that start with what is typed count, because a path is likelier there. Lever's own drawer commands (`/model`, `/stop`) are not offered, since the host keeps them back and mobile has controls for them. A command that has to be the whole message, such as `/compact`, is held back while files are attached, because it would run without them. A project's own commands appear only once its thread exists, because `commands` takes a thread or a harness and never a project.
  - One button on the trailing edge: **Send** when idle, **Steer** when a turn is running and the composer has text, **Stop** when it is running and the composer is empty. A tap keeps the meaning it had when the finger went down, whatever the turn does meanwhile.
  - **Attachments sit in a tray above the text, inside the capsule.** They are not placed in the text, because the host takes ordered lists of files and quotes with no places in it, and it shows quotes first and images before documents. The tray keeps that order. A quote comes from the selection's own menu or, for a whole answer, from the control beside Copy, and each one can have a comment.
  - **Uploads start with Send**, because the host drops a file after ten minutes. Until the message itself goes out, the button is **Cancel sending**, with **Stop turn** in its menu while a turn runs. A document that was sent shows its name and size and can't be opened, because the host does not give it back.
- **A suggested message** from the harness is a chip above an empty composer. Tapping it puts the text into the composer and never sends it. Dismissing it, or sending anything, ends it for that turn.
- **What a turn says about itself:** the time below a message is when the turn started. Steers and queued messages have none, because the host sends none. A refused act says **Declined** or **Withdrawn** in place of **Failed**, and isn't counted as a failure. That one was allowed shows only in the opened row, where the desktop has a check mark on the closed one. A compaction is one line that opens to nothing, because the host sends only its state and times.
- **Queued messages and background commands** open from the counts on the run capsule, in one **Activity** sheet: **Take back** a message, or stop one command while the turn and its other work go on. The same Stop is on each command’s row in the transcript. The host’s `ok` only means that it has asked, so `packages/client-runtime/src/stops.ts` keeps each one under way until its turn says otherwise, with no timer. A message that had already left the queue is never shown as taken back. Stop on a thread whose turn is over ends all its commands, and Lever drops its queue with them, so that button asks first when messages wait.
- **A failed turn ends in a card** with the reason in one sentence, what the harness wrote behind **Show technical details**, and the ways on: **Retry**, **Choose model**, or where to sign in on the desktop. An interrupted turn gets one only with a reason or an offer.
  - **Retry is the host's `retry` request**, never the text sent again, so a message can't go out twice. The offer can sit on a turn that isn't the newest, and only a host with `details` makes one. Without it there is no Retry. `packages/client-runtime/src/retries.ts` ends a retry when the offer ends, not when an answer comes. A turn that is absent proves nothing, because a restarted host leaves it out until the thread is read.
  - **Choose model sends nothing.** It opens the composer's sheet, and Retry then uses what the thread has.
  - **The question before a repeat is a native alert**, not text in the card, where a second tap on Retry would land on **Retry anyway**. The host can ask even without a warning in the offer, while Lever compares files.
  - The queue says that it waits for the person only when the reason shows that Lever holds it. Without `details`, or with such a reason but no offer, the app hedges, because Lever also holds the queue for a message it can't offer again.
- Loading **Earlier turns** (`turns` pagination) preserves the visible turn's reading position; scrolling up while streaming disengages auto-follow, and a round button back to the latest turn parts from the run capsule.

### New thread flow

- Tapping **New thread** opens directly into a **draft thread view** with the same docked composer and Model · Effort sheet, plus a native **Project** picker (no form screen of stacked accordion pickers).
- **Where the thread works** is a second pill beside the project: the project folder, or a new or saved copy. Lever's copies are not git worktrees, so the app never uses that word, nor "local". On a host without `projects` there is no pill.
- **A new copy is made on Send, not when it is chosen**, unlike on the desktop. The desktop shows what was left out before the message goes, which the host doesn't send, and the phone can't remove a copy that nobody used. Until the copy is there nothing was sent, and it can be cancelled.
- **One draft row (`new:place`) holds three things that end at different times:** the choice, the copy being prepared, and the messages in doubt that went into it.
  - The copy's key belongs to one message. It ends when the draft is emptied, the choice is tapped again, the default branch has moved, or after ten minutes, or else the next thread would start from old work. That is decided once, as a Send begins.
  - While something is in doubt the copy stays, because one copy takes only one thread. A doubt ends only by an answer to its own key, by the person's edit or choice, or with the draft. A refusal is such an answer only if Lever gives it after looking the key up: the host refuses some requests by itself, and Lever checks the copy first. "That launch is no longer available here" ends the key too: its thread may have been archived or deleted since. The ordinary doubt stays then, because only the person can tell whether that thread is still wanted. `Outbox.keepsCopy` alone decides whether a Send goes on with the old copy, and the screen asks it too.
  - The host can stop offering an effort or a model for a moment, and then the same tap asks for something else. So the app promises that Lever starts a message only once only when the whole request is the one in doubt, and nothing else is.
- A first message in a copy takes no files, at most 16 KB and no direction marks. The app says so before it asks for a copy.
- Sending transitions seamlessly in place to the live `Thread` view, clearing the `new` draft only after host confirmation.

### Thread management

- Secondary thread actions live in one native header **`...` `UIMenu`** at every width, and in the long-press menu of the thread's row, in the desktop's order and groups. What can't be done now stays in its place, dimmed. A read-only session or a host without `history` has no such items.
- **Delete asks first, goes out once and is never repeated by the app.** Only the thread's absence from the list says that it is gone (`packages/client-runtime/src/deletions.ts`), and every device then leaves the open thread: to the list on Compact, to its neighbor on wider widths. While Lever waits for windows on the desktop, the phone knows only that (`closing`), not which windows, nor whether an archive or a delete waits. There is no Undo, and an Undo of an archive made just before goes away, because it would call the delete off.
- **Fork, Branch from here and Edit in fork** may be sent again by the app, because the same `key` gives the same fork (`packages/client-runtime/src/forks.ts`). The text of **Edit in fork** reaches the fork's draft only once the list has the fork, because the drafts of unlisted threads are deleted. A thread's first message has nothing before it to fork, so editing it starts a new thread in the same project. A cut message is read whole first, and a part of it is never used.
- `fork_of` names a turn, but neither the message in it nor whether it was left out. So the app says **From turn 2**, never "from reply" or "edited from".
- **Mark finished** sends the turn count of the menu that was opened, not the newest, so Lever can refuse it if something came in meanwhile.

### Project actions and notes

- **Actions… and Notes… belong to the project, not to the thread.** They are in the project's own menu in the list, and the first section of the thread's `...` menu, and open in the Inspector. The pane closes once the thread beside it is one of another project or of none, and never turns into that project's (`features/paneRules.ts`), because a tap meant for one project's command could land on another's.
- **An opened row is the question the desktop asks before every run:** the whole command, where it runs, and that it has the person's full access. So a closed row has no Run, and there is no second alert. A command that changed since the row was opened has to be reviewed again. So does any change of the project's revision before a run in the project's own folder, because an action can get another folder and the host sends none. That asks once too often now and then. The app never calls an action safe.
- **Where there are copies, the person chooses the place first.** The desktop preselects the thread's own copy, and mobile can't know it, so it preselects nothing. The same holds until the copies were read on this connection, with the pane open. Copies that read the same have a part of their ID beside the name (`features/copyNames.ts`).
- **A run goes out once and is never repeated by the app** (`packages/client-runtime/src/projectActions.ts`), because the contract has no key for it and Lever would start another. After a lost answer a run that begins there may be this one, but the app only says so, since another device can start the same one. Run is not offered while one is at work in that place.
- **What this device asked for and nobody saw end is a notice above the transcript:** a run, a refusal, or an answer that never came. It shows one thing at a time and is put away one at a time, as on the desktop. Runs of the desktop, the Agent and other devices show only in the pane.
- **A result counts as read only while its own words are on screen,** not when a pane is open. Until then one of this device stays, even if the host has replaced or forgotten it. The opened row shows the last run of every place.
- **A run says what the person read, not what its action is now.** The host keeps an action's ID when it is edited. For a run of another device the app gives no name once the action has changed.
- **A run has a clock only if this device saw it start.** The host's `elapsed_ms` is as old as the last change of its status.
- **Notes are read whole and searched on the phone,** by the desktop's own rule, so search works offline and at once. A list whose pages don't fit together is read again, never shown.

### Delegates and waits

- **Work given to delegates stands below the answer**, in groups, because the host names no place in the text for it. The rows follow the desktop's order of states and its words. A delegate is a live thread, so it opens as one: beside its parent or above it ([layout-and-navigation.md](layout-and-navigation.md)).
- **An attached delegate has no row in the list, as on the desktop.** Its topmost parent stands for it, with the most pressing state of the threads below it and **1 task waiting** or **2 tasks working**. Search and **Archived** list it with **From “…”**, and so does the list once its parent is gone. An independent one is always a row. Lever refuses to delete a thread that still has attached delegates, so Delete is dimmed and says where to find them.
- **A paired machine's word is shown as it came** and is never matched on. It has no time, so the row says **Last reported** and has no clock. There is no fleet screen: the host says no more of other machines than this.
- **Stops go out once** (`packages/client-runtime/src/endings.ts`). A wait of kind `session` can come back with the same ID, so a second request could end new jobs. A refusal or a lost answer leads to a read, and only a read that still shows the target is a failure. **Stop group** asks first when it would end Claude Code jobs of the delegates below it (of a Side below them the phone knows nothing), when Lever could not read their waits, or when the group has grown since its menu was opened. A group on a machine that is out of reach stays at **Stopping…**, because only that machine can confirm.
- **Waits** are on the run capsule once nothing else goes on, and in the Activity sheet. The word is **Stop**, as on the desktop. Only the one that ends every Claude Code job in its thread asks first. **Stop** on a thread ends its jobs too and doesn’t ask, as on the desktop.
- Tasks aren't saved on the phone. After a cold start without a connection the turns have no task rows, while the list still groups delegates.

### Prompts and desktop-only waits

- **Everything the Agent waits for sits in the dock, above the composer**, one at a time with a quiet `1 of 3`. It never scrolls away with the transcript. Only the text between a card's header and its buttons scrolls, and an error goes there too, so that nothing can push a button out. Where a keyboard leaves no room for a header, a line of text and a whole button, the buttons scroll with the text if the person is writing in the card, and the card is a chip if they are writing in the composer ([layout-and-navigation.md](layout-and-navigation.md)). A newcomer never takes the place of a request that can be answered, so nothing changes under a finger.
- **Permission and Question prompts** show the request, monospace detail when present, and tappable rows (single- or multi-select). `Other…` opens a field for an answer of one's own, which every harness takes. Collapsing one leaves a glass chip and keeps every choice. A request that arrives meanwhile is counted there and announced, but does not open.
- **Buttons follow what an answer does, not where it stands.** `v1` sends only an id and a label, and the id `once` also comes with grants for a turn or a session and with what can't be undone. So `features/promptAnswers.ts` lists the few labels that plainly allow one thing, once. Only those are prominent, and only without a warning. Everything else stays neutral.
- **A message does not answer a request.** The host passes it to the running turn or queues it, and the request keeps waiting, so the composer says so. Desktop Lever can also skip a question, which `v1` does not offer.
- **Private requests (`answer_secret`)** render masked memory-only fields with clear guidance ("Never enter your CrowbarOS login or administrator password"). [security-and-protocol.md](security-and-protocol.md) has the rules for keeping and clearing them.
- **Desktop-only waits (`root_ask`, `window_share`)** render as a calm passive status card (**Waiting on desktop**) with **no approval button**.

## What is still missing

These gaps are what Wave 2 waits on, not a ceiling on the app. The test for what the host can do is its own contract, the README beside its fixtures at the [pinned commit](../../packages/contracts/fixtures/README.md). `packages/contracts/src/lever.ts` holds only what the app reads so far. If the host's contract has no request or field for something, do not fabricate fake controls, disabled placeholders, or local workarounds in mobile until `crowbaros` adds it.

### What the host lacks (tracked for `crowbaros`)

The gaps people reach for most:

1. **Queued-message editing:** Changing the text of a message that waits. It can only be taken back, which discards it with its attachments, as on the desktop.
2. **Per-subagent stop:** A harness’s own subagent has no stop, on the desktop either. Only its background commands can be stopped one at a time. Never label a control as if it stopped the subagent.
3. **Pinned threads:** The host can pin projects, but not threads.
4. **What the Agent's images are:** `images` is a list of ids. With the `attachments` feature the host names the ones that came with a message, but still not which of the others were generated or viewed, or their names and sizes. So mobile sizes them by count alone (one large preview, or a strip) and reserves fixed space.
5. **Steer or queue:** `send` has no field for it, so Lever decides whether it steers the running turn or waits behind it. The Send button's long-press menu therefore has no **Queue**. Lever decides for a message that already waits too, so there is no **Steer now**: taking it back and sending it again could put it behind the others, and a lost reply in between could lose it.
6. **Turns nobody typed:** The desktop leaves out the message of an automatic `/compact` and offers no suggestion after a turn that a wait or the harness started. No field says which turns those are, so mobile shows both.
7. **Naming a delegate or a file with `@`:** The host lists delegates (`delegate_targets`), but `send` has no field for one, and no request lists files. So `@` stays ordinary text in the composer.
8. **Cloning a repository as a project, and project settings:** Neither has a request. **Add project** says to clone on the desktop.
9. **Retrying later or elsewhere:** The host's `retry` always sends now and in the same harness. The desktop's **Continue at** a reset time and **Continue in** another harness have no field, and neither does signing in, so the card says where to do that.
10. **Copies of a project:** The host says neither what a copy left out nor how far it is, can't remove one, and takes no files with the first message in one. A thread's record doesn't say which copy it works in, so nothing can show it once the thread is open.
11. **Project actions:** Live output (it comes with the end of a run), an action's own folder, which copies fit an action, who started a run, its signal, and the name and command of a run whose action was removed. Nor can the app add or edit actions, or trust a copy's setup.
12. **Project notes:** Keeping, editing and forgetting them, when one was first kept, and opening the file one names.

13. **More about delegates and waits:** A group's purpose, and whether its report is pending or on hold. Which work below a finished task still belongs to its group, so **Stop group** can only say that jobs there may end. Why a delegate was chosen, what it may do, and **Resume**, **Send again** and **Make independent**. When a paired machine last reported, a list of those machines, and a way to stop or answer one task there. That a wait has come, and how often. Side threads carry no mark, so they are ordinary rows, and **Stop group** can’t warn of Claude Code jobs in one.

### What the pinned host offers and the app doesn't read yet

These need no work in `crowbaros`. The Wave 2 trackers hold the order.

- **`delegate_targets` and `task_evidence`** of `delegation`: a picker needs a field in `send` for its choice (see above), and evidence only says that an answer may be out of date, without a way to check it again.
- **`projects`:** Copies older than the newest 16, adding a second folder to a project (`open_project` with a `project`), and making a thread's work a project (`make_project`).
