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

## 4b · Physical iPhone

Use a test project and disposable third-party credentials. Check each
item on the installed phone and a real CrowbarOS desktop.

- [ ] Install Crowbar Dev and Crowbar with paid signing and repeat with
      Personal Team. Check the name, icon and correct URL scheme.
- [ ] Try a fresh grant for each QR, link and manual pairing path over
      Tailscale HTTPS. Check both schemes, a read-only session and an
      expired code. Restart the app and switch between two paired machines.
      Change a test host’s port, confirm the new origin requires forgetting
      the old entry, then pair again and verify the device name.
- [ ] Check project groups, archived threads, unread and Needs you.
      Open a thread on each device and confirm Seen on the other.
- [ ] Choose a project, harness, Model, effort and mode. Start a thread,
      watch text stream, dictate a reply, steer and stop. Change each
      thread option, rename, archive and restore.
- [ ] Expand folded work and subagents, page through long output, check
      changed-file names and counts. Open a turn’s images full screen, swipe
      between them, zoom, and save one to Photos from the share sheet.
- [ ] Answer a question and a permission request. Submit a unique disposable
      private value through a masked field. Switch to a password manager
      between fields and confirm the first field stays masked and populated.
      Check the phone database and
      its journal, transcript and logs locally for that value. Report only
      whether it was absent. Confirm root asks and window shares show
      **Waiting on desktop** with no approval button.
- [ ] Lock the desktop. List threads, send a reply and watch it stream.
- [ ] Try airplane mode, sleeping the machine, Wi-Fi to cellular handoff
      and one minute in the background. Reopen offline, read cached turns,
      edit a draft, reconnect and confirm recovery without a second send.
- [ ] Revoke the phone. Confirm streaming stops, reconnect requires
      pairing and the other device continues to work.

Leave the tracking issue open until the physical walkthrough passes.
