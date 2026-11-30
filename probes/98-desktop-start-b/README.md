<!-- probes/98-desktop-start-b/README.md -->
# Check 98: builders start on a typed "go" (option B)

Section 5 of the note "How builders start on the Desktop route" (26 November 2026, branch `design/desktop-builder-start`), steps 1 to 3, run on the Mac. It follows check 97's pattern (`probes/97-desktop-builders/`): a script prepares a scratch git project, a Desktop chat in it does the calls, and the findings go to a result file outside the repository.

## Prepare (an agent, not the director)

`node probes/98-desktop-start-b/prepare.js` makes `~/.wheelhouse-trials/desktop-start-b`: a git project with one commit, two linked worktrees (`.claude/worktrees/probe-a` and `probe-b`), a SessionStart hook that records each run, the helper in `.probe-kit/`, a `CLAUDE.md` that says "when the director types go, follow `PROBE.md`", and `PROBE.md` (this folder's `PROBE.md` with the scratch folder's literal paths filled in). Running it again brings the files up to date and keeps the worktrees. It refuses a folder that holds someone else's files, one inside another git project, and the home folder or above, and writes nothing outside the folder.

## The director's part

1. In Claude Desktop, start a new Code session in the folder `~/.wheelhouse-trials/desktop-start-b`.
2. Type **go**.
3. Answer the one card at the end.

## What the chat does

`PROBE.md` is the runbook: three `user_asked` starts (two alone, one pair in one message) and two offers in the typed turn, a `user_asked` start and the closing card in a turn the director didn't type, then the result (`~/.wheelhouse-trials/desktop-start-b-result.md`), `archive_session` for its own probe sessions, and the two worktrees removed by literal path.

Step 4 (`claude --desktop`) is left out: `claude --help` says it opens a session in the app, so it can't be kept from bringing the app forward or opening a window. Step 5 (quit and reopen) is not offered.
