// tests/probes/98-desktop-start-b/prepare.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { prepare, refusal, defaultScratch, worktreePath, resultPath, probeMd, files, settings, WORKTREES } from '../../../probes/98-desktop-start-b/prepare.js';

const require = createRequire(import.meta.url);
const REPORT = path.resolve('probes/98-desktop-start-b/kit/report.cjs');
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'probe98-')));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const node = (cwd, script, args, input = '', env = {}) => execFileSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', input, env: { ...process.env, ...env } });

test('the default folder is desktop-start-b under .wheelhouse-trials in the home folder, and the result sits beside it', () => {
  assert.equal(defaultScratch('/h'), path.join('/h', '.wheelhouse-trials', 'desktop-start-b'));
  assert.equal(resultPath('/h/.wheelhouse-trials/desktop-start-b'), path.join('/h/.wheelhouse-trials', 'desktop-start-b-result.md'));
});

test('prepare makes a git project with one commit, the runbook and two linked worktrees on their own branches', () => {
  const root = path.join(tmp(), 'scratch');
  const out = prepare(root, { homedir: '/nowhere' });
  assert.equal(out.root, root);
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '1');
  for (const name of WORKTREES) {
    const wt = worktreePath(root, name);
    assert.equal(out.worktrees[name], 'made');
    assert.equal(git(wt, 'rev-parse', '--abbrev-ref', 'HEAD'), name);
    assert.notEqual(git(wt, 'rev-parse', '--git-dir'), git(wt, 'rev-parse', '--git-common-dir'));
    assert.ok(fs.existsSync(path.join(wt, '.probe-kit', 'report.cjs')), 'each worktree has the helper');
  }
  assert.equal(git(root, 'status', '--porcelain'), '', 'the worktrees and .probe are ignored');
  assert.match(fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8'), /When the director types go.*follow `PROBE\.md`/s);
});

test('PROBE.md names the folder\'s own worktrees and result by literal path, with no placeholder left', () => {
  const root = '/x/scratch';
  const text = probeMd(root);
  assert.doesNotMatch(text, /\{\{/);
  assert.match(text, /worktree remove --force "\/x\/scratch\/\.claude\/worktrees\/probe-a"/);
  assert.match(text, /worktree remove --force "\/x\/scratch\/\.claude\/worktrees\/probe-b"/);
  assert.ok(text.includes('/x/scratch-result.md'));
});

test('PROBE.md runs steps 1 to 3 with the session tools and one closing card, and leaves step 4 out', () => {
  const text = probeMd('/x/scratch');
  for (const tool of ['start_session', 'send_message', 'list_sessions', 'archive_session', 'AskUserQuestion']) assert.ok(text.includes(tool), tool);
  for (const word of ['user_asked', 'offer', 'spawnedFrom', 'Step 1', 'Step 2', 'Step 3']) assert.ok(text.includes(word), word);
  assert.equal((text.match(/One `AskUserQuestion` call/g) ?? []).length, 1);
  assert.match(text, /Step 4, `claude --desktop`\.\*\* Left out/);
  assert.doesNotMatch(text, /^\s*-?\s*`?claude --desktop "/m, 'no step runs claude --desktop');
});

test('running prepare again keeps the worktrees, adds no commit and changes nothing', () => {
  const root = path.join(tmp(), 'scratch');
  prepare(root, { homedir: '/nowhere' });
  const head = git(root, 'rev-parse', 'HEAD');
  const again = prepare(root, { homedir: '/nowhere' });
  assert.deepEqual(again.changed, []);
  assert.deepEqual(again.worktrees, { 'probe-a': 'kept', 'probe-b': 'kept' });
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
});

test('a changed file is committed on the next run and the worktrees follow it', () => {
  const root = path.join(tmp(), 'scratch');
  prepare(root, { homedir: '/nowhere' });
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), 'edited\n');
  git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qam', 'edit');
  const again = prepare(root, { homedir: '/nowhere' });
  assert.deepEqual(again.changed, ['CLAUDE.md']);
  assert.equal(git(worktreePath(root, 'probe-a'), 'rev-parse', 'HEAD'), git(root, 'rev-parse', 'HEAD'));
});

test('refusal: a relative path, the home folder or above, a folder inside another git project, or someone else\'s files', () => {
  const base = tmp();
  assert.match(refusal('rel/x', { homedir: '/nowhere' }), /absolute/);
  assert.match(refusal('/', { homedir: '/nowhere' }), /root/);
  assert.match(refusal(base, { homedir: path.join(base, 'me') }), /home folder or above/);
  assert.match(refusal(path.join(base, 'me'), { homedir: path.join(base, 'me') }), /home folder or above/);
  const other = path.join(base, 'other');
  fs.mkdirSync(other);
  fs.writeFileSync(path.join(other, 'keep.txt'), 'x');
  assert.match(refusal(other, { homedir: '/nowhere' }), /aren't this probe's/);
  assert.throws(() => prepare(other, { homedir: '/nowhere' }), /aren't this probe's/);
  assert.equal(fs.readdirSync(other).join(), 'keep.txt', 'nothing written');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  assert.match(refusal(path.join(repo, 'inner'), { homedir: '/nowhere' }), /inside the git project/);
  assert.equal(refusal(path.join(base, 'new'), { homedir: '/nowhere' }), null);
});

test('a folder where a worktree should be that git doesn\'t know is refused, not replaced', () => {
  const root = path.join(tmp(), 'scratch');
  prepare(root, { homedir: '/nowhere' });
  const wt = worktreePath(root, 'probe-b');
  git(root, 'worktree', 'remove', '--force', wt);
  fs.mkdirSync(wt, { recursive: true });
  fs.writeFileSync(path.join(wt, 'stray.txt'), 'x');
  assert.throws(() => prepare(root, { homedir: '/nowhere' }), /isn't one of the project's worktrees/);
  assert.ok(fs.existsSync(path.join(wt, 'stray.txt')));
});

test('a link inside the folder that leads out is refused', () => {
  const base = tmp();
  const root = path.join(base, 'scratch');
  prepare(root, { homedir: '/nowhere' });
  fs.rmSync(path.join(root, '.probe-kit', 'hook.cjs'));
  const outside = path.join(base, 'outside.cjs');
  fs.writeFileSync(outside, 'x');
  fs.symlinkSync(outside, path.join(root, '.probe-kit', 'hook.cjs'));
  assert.throws(() => prepare(root, { homedir: '/nowhere' }), /is a link/);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'x');
});

test('the project hook runs from the folder the session opened in and records the run in the main folder', () => {
  const root = path.join(tmp(), 'scratch');
  prepare(root, { homedir: '/nowhere' });
  const command = settings().hooks.SessionStart[0].hooks[0].command;
  assert.equal(command, 'node "$CLAUDE_PROJECT_DIR/.probe-kit/hook.cjs"');
  const wt = worktreePath(root, 'probe-a');
  const said = execFileSync('/bin/sh', ['-c', command], { cwd: wt, encoding: 'utf8', input: JSON.stringify({ cwd: wt, session_id: 's1', source: 'startup' }), env: { ...process.env, CLAUDE_PROJECT_DIR: wt } });
  assert.match(said, /^PROBE-HOOK-RAN in /);
  const runs = fs.readFileSync(path.join(root, '.probe', 'hook-runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].cwd, wt);
  assert.equal(runs[0].sessionId, 's1');
});

test('a session in a worktree reports its folder, branch, entrypoint and hook runs to the main folder, and wait and summary read it', () => {
  const root = path.join(tmp(), 'scratch');
  prepare(root, { homedir: '/nowhere' });
  const wt = worktreePath(root, 'probe-b');
  node(wt, '.probe-kit/hook.cjs', [], JSON.stringify({ cwd: wt }));
  const printed = JSON.parse(node(wt, '.probe-kit/report.cjs', ['report', 'go-b', '--skills', 'no', '--hook-context', 'yes'], '', { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }));
  assert.equal(printed.cwd, wt);
  assert.equal(printed.branch, 'probe-b');
  assert.equal(printed.inWorktree, true);
  assert.equal(printed.entrypoint, 'claude-desktop');
  assert.equal(printed.wheelhouseSkillsListed, 'no');
  assert.equal(printed.hookContextSeen, 'yes');
  assert.equal(printed.hookRunsInThisFolder, 1);
  assert.ok(fs.existsSync(path.join(root, '.probe', 'reports', 'go-b.json')));
  const waited = JSON.parse(node(root, '.probe-kit/report.cjs', ['wait', 'go-b', 'go-a', '--timeout', '1']));
  assert.deepEqual(waited, { present: ['go-b'], missing: ['go-a'] });
  const all = JSON.parse(node(root, '.probe-kit/report.cjs', ['summary']));
  assert.deepEqual(Object.keys(all.reports), ['go-b']);
  assert.equal(all.hookRuns.length, 1);
});

test('the helper refuses a report name that could leave the reports folder', () => {
  const root = path.join(tmp(), 'scratch');
  prepare(root, { homedir: '/nowhere' });
  assert.throws(() => node(root, '.probe-kit/report.cjs', ['report', '../x'], ''), /usage: report/);
  assert.ok(!fs.existsSync(path.join(root, '.probe', 'x.json')));
});

test('publish copies the result beside the scratch folder', () => {
  const root = path.join(tmp(), 'scratch');
  prepare(root, { homedir: '/nowhere' });
  fs.mkdirSync(path.join(root, '.probe'), { recursive: true });
  fs.writeFileSync(path.join(root, '.probe', 'result.md'), '# result\n');
  node(root, '.probe-kit/report.cjs', ['publish']);
  assert.equal(fs.readFileSync(resultPath(root), 'utf8'), '# result\n');
});

test('scan finds the session record that names the title, with its spawnedFrom and startChain', () => {
  const desk = tmp();
  fs.mkdirSync(path.join(desk, 'sessions'));
  fs.writeFileSync(path.join(desk, 'sessions', 'a.json'), JSON.stringify({ id: 'local_b', title: 'Probe · go a', spawnedFrom: { sessionId: 'local_a' }, startChain: { depth: 1 }, other: 1 }));
  fs.writeFileSync(path.join(desk, 'sessions', 'b.json'), JSON.stringify({ id: 'local_c', title: 'Something else' }));
  const { scan } = require(REPORT);
  const found = scan('Probe · go a', desk);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].record, { id: 'local_b', spawnedFrom: { sessionId: 'local_a' }, startChain: { depth: 1 } });
});

test('every file the scratch project holds starts with its path comment, JSON aside', () => {
  for (const [rel, content] of Object.entries(files('/x/scratch'))) {
    if (rel.endsWith('.json')) continue;
    assert.match(content.split('\n')[0], /^(<!--|\/\/|#) \S+/, rel);
  }
});
