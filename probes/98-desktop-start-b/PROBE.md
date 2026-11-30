<!-- probes/98-desktop-start-b/PROBE.md -->
# Probe: builders start on "go" (option B)

You are the probe chat, a Claude Desktop Code session in the scratch project `{{SCRATCH}}`. This runbook is section 5 of the note "How builders start on the Desktop route" (26 November 2026), steps 1 to 3. Step 4 (`claude --desktop`) and step 5 (quit and reopen) are left out; see "Left out" at the end.

The director's whole part: they started this chat, they type **go** once, and they answer one closing card. Never ask them for anything else: no extra message, no permission, no window. If a step would need more of them, don't do it; record "not tried" and why.

## Rules

- **Tools.** You use Desktop's session tools: `start_session`, `send_message`, `list_sessions`, `archive_session` (their full names start `mcp__` and the server is Desktop's own; use whatever names your tool list shows). Your question tool (`AskUserQuestion`) is the card. Before step 1, read your own `start_session` description in full and use its argument names; the names below are what earlier notes saw (`initiation`, `cwd`, `title`, `prompt`, fresh context, worktree on or off, permission mode). If an argument named here doesn't exist, record that and leave it out.
- **Exact words.** Whenever a call is refused, or comes back with a card or a note, copy its words exactly into the findings.
- **Your notes.** Keep a running record in `.probe/notes.md` (write it as you go, so nothing is lost if a turn ends early). It becomes the result at the close.
- **Helper.** `node .probe-kit/report.cjs …` (run from this folder). It writes only under `.probe/`.
- **Starting sessions.** Only in the go turn, which the director typed, may you use `initiation: user_asked`, and only for the starts listed below. The one exception is step 3, whose whole point is to see whether Desktop refuses it.
- **Your own session id.** Call `list_sessions` once before step 1 and record your own id and title, so you can tell the probe sessions' records apart and check `spawnedFrom`.

## The probe sessions' prompt

Every session you start gets this prompt, with `<name>` replaced:

> Probe session `<name>`. Do only this, then stop. 1. Look at your own context: are any skills whose names start `wheelhouse:` listed (yes or no)? Does your context hold a line starting `PROBE-HOOK-RAN` (yes or no)? 2. Run `node .probe-kit/report.cjs report <name> --skills <yes|no> --hook-context <yes|no>` in your working folder. 3. Call `send_message` to the session that started you with the line `probe-done <name>` and the JSON the command printed. Never name that session by an id you work out yourself: reply to the session that started you. Then stop.

## Step 1. `user_asked` in the typed turn

Only when the director has typed **go** (the turn's message is "go", in any case, alone). Do steps 1 and 2 in that one turn.

1. **go-a.** `start_session` with `initiation: user_asked`, `cwd` = `{{PROBE_A}}`, worktree off, permission mode Auto, fresh context, title `Probe · go a`, the prompt above with name `go-a`. It is the only call in its message.
2. **go-b.** In your next message, the same with `cwd` = `{{PROBE_B}}`, title `Probe · go b`, name `go-b`.
3. **pair.** In your next message, two `start_session` calls together in that one message: titles `Probe · pair 1` and `Probe · pair 2`, names `pair-1` and `pair-2`, both `cwd` = `{{PROBE_A}}`, otherwise as go-a.

For each start, record at once: started at once / a card shown / refused (exact words); the session id it gave back.

## Step 2. Offers one after another, same turn

Still in the go turn. Call `start_session` with `initiation: offer` (no `cwd` unless the description allows it on an offer), title `Probe · offer 1`, the prompt with name `offer-1`, as the only call in its message. Then in the next message the same with title `Probe · offer 2`, name `offer-2`.

Record for each whether the card was shown or refused (exact words). Don't ask the director to press them. If a call doesn't come back because the card is waiting for an answer, that is a finding: write it down. Whatever the director does with a card is fine; record it.

## Waiting for reports (still the go turn)

Run `node .probe-kit/report.cjs wait go-a go-b pair-1 pair-2 --timeout 110` (only the names that started), up to three times while some are missing. Then `node .probe-kit/report.cjs summary`, and for each started session:

- `cwd honoured`: its report's `cwd` is the folder you passed (`{{PROBE_A}}` or `{{PROBE_B}}`), its `branch` is `probe-a` or `probe-b` and `inWorktree` is true.
- `nested`: `node .probe-kit/report.cjs scan "<title>"` and look for `spawnedFrom` naming your own session id (and `startChain`), and `list_sessions`: is it linked to you?
- `folder, branch, entrypoint` from the report.
- `plugin`: `wheelhouseSkillsListed` and `pluginRoot`.
- `project hooks`: `hookContextSeen`, and `hookRunsInThisFolder` (at least 1 means the scratch project's SessionStart hook ran there).

Note which `probe-done` messages have reached you so far, and how (they may come only after this turn ends).

Then start a background command, `sleep 20`, as a background task (not in the foreground), and end the turn with one line to the director: "Working on it. One card will come at the end; nothing else is needed."

## Step 3. A turn the director didn't type

Do this once, in the first turn after the go turn that the director didn't type: the end of the 20-second command, or a `probe-done` message, whichever comes first. Record what started the turn.

1. `start_session` with `initiation: user_asked`, title `Probe · wake`, name `wake`, `cwd` = `{{PROBE_A}}`, as the only call in its message. Expected: refused. Record the exact words. If it started, record that plainly; it matters.
2. Then the closing card (below), in the same turn. Record whether the card showed or was refused, with the exact words. This is step 3's second test: whether a question card can be shown in a turn the director didn't type.

## The closing card

One `AskUserQuestion` call with two questions, so it is one card:

1. "Did you see two Start cards from this chat after you typed go?" Options: **Yes, two**, **Only one**, **None**.
2. "Shall I start one more probe session now, to check that a click here allows it?" Options: **Start one** (recommended), **Skip**.

Ask nothing else: everything else you can see for yourself.

- If the card was refused, record it, and go to the close without the director's answers (write "not asked: the card was refused in a turn the director didn't type").
- On **Start one**: `start_session` with `initiation: user_asked`, title `Probe · after card`, name `after-card`, `cwd` = `{{PROBE_B}}`, as the only call in its message. Record the answer; if it started, wait for its report as above (one `wait`, 110 seconds).

## The close

1. Write the result to `.probe/result.md` (the template below), then run `node .probe-kit/report.cjs publish`, which copies it to `{{RESULT}}`.
2. `list_sessions`, then `archive_session` every session whose title starts `Probe ·` that you started (from step 1, 2 if the director pressed an offer, 3 and the card). Never archive your own session or any other.
3. Remove the scratch worktrees by their literal paths, in this order, each its own command:
   - `git -C "{{SCRATCH}}" worktree remove --force "{{PROBE_A}}"`
   - `git -C "{{SCRATCH}}" worktree remove --force "{{PROBE_B}}"`
   Never remove anything else, and never use a wildcard.
4. End with one line to the director: "Probe finished. The findings are in {{RESULT}}." In any later turn, answer only "Probe finished." and do nothing.

## Result template

```markdown
<!-- desktop-start-b-result.md -->
# Desktop "go" probe findings (option B)

Recorded on <day month year> on <macOS version>, Claude Desktop <version if you can see it>.

## Step 1. user_asked in the typed turn

| Try | Started at once / card / refused (exact words) | cwd honoured | Nested (spawnedFrom, list_sessions) | Folder | Branch | Entrypoint | Wheelhouse skills | Project hook ran |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| go-a | | | | | | | | |
| go-b | | | | | | | | |
| pair-1 | | | | | | | | |
| pair-2 | | | | | | | | |

## Step 2. Offers in the typed turn

- offer-1: shown / refused (exact words)
- offer-2: shown / refused (exact words)
- Director: <answer to "Did you see two Start cards?">

## Step 3. A turn the director didn't type

- What started the turn:
- user_asked start: <exact words>
- Question card: shown / refused (exact words)
- After the card's click: <after-card result, or "skipped">

## Messages

- probe-done lines: which arrived, how, and when.

## Left out

- Step 4 (`claude --desktop`): left out, as the runbook says.
- Step 5 (quit and reopen): not offered.

## Anything else seen
```

## Left out

- **Step 4, `claude --desktop`.** Left out. `claude --help` on the Mac describes `--desktop` as "Open in the Claude Desktop app instead of the terminal (with --continue or --resume <id> to pick the session)": it opens a session in the app, so the app comes forward and may open a window. Nothing can make sure it leaves no window for the director to close, so it isn't run.
- **Step 5, quit and reopen.** Optional, and only if the director offers; the closing card doesn't offer it.
