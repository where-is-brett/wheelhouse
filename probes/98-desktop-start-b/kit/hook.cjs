// probes/98-desktop-start-b/kit/hook.cjs
// The scratch project's SessionStart hook. Copied to .probe-kit/hook.cjs in the scratch project, so every worktree has it.
// It appends one line per run to .probe/hook-runs.jsonl in the scratch project's main folder (found from git, so a run in
// a worktree lands in the same file), and says so in the session's context.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

let input = {};
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
} catch {
  // no input: still record the run
}
const cwd = typeof input.cwd === 'string' ? input.cwd : process.cwd();
let main = cwd;
try {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  main = path.dirname(common);
} catch {
  // not in git: record beside the folder itself
}
const dir = path.join(main, '.probe');
fs.mkdirSync(dir, { recursive: true });
const line = { at: new Date().toISOString(), cwd, sessionId: input.session_id ?? null, source: input.source ?? null, entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT ?? null };
fs.appendFileSync(path.join(dir, 'hook-runs.jsonl'), `${JSON.stringify(line)}\n`);
process.stdout.write(`PROBE-HOOK-RAN in ${cwd}\n`);
