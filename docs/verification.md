# Verifying remote access

Record the host and client revisions, build variant and outcome for each
stage. Keep grants, screenshots of QR codes, private answers, device names,
addresses and signing details out of public reports.

## 4a · Client runtime

Run the [workspace checks and Linux service test](../README.md#run-the-checks).
Check that a fresh client can read the SQLite snapshot and draft before it
connects. The live service must accept a P-256 proof, renew the session
in place, stream text, deliver Seen and unread changes in both directions,
replay missing events, answer the foreground probe and close the socket
on revocation. A new signed request must then return 401. Pair read-only
with a fresh grant and confirm a mutation cannot reach Lever.

The service test simulates sleep, Serve and the local Lever peer. Record
those limits alongside its result. Continue with the physical test only
after this stage passes.

## 4b · Physical iPhone and iPad

Use a test project, disposable third-party credentials and a real CrowbarOS
desktop. Work through the list on the iPhone, then on the iPad. Items marked
**iPad** need the iPad, and items marked **keyboard** need a hardware keyboard
on either one. Note the item, pass or fail, and what you saw, in words. Record
an item that you could not try as not tried.

### Pairing and threads

- [ ] Install Crowbar Dev and Crowbar with paid signing and repeat with
      Personal Team. Check the name, icon and correct URL scheme.
- [ ] Try a fresh grant for each QR, link and manual pairing path over
      Tailscale HTTPS. Check both schemes, a read-only session and an
      expired code. Restart the app and switch between two paired machines.
      Change a test host’s port, confirm the new origin requires forgetting
      the old entry, then pair again and verify the device name.
- [ ] Check project groups, archived threads, unread and Needs you.
      Open a thread on each device and confirm Seen on the other.
      Rename, archive and restore a thread.
- [ ] Expand folded work and subagents, page through long output, check
      changed-file names and counts. Open a turn’s images full screen, swipe
      between them, zoom, and save one to Photos from the share sheet.

- [ ] Open the changed files of a turn with thousands of changed lines, on
      an iPhone with ProMotion. Fling through them in Light and in Dark
      with the Animation Hitches template in Instruments, and record the
      hitch time ratio. Go to a file from the list, fold one, and rotate:
      your line stays. With VoiceOver, move by heading from file to file
      and read a changed line.

### Projects, copies and delegates

Use a test project, because its actions run with full access.

- [ ] Add a folder as a project, pin it and focus on it. Archive it while a
      thread in it works, then Undo. Check each step on the desktop.
- [ ] Start a thread in a new copy. Turn on Airplane Mode while it is
      copied, and once more as the message goes out. Send again each time:
      there is one thread.
- [ ] Run an action that adds a line to a file, and turn on Airplane Mode as
      you tap **Run action**. The file has one line at most. Once more, and
      this time turn it on after the desktop shows the run: exactly one line
      came with it. Stop another action.
- [ ] Open a delegate on an iPhone, where Back leads to its parent, and on
      an iPad, where it stands beside it. Steer it and rotate with it open.
      Stop its group while an independent one goes on.
- [ ] Let a timed wait come while the phone is locked. Stop another wait,
      and answer the question about Claude Code jobs both ways.

### Composer

- [ ] Tap the composer. It rises with the keyboard and the last lines stay
      in view above it. Drag the transcript down slowly over the keyboard:
      the composer stays on the keyboard’s edge the whole way, also when you
      change direction or let go halfway.
- [ ] Dictate a reply, undo, and paste several lines. The composer grows to
      a few lines, then scrolls. Leave the thread and come back: the draft
      is still there.
- [ ] Start a thread from **New thread** with a project, harness and model.
      The first message goes out once and the thread opens in place.
- [ ] **keyboard** Command-Return sends and Return starts a new line. Turn
      on **Return sends** in Settings: Return sends and Shift-Return starts
      a new line. While an input method is composing, Return only accepts
      its text.

- [ ] Type `/` in a thread, and `$` in a sentence. The list names what the
      desktop offers there, and a tap puts one into the text. Shake to undo:
      the typed word is back. Try it with dictation and with a Japanese or
      Pinyin keyboard, where the list waits until the text is accepted.
- [ ] With a Japanese, a Chinese and a Korean keyboard, send while a word is
      still being composed. What you saw goes out, the composer is empty and
      stays so, and the next word composes as usual.
- [ ] Send, then shake to undo, and **keyboard** press Command-Z. Nothing that
      was sent comes back into the composer. Use Crowbar for this, because
      Crowbar Dev opens its own menu when shaken.
- [ ] **keyboard** Type `/` and part of a name. Up and Down move through the
      list, Return and Tab insert, Escape closes it and keeps the draft, and
      Command-Z takes the insertion back. In a sentence Return keeps its
      usual meaning until you use the arrows.
- [ ] Attach two photos, a new camera photo and a PDF, and send. The photo
      library asks for no permission, the camera asks once, and desktop Lever
      shows the images first and then the PDF. Refuse the camera and try
      again: the app says where to allow it.
- [ ] Copy a screenshot and paste it from the menu, and **keyboard** with
      Command-V. Copy a passage with a picture from a web page: only the text
      arrives.
- [ ] **iPad** Drag two pictures from Photos into the composer.
- [ ] Send a file of about 20 MB over cellular and turn on airplane mode
      halfway. The app says that nothing was sent. Reconnect and send again:
      it goes on, and the message arrives once. Do the same by locking the
      phone during the upload.
- [ ] Attach a photo, quit the app and open it: the photo is still there.
      Forget the machine and pair it again: no draft is left.
- [ ] Select words in an answer, a code block and your own message, and
      choose **Quote**. Comment on one and send.

### Model and access

- [ ] Open the sheet from the composer. Change effort, model and mode, and
      confirm each on the desktop. Full access shows on the composer.
- [ ] Open the sheet during a turn. It says that Lever can change this once
      the turn ends. You can look at other harnesses, but choose nothing.
- [ ] Move a thread with Full access to Codex, and one from Codex back.
      Where the app asks for access, no message goes out until you choose.

### Turns

- [ ] The arrow sends, a turn starts and its text streams. During the turn
      the empty composer says **Steer…**. Type: the arrow sends the message
      to the running turn. Clear the text: the square ends the turn.
- [ ] Start a turn from the phone and watch the capsule above the composer.
      Its time counts up from the start of the turn, which it shows only for
      a turn that the app saw start. Its Stop works too. Queue two messages
      on the desktop and check the count. The capsule goes when the last
      queued turn ends.
- [ ] Ask for something that leaves two commands running in the background,
      and queue two messages. Open the counts on the capsule. Stop one
      command: it says **Stopping…** until it ends, and the other one and the
      turn go on. Take back one message while the desktop watches: the other
      still goes out. When the turn ends, the capsule stays for the command
      that still runs, and its Stop ends it.
- [ ] Scroll up while text streams. The page stays where you read, and the
      button for the latest turn appears. Tap it: the page follows again.
      Load earlier turns during a turn without losing your place.

### Requests

- [ ] Answer a permission request and a question with several parts above
      the composer, with the keyboard up and down. Every button stays in
      reach. Answer one with `Other…`.
- [ ] Collapse a half-answered question, read back, and open it again. Your
      choices are still there.
- [ ] Let several requests wait at once. Step through them, answer them out
      of order, and confirm that each answer reaches its own request.
- [ ] Submit a unique disposable private value through a masked field.
      Switch to a password manager between fields and confirm the first
      field stays masked and populated. Check the phone database and
      its journal, transcript and logs locally for that value. Report only
      whether it was absent.
- [ ] Type a private value, then turn on airplane mode. The field stays
      masked and filled, and nothing can be sent until the app is live
      again. Cut the connection as you send, for example by sleeping the
      machine: the app says that it could not confirm it and keeps the
      entry. Reconnect. If the request is still there, send it again.
      Decline another private request.
- [ ] Cause a root ask and a window share. Both show **Waiting on desktop**
      with no approval button, and go once answered on the desktop.

### Accessibility and layout

- [ ] With VoiceOver, open a thread, write and send a message, change the
      model, answer a request, and stop a turn. Every control has a name
      (the composer’s button is **Send**, **Steer** or **Stop**), typing `/`
      says how many commands match, the two-finger scrub closes the list and
      not the thread, from the text as well as from a row, a request
      that comes alone is announced once, and focus is never lost.
- [ ] Use the largest accessibility text size with the keyboard up. Send
      and the buttons of a request stay whole and in reach. A request may
      become a chip while you write a message, and the composer may step
      aside while you answer. Both come back.
- [ ] Turn on Reduce Motion: the composer and the capsule change without
      morphing or shimmering. Turn on Reduce Transparency: the composer, the
      capsule and a collapsed request get a solid background. An open request
      always has one.
- [ ] Repeat a turn and a request in Light and in Dark.
- [ ] Rotate with a draft and the keyboard up. The draft, the caret and your
      place in the transcript stay.
- [ ] **iPad** Repeat the composer, sheet and request items in portrait,
      landscape and split view at each width. Resize while a turn streams:
      the open thread, the draft and your place stay. In portrait or split
      view, hide the sidebar and bring it back.
- [ ] If you have an iPhone Duo, fold and unfold it with a draft, with a
      request and with the sheet open. Nothing is lost.

### Connection

- [ ] Lock the desktop. List threads, send a reply and watch it stream.
- [ ] Try airplane mode, sleeping the machine, Wi-Fi to cellular handoff
      and one minute in the background. Reopen offline, read cached turns,
      edit a draft, reconnect and confirm recovery without a second send.
- [ ] Revoke the device during a turn. Confirm streaming stops, reconnect
      requires pairing and the other device continues to work.

Leave the tracking issue open until the walkthrough passes on both.
