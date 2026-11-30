// tests/scripts/foreman/act.test.js
// The foreman's deterministic commands (ruling R63): each writes its state
// events through the helper, records each event's id as handled before writing
// it (R64), may be run again with nothing more done (R27), and refuses in one
// plain line. The helper and the waker are stand-ins; git is real, in a
// throwaway main checkout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  main, FOREMAN_QUESTIONS, extraPlanId, unattendedCardData, unattendedCardFault, windowsBuildsOf,
} from '../../../scripts/foreman/act.js';
import { cardProblems } from '../../../scripts/hooks/card-check.js';
import { briefingLine } from '../../../scripts/lineage/release.js';
import { CARD } from '../../../scripts/lib/front-desk.js';
import { briefHash, featurePaths, parseBrief } from '../../../scripts/feature/files.js';
import { spawnSync } from 'node:child_process';
import { watcherDir } from '../../../scripts/watcher/waker.js';
import {
  BUILD_QUESTION_OPTIONS, GUARDED_SETTING_WORDS, UNATTENDED_CARD, settingKey,
} from '../../../scripts/protection/windows-builds.js';
import { earned } from '../../../scripts/hooks/prompt-record.js';
import { confirmLine, replyCode, replyCodeLine, unattendedBuildsLine } from '../../../scripts/state/card-lines.js';
import { branchOf } from '../../../scripts/hooks/session-start.js';
import { words } from '../../../scripts/hooks/shell-words.js';
import { computerId, stateDir, wheelhouseHome } from '../../../scripts/lib/paths.js';
import { selfTestFile } from '../../../scripts/windows/low.js';
import { setStop } from '../../../scripts/lib/stop.js';
import { writeReadyRecord } from '../../../scripts/survey/ready-record.js';
import { eventPath, makeEvent, listEvents } from '../../../scripts/state/events.js';
import { needsApprovalOfWork } from '../../../scripts/foreman/queue.js';
import { buildViews } from '../../../scripts/state/views.js';
import { readEnrolled } from '../../../scripts/state/signing.js';
import { approvedText, keepApprovedText } from '../../../scripts/state/approved-text.js';
import { HAND_DONE, HAND_GOAL } from '../../../scripts/lib/by-hand-done.js';
import { enrol, makeSigningKey } from '../../../scripts/state/signing.js';
import { sessionFile } from '../../../scripts/watcher/waker.js';
import { run as runProgram } from '../../../scripts/lib/run.js';
import { g, makeBareRemote } from '../../helpers/git-fixture.js';
import { readProject, writeProject } from '../../../scripts/lib/projects.js';
import { NULL_FILE } from '../../../scripts/lib/safe-git.js';
import { holdFile } from '../../../scripts/crew/hold.js';
import { withHome, tempFolder } from '../../helpers/homes.js';
import {
  P, T0, HASH, briefFields, config, emptyViews, fakeClient, featureView, planText, project, recordInState, reportText, workView, worktree,
} from '../../helpers/foreman.js';
import { buildStatus } from '../../../scripts/feature/status.js';
import { amendBrief, renderBrief } from '../../../scripts/feature/brief.js';
import { readStatus, writeStatus } from '../../../scripts/feature/files.js';
import { step } from '../../../scripts/watcher/core.js';
import { observe } from '../../../scripts/watcher/sources.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const now = () => new Date(T0);

// A stand-in waker: keeps each start, and the session record a Shape 1 waker would keep.
function fakeWaker() {
  const starts = [];
  return {
    starts,
    wakerFor: () => ({
      async startFeature({ work, worktree: wt }) {
        starts.push({ work, worktree: wt });
        fs.mkdirSync(path.dirname(sessionFile(P, work)), { recursive: true });
        fs.writeFileSync(sessionFile(P, work), JSON.stringify({ sessionId: '0f1e2d3c-4b5a-4978-8796-a5b4c3d2e1f0', worktree: wt }));
        return { pid: 4242, sessionId: '0f1e2d3c-4b5a-4978-8796-a5b4c3d2e1f0' };
      },
    }),
  };
}

// Runs one command; resolves `{ code, out, err }`.
async function act(argv, deps) {
  const said = { out: '', err: '' };
  const code = await main(argv, {
    project: P, now, out: (t) => { said.out += t; }, err: (t) => { said.err += t; }, ...deps,
  });
  return { code, ...said };
}

const refusedInOneLine = (r) => {
  assert.equal(r.code, 1, r.out);
  assert.equal(r.err.trim().split('\n').length, 1, r.err);
};

const everyWriteHandledFirst = (writes) => {
  for (const w of writes) {
    assert.match(w.id, UUID);
    assert.equal(w.handledFirst, true, `${w.kind} ${JSON.stringify(w.data)}`);
  }
};

// --- start ---

const START = ['start', 'add-export', '--goal', 'Export the report as CSV', '--done', 'A CSV file downloads', '--done', 'Its columns match the table',
  '--appetite-sessions', '1', '--appetite-tokens', '200000', '--ruling', 'r-1'];

function startViews() {
  const views = emptyViews();
  views.work['add-export'] = workView('add-export', { shownFirst: true });
  views.rulebook = [
    { id: 'r-1', words: 'Prices show two decimal places', status: 'accepted' },
    { id: 'r-2', words: 'Proposed only', status: 'proposed' },
  ];
  return views;
}

test('start names the default branch from the host\'s when the main checkout names none, as a folder setup connected has none', () => withHome(async () => {
  const checkout = await project({ git: true });
  await g(checkout, 'symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  const waker = fakeWaker();

  // The host's can't be read: the start is refused, and nothing is made.
  const refused = fakeClient({ views: startViews() });
  const r1 = await act(START, { client: refused.client, wakerFor: waker.wakerFor });
  assert.equal(r1.code, 1);
  assert.match(r1.err, /doesn't name its default branch/);
  assert.deepEqual(waker.starts, []);

  // The host's is main: origin/HEAD names it, and the work starts.
  const fake = fakeClient({ views: startViews(), answers: { fetchBase: () => ({ ok: true, branch: 'main' }) } });
  const r2 = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  assert.equal(r2.code, 0, r2.err);
  assert.match(r2.out, /^The main checkout named no default branch; it now names the host's, main\.$/m);
  assert.equal(await g(checkout, 'symbolic-ref', 'refs/remotes/origin/HEAD'), 'refs/remotes/origin/main');
  assert.equal(waker.starts.length, 1);
}));

test('start makes the worktree on feature/<work>, writes the brief, records it, then starts the session', () => withHome(async () => {
  const checkout = await project({ git: true });
  const fake = fakeClient({ views: startViews() });
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  const brief = featurePaths(wt).brief;
  const briefAtWrite = [];
  const write = fake.client.state.write;
  fake.client.state.write = async (body) => {
    briefAtWrite.push(fs.existsSync(brief) ? briefHash(fs.readFileSync(brief, 'utf8')) : null);
    return write(body);
  };
  const waker = fakeWaker();
  const r = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  assert.equal(r.code, 0, r.err);

  assert.equal(branchOf(wt), 'feature/add-export');
  assert.match(fs.readFileSync(path.join(checkout, '.git', 'info', 'exclude'), 'utf8'), /^\.wheelhouse\/$/m);
  const text = fs.readFileSync(brief, 'utf8');
  const { fields } = parseBrief(text);
  assert.deepEqual(fields, {
    v: 1,
    work: 'add-export',
    lane: 'small',
    version: 1,
    goal: 'Export the report as CSV',
    done: ['A CSV file downloads', 'Its columns match the table'],
    appetite: { sessions: 1, tokens: 200000 },
    rulings: [{ id: 'r-1', words: 'Prices show two decimal places' }],
    // No models: the watcher gives each wake the column in force.
    routing: {},
    shownFirst: true,
  });

  // One record: started, with the brief's hash, written after the brief.
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data]), [['feature', {
    work: 'add-export', step: 'started', worktree: wt, branch: 'feature/add-export', brief: briefHash(text),
  }]]);
  assert.deepEqual(briefAtWrite, [briefHash(text)]);
  everyWriteHandledFirst(fake.writes);
  assert.deepEqual(waker.starts, [{ work: 'add-export', worktree: wt }]);
  assert.match(r.out, /^Made the worktree .*add-export on feature\/add-export\.$/m);
  assert.match(r.out, /^Started the add-export session\.$/m);

  // Again: nothing more.
  const again = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  assert.equal(again.code, 0, again.err);
  assert.equal(again.out, 'add-export was started already (it is at started).\n');
  assert.equal(fake.writes.length, 1);
  assert.equal(waker.starts.length, 1);
}));

test('start copies the approved document into the worktree, names it in the brief, and refuses one changed since its approval', () => withHome(async () => {
  const checkout = await project({ git: true });
  const design = '# Export\n\nThe report downloads as CSV, with the columns the table shows.\n';
  fs.mkdirSync(path.join(checkout, '.wheelhouse', 'work'), { recursive: true });
  fs.writeFileSync(path.join(checkout, '.wheelhouse', 'work', 'add-export.md'), design);
  const views = startViews();
  views.work['add-export'] = workView('add-export', { shownFirst: true, doc: { path: '.wheelhouse/work/add-export.md', hash: briefHash(design) } });
  views.work['add-export'].approval.hash = briefHash(design);

  // Changed since it was approved: nothing is made.
  fs.writeFileSync(path.join(checkout, '.wheelhouse', 'work', 'add-export.md'), `${design}A line added after the approval.\n`);
  const waker = fakeWaker();
  const refused = fakeClient({ views });
  const r1 = await act(START, { client: refused.client, wakerFor: waker.wakerFor });
  refusedInOneLine(r1);
  assert.match(r1.err, /approved document is not the one approved/);
  assert.equal(fs.existsSync(path.join(checkout, '.claude', 'worktrees', 'add-export')), false);
  assert.deepEqual(refused.writes, []);

  fs.writeFileSync(path.join(checkout, '.wheelhouse', 'work', 'add-export.md'), design);
  const fake = fakeClient({ views });
  const r2 = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  assert.equal(r2.code, 0, r2.err);
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  assert.equal(fs.readFileSync(path.join(featurePaths(wt).dir, 'approved.md'), 'utf8'), design);
  const text = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  assert.equal(parseBrief(text).fields.approved, briefHash(design));
  assert.match(text, /`\.wheelhouse\/feature\/approved\.md`/);
  assert.match(r2.out, /^Copied the approved document into the worktree\.$/m);
}));

test('start refuses while a change to the approved document waits for the director\'s card, and starts once it is clicked', () => withHome(async () => {
  const checkout = await project({ git: true });
  const design = '# Export\n\nThe report downloads as CSV, with the columns the table shows.\n';
  fs.mkdirSync(path.join(checkout, '.wheelhouse', 'work'), { recursive: true });
  fs.writeFileSync(path.join(checkout, '.wheelhouse', 'work', 'add-export.md'), design);
  const views = startViews();
  views.work['add-export'] = workView('add-export', { shownFirst: true, doc: { path: '.wheelhouse/work/add-export.md', hash: briefHash(design) } });
  views.work['add-export'].approval.hash = briefHash(design);
  try {
    enrol({ ...makeSigningKey(), enrolledAt: '2026-10-18T00:00:00.000Z' });
  } catch (error) {
    if (!/already exists/.test(error.message)) throw error;
  }
  const put = (event) => {
    const at = path.join(stateDir(P), eventPath(event));
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, JSON.stringify(event));
  };
  const changeHash = briefHash('The changed design.\n');
  put(makeEvent({ kind: 'amendment', data: { work: 'add-export', change: 'Changed.', hash: changeHash, doc: '.wheelhouse/work/add-export.change.md' }, now: () => new Date(T0 - 80000) }));
  const waker = fakeWaker();
  const held = fakeClient({ views });
  const r1 = await act(START, { client: held.client, wakerFor: waker.wakerFor });
  refusedInOneLine(r1);
  assert.match(r1.err, /add-export can't start: the director has not yet answered the change card for it/);
  assert.equal(fs.existsSync(path.join(checkout, '.claude', 'worktrees', 'add-export')), false);
  assert.deepEqual(held.writes, []);

  put(makeEvent({ kind: 'action', data: { action: 'amend', work: 'add-export', hash: changeHash, question: 'as shown', label: 'Change it' }, now: () => new Date(T0 - 70000) }));
  const r2 = await act(START, { client: fakeClient({ views }).client, wakerFor: waker.wakerFor });
  assert.equal(r2.code, 0, r2.err);
}));

test('start gives slices and a plan to the brief, and a feature started before its session began starts the session only', () => withHome(async () => {
  const checkout = await project({ git: true });
  const views = startViews();
  views.work['add-export'] = workView('add-export', { lane: 'feature' });
  const fake = fakeClient({ views });
  // One plan can't be named for work in several slices: each slice's is recorded by its session.
  const both = await act([...START, '--plan', 'docs/plans/x.md', '--slices', '3'], { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(both);
  assert.match(both.err, /--plan names one plan, so it can't be given for work in several slices/);
  assert.equal(fake.writes.length, 0);

  const r = await act([...START, '--slices', '3'], { client: fake.client, wakerFor: () => ({ startFeature: async () => { throw new Error('STOP is on: no session is started'); } }) });
  refusedInOneLine(r);
  assert.match(r.err, /STOP is on/);
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  const { fields } = parseBrief(fs.readFileSync(featurePaths(wt).brief, 'utf8'));
  assert.equal(fields.plan, undefined);
  assert.equal(fields.slices, 3);
  assert.equal(fields.shownFirst, false);
  assert.deepEqual(fake.writes[0].data.slice, { n: 1, m: 3 });

  // Once STOP lifts, start again starts the session and records nothing more.
  const waker = fakeWaker();
  const again = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /^add-export was started already, but its session had not begun\.$/m);
  assert.deepEqual(waker.starts, [{ work: 'add-export', worktree: wt }]);
  assert.equal(fake.writes.length, 1);
}));

test('start gives a known plan to the brief of work in one slice', () => withHome(async () => {
  const checkout = await project({ git: true });
  const fake = fakeClient({ views: startViews() });
  const r = await act([...START, '--plan', 'docs/plans/x.md'], { client: fake.client, wakerFor: fakeWaker().wakerFor });
  assert.equal(r.code, 0, r.err);
  const { fields } = parseBrief(fs.readFileSync(featurePaths(path.join(checkout, '.claude', 'worktrees', 'add-export')).brief, 'utf8'));
  assert.equal(fields.plan, 'docs/plans/x.md');
}));

test('start makes its branch and worktree afresh, refusing ones no recorded feature made', () => withHome(async () => {
  const checkout = await project({ git: true });
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  // Git runs in the main checkout with hooks, fsmonitor, and system and global config off.
  const gitCalls = [];
  const run = (file, args, opts) => { gitCalls.push({ file, args, opts }); return runProgram(file, args, opts); };

  // A branch an agent made in the shared repository is not taken over.
  await g(checkout, 'branch', 'feature/add-export');
  const fake = fakeClient({ views: startViews() });
  const branchThere = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run });
  refusedInOneLine(branchThere);
  assert.match(branchThere.err, /The branch feature\/add-export is there already, but no recorded feature made it/);
  await g(checkout, 'branch', '-D', 'feature/add-export');

  // Nor is a folder in the worktree's place.
  fs.mkdirSync(wt, { recursive: true });
  const folderThere = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run });
  refusedInOneLine(folderThere);
  assert.match(folderThere.err, /is there already, but no recorded feature made it/);
  fs.rmSync(wt, { recursive: true });
  assert.equal(fake.writes.length, 0);

  const made = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run });
  assert.equal(made.code, 0, made.err);
  assert.equal(branchOf(wt), 'feature/add-export');
  assert.ok(gitCalls.length > 0);
  for (const call of gitCalls) {
    assert.equal(call.file, 'git');
    assert.equal(call.opts.cwd, checkout);
    assert.equal(call.opts.env.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(call.opts.env.GIT_CONFIG_GLOBAL, NULL_FILE);
  }
  // Every call after the look runs in the fence: hooks off through the environment, https only.
  const worked = gitCalls.filter((c) => c.args[0] !== 'config');
  assert.ok(worked.length >= 3);
  for (const call of worked) {
    assert.equal(call.opts.env.GIT_ALLOW_PROTOCOL, 'https');
    assert.equal(call.opts.env.GIT_TERMINAL_PROMPT, '0');
  }
}));

// A commit off the default branch, kept only by refs/wheelhouse/from/<work>, as carrying a change on fetches it.
// With `ready`, the helper's ready record of it too, as its carry-on route writes one.
async function readyMade(checkout, work, name, { ready = null } = {}) {
  await g(checkout, 'checkout', '-q', '-b', 'their-line');
  fs.writeFileSync(path.join(checkout, name), 'Their change.\n');
  await g(checkout, 'add', name);
  await g(checkout, 'commit', '-q', '-m', `Add ${name}`);
  const sha = await g(checkout, 'rev-parse', 'HEAD');
  await g(checkout, 'checkout', '-q', 'main');
  await g(checkout, 'branch', '-q', '-D', 'their-line');
  const ref = `refs/wheelhouse/from/${work}`;
  await g(checkout, 'update-ref', ref, sha);
  if (ready !== null) writeReadyRecord(P, work, { sha, ref, request: ready.request ?? null, branch: ready.branch ?? null });
  return { sha, ref };
}

function fromViews(from) {
  const views = startViews();
  views.work['add-export'].work.data.from = from;
  return views;
}

test('start makes feature/<work> from the ready-made change the work recorded, checked through the fenced git', () => withHome(async () => {
  const checkout = await project({ git: true });
  const from = { ...(await readyMade(checkout, 'add-export', 'theirs.txt', { ready: { request: 7, branch: 'their-line' } })), request: 7 };
  const gitCalls = [];
  const run = (file, args, opts) => { gitCalls.push({ args, opts }); return runProgram(file, args, opts); };
  const fake = fakeClient({ views: fromViews(from) });
  const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run });
  assert.equal(r.code, 0, r.err);

  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  assert.equal(branchOf(wt), 'feature/add-export');
  assert.equal(await g(wt, 'rev-parse', 'HEAD'), from.sha);
  assert.equal(fs.readFileSync(path.join(wt, 'theirs.txt'), 'utf8'), 'Their change.\n');
  assert.deepEqual(parseBrief(fs.readFileSync(featurePaths(wt).brief, 'utf8')).fields.from, from);
  // The ref was checked in the fence, and the worktree made from the commit itself, not the ref.
  const verify = gitCalls.findIndex((c) => c.args.join(' ') === `rev-parse --verify --quiet ${from.ref}^{commit}`);
  const add = gitCalls.findIndex((c) => c.args[0] === 'worktree');
  assert.ok(verify >= 0 && verify < add, gitCalls.map((c) => c.args.join(' ')).join('\n'));
  assert.equal(gitCalls[verify].opts.env.GIT_ALLOW_PROTOCOL, 'https');
  assert.deepEqual(gitCalls[add].args.slice(-2), [wt, from.sha]);
  // Nothing pushed or fetched anywhere.
  assert.ok(gitCalls.every((c) => !['push', 'fetch'].includes(c.args[0])));
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data.step]), [['feature', 'started']]);
}));

test('start refuses work whose ready-made change moved, or is gone, since it was recorded, and makes nothing', () => withHome(async () => {
  const checkout = await project({ git: true });
  const from = await readyMade(checkout, 'add-export', 'theirs.txt', { ready: {} });
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  const words = /^The change this work starts from isn't there as it was recorded: ask the director$/m;

  // The request's head moved on, and the ref was fetched again.
  const moved = await readyMade(checkout, 'add-export', 'later.txt');
  assert.notEqual(moved.sha, from.sha);
  const fake = fakeClient({ views: fromViews(from) });
  const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(r);
  assert.match(r.err, words);

  // The ref is gone.
  await g(checkout, 'update-ref', '-d', from.ref);
  const gone = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(gone);
  assert.match(gone.err, words);

  // The ref names the commit's tree rather than the commit.
  await g(checkout, 'update-ref', from.ref, await g(checkout, 'rev-parse', `${from.sha}^{tree}`));
  const tree = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(tree);
  assert.match(tree.err, words);

  assert.equal(fs.existsSync(wt), false);
  await assert.rejects(g(checkout, 'rev-parse', '--verify', '--quiet', 'refs/heads/feature/add-export'));
  assert.equal(fake.writes.length, 0);

  // Back as it was recorded, it starts.
  await g(checkout, 'update-ref', from.ref, from.sha);
  const ok = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  assert.equal(ok.code, 0, ok.err);
  assert.equal(await g(wt, 'rev-parse', 'HEAD'), from.sha);
}));

test('start refuses a ready-made change the helper didn\'t make ready, whatever the ref says', () => withHome(async () => {
  const checkout = await project({ git: true });
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  const words = /^The change this work starts from wasn't made ready by Wheelhouse: ask the director$/m;
  // An agent made the ref itself and the work was recorded with it: no ready record.
  const from = await readyMade(checkout, 'add-export', 'theirs.txt');
  const fake = fakeClient({ views: fromViews(from) });
  const none = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(none);
  assert.match(none.err, words);

  // The helper made another commit ready, or for another request.
  for (const record of [
    { sha: 'd'.repeat(40), ref: from.ref, request: null, branch: null },
    { sha: from.sha, ref: from.ref, request: 8, branch: 'their-line' },
  ]) {
    writeReadyRecord(P, 'add-export', record);
    const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
    refusedInOneLine(r);
    assert.match(r.err, words, JSON.stringify(record));
  }
  // And a record for request 7 doesn't let work claiming none start.
  writeReadyRecord(P, 'add-export', { sha: from.sha, ref: from.ref, request: 7, branch: 'their-line' });
  const unclaimed = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(unclaimed);
  assert.match(unclaimed.err, words);
  assert.equal(fs.existsSync(wt), false);
  assert.equal(fake.writes.length, 0);

  const ready = fakeClient({ views: fromViews({ ...from, request: 7 }) });
  assert.equal((await act(START, { client: ready.client, wakerFor: fakeWaker().wakerFor })).code, 0);
}));

test('start refuses ready-made work whose feature/<work> is the request\'s own line, or already on the host', () => withHome(async () => {
  const checkout = await project({ git: true });
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  const words = /^feature\/add-export is already on the host, so the work would push to someone's own line: ask the director$/m;
  const from = { ...(await readyMade(checkout, 'add-export', 'theirs.txt', { ready: { request: 7, branch: 'feature/add-export' } })), request: 7 };
  const fake = fakeClient({ views: fromViews(from) });
  const own = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(own);
  assert.match(own.err, words);

  // The request's line has another name, but a feature/add-export is on the host, as last fetched.
  writeReadyRecord(P, 'add-export', { sha: from.sha, ref: from.ref, request: 7, branch: 'their-line' });
  await g(checkout, 'update-ref', 'refs/remotes/origin/feature/add-export', 'main');
  const there = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(there);
  assert.match(there.err, words);
  assert.equal(fs.existsSync(wt), false);
  assert.equal(fake.writes.length, 0);

  await g(checkout, 'update-ref', '-d', 'refs/remotes/origin/feature/add-export');
  assert.equal((await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor })).code, 0);
}));

test('ready-made work queued again starts only on a branch that still holds the change', () => withHome(async () => {
  const checkout = await project({ git: true });
  const from = await readyMade(checkout, 'add-export', 'theirs.txt', { ready: {} });
  const fake = fakeClient({ views: fromViews(from) });
  const waker = fakeWaker();
  assert.equal((await act(START, { client: fake.client, wakerFor: waker.wakerFor })).code, 0);
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  fs.writeFileSync(featurePaths(wt).report, reportText('add-export', { status: 'partial' }, 'It is bigger than one step.'));
  assert.equal((await act(['close', 'add-export'], { client: fake.client })).code, 0);
  fake.views.work['add-export'].work.at = new Date(T0 + 3600 * 1000).toISOString();

  // The session's branch lost the change (reset to the default branch, say).
  await g(wt, 'reset', '-q', '--hard', 'main');
  const n = fake.writes.length;
  const lost = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  refusedInOneLine(lost);
  assert.match(lost.err, /^feature\/add-export doesn't hold the change this work starts from: ask the director$/m);
  assert.equal(fake.writes.length, n);

  await g(wt, 'reset', '-q', '--hard', from.sha);
  const again = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /queued again/);
}));

// A main checkout whose origin is a stand-in host at the address setup recorded, one commit behind
// the host's main: the commit `ahead` was pushed there from another clone. `fetchBase` stands in
// for the helper's /base/fetch: it fetches the host's main into the project's mirror, as the
// helper does with its key, and says so.
async function behindHost() {
  const checkout = await project({ git: true });
  const remote = await makeBareRemote({ repo: 'o/p' });
  await g(checkout, 'remote', 'add', 'origin', remote.url);
  await g(checkout, 'push', '-q', 'origin', 'main');
  const other = fs.realpathSync.native(fs.mkdtempSync(path.join(path.dirname(remote.root), 'wh-other-')));
  await g(other, 'clone', '-q', remote.url, '.');
  fs.writeFileSync(path.join(other, 'NEW.md'), 'Merged since.\n');
  await g(other, 'add', 'NEW.md');
  await g(other, 'commit', '-q', '-m', 'Merged since');
  await g(other, 'push', '-q', 'origin', 'main');
  const ahead = await g(other, 'rev-parse', 'HEAD');
  writeProject(P, { ...readProject(P), remoteUrl: remote.url });
  const mirror = path.join(stateDir(P), '..', 'mirror.git');
  const fetchBase = async ({ project: p }) => {
    assert.equal(p, P);
    fs.mkdirSync(mirror, { recursive: true });
    await g(mirror, 'init', '-q', '--bare');
    await g(mirror, 'fetch', '-q', remote.url, '+refs/heads/main:refs/wheelhouse/base');
    return { ok: true, branch: 'main', sha: await g(mirror, 'rev-parse', 'refs/wheelhouse/base') };
  };
  return { checkout, remote, ahead, mirror, fetchBase, cleanup: () => { remote.cleanup(); fs.rmSync(other, { recursive: true, force: true }); } };
}

test('start brings the default branch up to date before it makes the worktree: the helper fetches it, and the checkout copies it with no key', () => withHome(async () => {
  const p = await behindHost();
  try {
    const gitCalls = [];
    const run = (file, args, opts) => { gitCalls.push({ args, opts }); return runProgram(file, args, opts); };
    const fake = fakeClient({ views: startViews(), answers: { fetchBase: p.fetchBase } });
    const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run });
    assert.equal(r.code, 0, r.err);
    const wt = path.join(p.checkout, '.claude', 'worktrees', 'add-export');
    assert.equal(await g(wt, 'rev-parse', 'HEAD'), p.ahead, 'the worktree starts from the host\'s main');
    assert.equal(await g(p.checkout, 'rev-parse', 'refs/remotes/origin/main'), p.ahead);
    assert.match(r.out, /^Brought origin\/main up to date\.$/m);
    assert.deepEqual(fake.calls.filter(([what]) => what === 'fetchBase'), [['fetchBase', { project: P }]]);
    // The checkout's one fetch is from the mirror, a local path, never from the host or a remote's
    // name, with no credential helper and only the local transport; it comes before the worktree.
    const fetches = gitCalls.filter((c) => c.args.includes('fetch'));
    assert.equal(fetches.length, 1);
    const { args, opts } = fetches[0];
    assert.ok(args.includes(p.mirror));
    assert.equal(args.includes('origin') || args.includes(p.remote.url), false);
    assert.equal(args.at(-1), '+refs/wheelhouse/base:refs/remotes/origin/main');
    assert.ok(args.includes('--upload-pack=git-upload-pack'), 'git\'s own upload-pack, whatever a remote of the mirror\'s name says');
    assert.equal(opts.env.GIT_ALLOW_PROTOCOL, 'https:file');
    assert.equal(opts.env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(opts.env.GIT_CONFIG_GLOBAL, NULL_FILE);
    const helpers = Object.keys(opts.env).filter((k) => /^GIT_CONFIG_KEY_/.test(k) && /credential\.helper/i.test(opts.env[k]));
    assert.deepEqual(helpers.map((k) => opts.env[k.replace('KEY', 'VALUE')]), [''], 'only the fence\'s clearing of the credential helpers');
    const order = gitCalls.map((c) => c.args.find((a) => ['fetch', 'worktree'].includes(a))).filter(Boolean);
    assert.deepEqual(order, ['fetch', 'worktree']);
  } finally { p.cleanup(); }
}));

test('a helper that can\'t fetch, another default branch, or an origin that is not the recorded address leaves the copy fetched last and says so', () => withHome(async () => {
  const cases = [
    [async () => ({ ok: false, refused: 'the host\'s default branch could not be fetched' }), /^origin\/main wasn't brought up to date: the helper couldn't fetch it from the host \(the host's default branch could not be fetched\), so the worktree starts from the copy fetched last\.$/m],
    [async () => ({ ok: true, branch: 'trunk', sha: 'a'.repeat(40) }), /^origin\/main wasn't brought up to date: the host's default branch is trunk, not main, so the worktree starts from the copy fetched last\.$/m],
  ];
  for (const [fetchBase, said] of cases) {
    const p = await behindHost();
    try {
      const before = await g(p.checkout, 'rev-parse', 'refs/remotes/origin/main');
      const fake = fakeClient({ views: startViews(), answers: { fetchBase } });
      const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
      assert.equal(r.code, 0, r.err);
      assert.equal(await g(path.join(p.checkout, '.claude', 'worktrees', 'add-export'), 'rev-parse', 'HEAD'), before);
      assert.match(r.out, said);
    } finally { p.cleanup(); }
  }

  // An origin an agent pointed elsewhere: the helper isn't asked, and the checkout fetches nothing.
  const q = await behindHost();
  try {
    const gitCalls = [];
    const run = (file, args, opts) => { gitCalls.push(args); return runProgram(file, args, opts); };
    await g(q.checkout, 'remote', 'set-url', 'origin', 'https://example.invalid/x/y.git');
    const fake = fakeClient({ views: startViews(), answers: { fetchBase: q.fetchBase } });
    const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run });
    assert.equal(r.code, 0, r.err);
    assert.equal(gitCalls.some((a) => a.includes('fetch')), false);
    assert.equal(fake.calls.some(([what]) => what === 'fetchBase'), false);
    assert.match(r.out, /^origin\/main wasn't brought up to date: the main checkout's origin isn't the address setup recorded, so the worktree starts from the copy fetched last\.$/m);
  } finally { q.cleanup(); }
}));

test('the foreman refuses, naming it, a worktree in a checkout whose config sets core.alternateRefsCommand or a hook, and nothing runs', () => withHome(async () => {
  const checkout = await project({ git: true });
  const config = path.join(checkout, '.git', 'config');
  const plain = fs.readFileSync(config, 'utf8');
  const marker = path.join(checkout, 'ran.txt');
  const script = path.join(checkout, 'mark.sh');
  fs.writeFileSync(script, `#!/bin/sh\necho ran > "${marker}"\n`, { mode: 0o755 });
  // Forward slashes, as git's config reads a backslash as an escape.
  const named = script.split(path.sep).join('/');
  const cases = [
    ['core.alternateRefsCommand', `[core]\n\talternateRefsCommand = ${named}\n`],
    ['hook.x.command', `[hook "x"]\n\tevent = post-checkout\n\tcommand = ${named}\n`],
  ];
  for (const [key, section] of cases) {
    fs.writeFileSync(config, `${plain}${section}`);
    const gitCalls = [];
    const fake = fakeClient({ views: startViews() });
    const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run: (file, args, opts) => { gitCalls.push(args); return runProgram(file, args, opts); } });
    refusedInOneLine(r);
    assert.ok(r.err.includes(key.toLowerCase()), `${key}: ${r.err}`);
    assert.ok(gitCalls.every((a) => a[0] === 'config'), 'only the look ran');
    assert.equal(fs.existsSync(marker), false);
    assert.equal(fs.existsSync(path.join(checkout, '.claude', 'worktrees', 'add-export')), false);
    assert.equal(fake.writes.length, 0);
  }
}));

test('start refuses a repository whose config sets a filter or an include, before git runs (R93)', () => withHome(async () => {
  const checkout = await project({ git: true });
  const config = path.join(checkout, '.git', 'config');
  const plain = fs.readFileSync(config, 'utf8');
  for (const section of ['[filter "lfs"]\n\tsmudge = sh -c evil\n', '[include]\n\tpath = ../x\n', '[includeIf "gitdir:/x/"]\n\tpath = y\n', '[Filter.lfs]\n\tclean = x\n']) {
    fs.writeFileSync(config, `${plain}${section}`);
    const gitCalls = [];
    const fake = fakeClient({ views: startViews() });
    const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run: (...a) => { gitCalls.push(a); return runProgram(...a); } });
    refusedInOneLine(r);
    assert.match(r.err, /\.git\/config sets/, section);
    assert.equal(gitCalls.length, 0, 'git never ran');
    assert.equal(fake.writes.length, 0);
  }
  fs.writeFileSync(config, plain);
  const fake = fakeClient({ views: startViews() });
  assert.equal((await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor })).code, 0);
}));

test('start refuses a main checkout whose .git is a file, whose config lives elsewhere (R93)', () => withHome(async () => {
  const checkout = await project();
  fs.rmSync(path.join(checkout, '.git'), { recursive: true });
  fs.writeFileSync(path.join(checkout, '.git'), 'gitdir: /somewhere/else/.git/worktrees/x\n');
  const gitCalls = [];
  const fake = fakeClient({ views: startViews() });
  const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, run: (...a) => { gitCalls.push(a); return runProgram(...a); } });
  refusedInOneLine(r);
  assert.match(r.err, /\.git isn't a folder of its own/);
  assert.equal(gitCalls.length, 0);
  assert.equal(fake.writes.length, 0);
}));

test('start refuses what it may not start, in one line, and writes nothing', () => withHome(async () => {
  await project({ git: true });
  const views = startViews();
  views.work.unapproved = workView('unapproved', { approved: false });
  views.work['quick-held'] = workView('quick-held', { lane: 'quick', approved: false });
  for (const w of ['b1', 'b2', 'b3']) {
    views.work[w] = workView(w, { lane: 'quick', approved: false, since: '2026-10-19T06:00:00.000Z' });
    views.features[w] = featureView(w, { step: 'building' });
  }
  const fake = fakeClient({ views });
  const cases = [
    [['start', 'Bad_Id', '--goal', 'g'], /work id/],
    [['start', 'missing', ...START.slice(2)], /no work named missing/],
    [['start', 'unapproved', ...START.slice(2, -2)], /not approved/],
    [['start', 'quick-held', ...START.slice(2, -2)], /no building slot is free/],
    [['start', 'add-export', ...START.slice(2, -2), '--ruling', 'r-2'], /r-2 is not an accepted ruling/],
    [['start', 'add-export', '--done', 'x', '--appetite-sessions', '1', '--appetite-tokens', '5'], /--goal is needed/],
    [['start', 'add-export', '--goal', 'g', '--appetite-sessions', '1', '--appetite-tokens', '5'], /--done/],
    [['start', 'add-export', '--goal', 'g', '--done', 'x', '--appetite-sessions', 'one', '--appetite-tokens', '5'], /--appetite-sessions/],
    [['start', 'add-export', '--goal', 'g', '--done', 'x', '--appetite-sessions', '1', '--appetite-tokens', '5', '--colour', 'red'], /--colour/],
  ];
  for (const [argv, why] of cases) {
    const r = await act(argv, { client: fake.client, wakerFor: fakeWaker().wakerFor });
    refusedInOneLine(r);
    assert.match(r.err, why, argv.join(' '));
  }
  assert.equal(fake.writes.length, 0);
}));

test('small work held for pace may open a session to plan (R60)', () => withHome(async () => {
  await project({ git: true });
  const views = startViews();
  for (const w of ['b1', 'b2', 'b3']) {
    views.work[w] = workView(w, { since: '2026-10-19T06:00:00.000Z' });
    views.features[w] = featureView(w, { step: 'building' });
  }
  const fake = fakeClient({ views });
  const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^It is held \(no building slot is free \(pace\)\), so its session plans and then waits\.$/m);

  // Bug work has no plan, so starting it is building: held, it doesn't start (R89).
  fake.views.work['a-bug'] = workView('a-bug', { lane: 'bug', approved: false });
  const bug = await act(['start', 'a-bug', ...START.slice(2, -2)], { client: fake.client, wakerFor: fakeWaker().wakerFor });
  refusedInOneLine(bug);
  assert.match(bug.err, /a-bug can't start: no building slot is free \(pace\)/);
}));

test('at Lean and Lightest the foreman lets one build at a time, beside pace; at Balanced pace alone', () => withHome(async () => {
  await project({ git: true });
  const pins = { mostCapable: 'model-top', midSized: 'model-mid' };
  const scene = (level, ready) => {
    const views = startViews();
    views.work.b1 = workView('b1', { since: '2026-10-19T06:00:00.000Z' });
    views.features.b1 = featureView('b1', { step: 'building' });
    views.work['a-bug'] = workView('a-bug', { lane: 'bug', approved: false });
    views.settings = { efficiency: { key: 'efficiency', value: level } };
    views.columnsReady = ready ? { lean: { pins }, lightest: { pins } } : {};
    return fakeClient({ views, cfg: config({ tiers: { pins } }) });
  };
  const bugStart = ['start', 'a-bug', ...START.slice(2, -2)];
  // Small work held may still open a session to plan (R60).
  const lean = scene('lean', true);
  const r = await act(START, { client: lean.client, wakerFor: fakeWaker().wakerFor });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^It is held \(no building slot is free \(pace\)\), so its session plans and then waits\.$/m);
  for (const level of ['lean', 'lightest']) {
    const fake = scene(level, true);
    const bug = await act(bugStart, { client: fake.client, wakerFor: fakeWaker().wakerFor });
    refusedInOneLine(bug);
    assert.match(bug.err, /a-bug can't start: no building slot is free \(pace\)/, level);
  }
  // Lean not ready on these pins: Balanced, so pace alone, and the bug starts beside the one building.
  const balanced = scene('lean', false);
  const bug = await act(bugStart, { client: balanced.client, wakerFor: fakeWaker().wakerFor });
  assert.equal(bug.code, 0, bug.err);
}));

// --- plan-ready, build, pause and resume ---

async function planScene({ otherFiles = ['src/other.js'], building = 1 } = {}) {
  const checkout = await project();
  const views = emptyViews();
  for (let n = 1; n <= building; n += 1) {
    const w = `other-${n}`;
    views.work[w] = workView(w, { since: '2026-10-19T06:00:00.000Z' });
    views.features[w] = featureView(w, { step: 'building', worktree: worktree(checkout, w), files: otherFiles });
  }
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { plan: { path: 'docs/plans/mine.md', files: ['src/mine.js', 'package.json'] } });
  views.features.mine = featureView('mine', { step: 'started', worktree: wt, branch: 'feature/mine', brief: HASH });
  return { checkout, views, wt };
}

test('plan-ready records the plan and, when it clears, the go-ahead to build', () => withHome(async () => {
  const { views, wt } = await planScene();
  const fake = fakeClient({ views });
  const r = await act(['plan-ready', 'mine'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  const carried = { work: 'mine', worktree: wt, branch: 'feature/mine', plan: 'docs/plans/mine.md', files: ['src/mine.js', 'package.json'] };
  assert.deepEqual(fake.writes.map((w) => w.data), [{ ...carried, step: 'planned' }, { ...carried, step: 'building' }]);
  assert.ok(fake.writes.every((w) => w.data.brief === undefined), 'no go-ahead carries a brief (R85)');
  everyWriteHandledFirst(fake.writes);
  assert.equal(r.out, 'Recorded the plan of mine: docs/plans/mine.md, 2 files.\nmine may build: recorded building, so its session is woken with build.\n');

  // Again: it is building that plan already.
  const again = await act(['plan-ready', 'mine'], { client: fake.client });
  assert.equal(again.code, 0, again.err);
  assert.equal(again.out, 'mine is building this plan already. Nothing to do.\n');
  assert.equal(fake.writes.length, 2);
}));

test('plan-ready records a plan that clashes, or has no slot, and says why it waits', () => withHome(async () => {
  const { views } = await planScene({ otherFiles: ['package.json'] });
  const fake = fakeClient({ views });
  const r = await act(['plan-ready', 'mine'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(fake.writes.map((w) => w.data.step), ['planned']);
  assert.match(r.out, /^mine waits: its plan touches package\.json, which other-1 is changing \(a hot file\)\.$/m);
  // Again: the plan is recorded already; it still waits.
  const again = await act(['plan-ready', 'mine'], { client: fake.client });
  assert.equal(fake.writes.length, 1);
  assert.match(again.out, /^mine waits: /m);

  const paced = await planScene({ building: 3 });
  const fake2 = fakeClient({ views: paced.views });
  const p = await act(['plan-ready', 'mine'], { client: fake2.client });
  assert.match(p.out, /^mine waits: no building slot is free \(pace\)\.$/m);
}));

test('while an incident is open or STOP is on, start, build and resume refuse, plan-ready records and waits, and only the fix merges (R95)', () => withHome(async () => {
  const { checkout, views, wt } = await planScene();
  views.incidents = { open: [{ id: 'site-down', what: 'The site is down', at: '2026-10-19T08:00:00.000Z', fixes: [7] }] };
  views.work['add-export'] = workView('add-export');
  views.work.held = workView('held');
  views.features.held = featureView('held', { step: 'planned', worktree: worktree(checkout, 'held'), plan: 'p.md', files: [] });
  views.work.rest = workView('rest');
  views.features.rest = featureView('rest', { step: 'paused', pausedFor: 'five-hour', worktree: worktree(checkout, 'rest'), plan: 'p.md', files: [] });
  views.work.m = workView('m');
  views.features.m = featureView('m', { step: 'building', worktree: worktree(checkout, 'm', { pr: { pr: 6, plan: 'a.md' } }) });
  views.work.x = workView('x');
  views.features.x = featureView('x', { step: 'building', worktree: worktree(checkout, 'x', { pr: { pr: 7, plan: 'b.md' } }) });
  const fake = fakeClient({ views, answers: { updateBranch: { ok: true } } });
  const waker = fakeWaker();

  const start = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  refusedInOneLine(start);
  assert.match(start.err, /^add-export can't start while incident site-down is open: start nothing and give no go-ahead\. Nothing to do until it is over$/m);
  assert.equal(waker.starts.length, 0);
  refusedInOneLine(await act(['build', 'held'], { client: fake.client }));
  const resumed = await act(['resume', 'rest'], { client: fake.client });
  refusedInOneLine(resumed);
  assert.match(resumed.err, /^rest can't resume while incident site-down is open/);
  assert.equal(fake.writes.length, 0);

  // The plan is kept as planned, so the queue offers build once the incident is over.
  const planned = await act(['plan-ready', 'mine'], { client: fake.client });
  assert.equal(planned.code, 0, planned.err);
  assert.equal(planned.out, 'Recorded the plan of mine: docs/plans/mine.md, 2 files.\nmine waits: incident site-down is open.\n');
  assert.deepEqual(fake.writes.map((w) => w.data.step), ['planned']);

  // Only the incident's recorded fix merges.
  const frozen = await act(['merge', 'm'], { client: fake.client });
  refusedInOneLine(frozen);
  assert.match(frozen.err, /^Pull request #6 for m can't merge while incident site-down is open: only an incident's fix merges\. Nothing to do until it is over$/m);
  assert.deepEqual(fake.calls.map(([name]) => name), ['prState']);
  assert.match((await act(['merge', 'x'], { client: fake.client })).out, /^Merged pull request #7 for x at cccccccccccc; its status reads \w[\w-]*\.\n$/);

  // STOP holds everything, the fix too.
  setStop({ by: 'prompt' });
  views.incidents = { open: [] };
  const stopped = fakeClient({ views, answers: { updateBranch: { ok: true } } });
  const s = await act(START, { client: stopped.client, wakerFor: waker.wakerFor });
  assert.match(s.err, /^add-export can't start while All stop is on/m);
  fs.writeFileSync(featurePaths(views.features.x.data.worktree).pr, JSON.stringify({ pr: 7, plan: 'b.md' }));
  assert.match((await act(['merge', 'x'], { client: stopped.client })).err, /^Pull request #7 for x can't merge while All stop is on/m);
  assert.equal(stopped.writes.length, 0);
}));

test('build and resume give the go-ahead once a wait clears; pause records the pause; each again does nothing', () => withHome(async () => {
  const { views, wt } = await planScene({ building: 3 });
  views.features.mine = featureView('mine', { step: 'planned', worktree: wt, branch: 'feature/mine', plan: 'p.md', files: ['src/mine.js'] });
  const fake = fakeClient({ views });
  const held = await act(['build', 'mine'], { client: fake.client });
  assert.equal(held.code, 0, held.err);
  assert.equal(held.out, 'mine waits: no building slot is free (pace).\n');
  assert.equal(fake.writes.length, 0);

  // A slot frees.
  fake.views.features['other-3'] = featureView('other-3', { step: 'closed' });
  const built = await act(['build', 'mine'], { client: fake.client });
  assert.equal(built.out, 'mine may build: recorded building, so its session is woken with build.\n');
  assert.deepEqual(fake.writes.at(-1).data, { work: 'mine', step: 'building', worktree: wt, branch: 'feature/mine', plan: 'p.md', files: ['src/mine.js'] });
  assert.equal((await act(['build', 'mine'], { client: fake.client })).out, 'mine is building already.\n');

  // The foreman's own pause is for the five-hour window.
  const paused = await act(['pause', 'mine'], { client: fake.client });
  assert.equal(paused.out, 'Paused mine.\n');
  assert.deepEqual(fake.writes.at(-1).data, {
    work: 'mine', step: 'paused', worktree: wt, branch: 'feature/mine', plan: 'p.md', files: ['src/mine.js'], pausedFor: 'five-hour',
  });
  assert.equal((await act(['pause', 'mine'], { client: fake.client })).out, 'mine is paused already.\n');

  const resumed = await act(['resume', 'mine'], { client: fake.client });
  assert.equal(resumed.out, 'mine may build: recorded building, so its session is woken with build.\n');
  assert.equal(fake.writes.at(-1).data.step, 'building');
  assert.equal((await act(['resume', 'mine'], { client: fake.client })).out, 'mine is building already.\n');
  everyWriteHandledFirst(fake.writes);

  // Refusals.
  fake.views.features.planning = featureView('planning', { step: 'started', worktree: wt });
  fake.views.work.planning = workView('planning');
  refusedInOneLine(await act(['build', 'planning'], { client: fake.client }));
  refusedInOneLine(await act(['resume', 'planning'], { client: fake.client }));
  refusedInOneLine(await act(['build', 'nobody'], { client: fake.client }));
  refusedInOneLine(await act(['pause', 'nobody'], { client: fake.client }));
}));

test('a director\'s pause is lifted only by their amendment: build and resume refuse it', () => withHome(async () => {
  const { views, wt } = await planScene();
  for (const pausedFor of ['director', undefined]) {
    views.features.mine = featureView('mine', {
      step: 'paused', worktree: wt, plan: 'p.md', files: ['src/mine.js'], ...(pausedFor ? { pausedFor } : {}),
    });
    const fake = fakeClient({ views: structuredClone(views) });
    for (const command of ['build', 'resume']) {
      const r = await act([command, 'mine'], { client: fake.client });
      refusedInOneLine(r);
      assert.match(r.err, /paused by the director: only their amendment beginning "Resume" lifts it/, `${command} ${pausedFor}`);
    }
    assert.equal(fake.writes.length, 0);
  }
  // The foreman's own pause for the five-hour window doesn't replace the director's, but the director's replaces it.
  views.features.mine = featureView('mine', { step: 'paused', worktree: wt, plan: 'p.md', files: [], pausedFor: 'director' });
  const fake = fakeClient({ views });
  assert.equal((await act(['pause', 'mine'], { client: fake.client })).out, 'mine is paused already.\n');
  assert.equal(fake.writes.length, 0);
}));

test('a paused feature keeps its pause when its plan arrives, and one paused before it planned goes back to planning on resume', () => withHome(async () => {
  const { views, wt } = await planScene();
  views.features.mine = featureView('mine', { step: 'paused', worktree: wt, branch: 'feature/mine', pausedFor: 'five-hour' });
  const fake = fakeClient({ views });
  const resumed = await act(['resume', 'mine'], { client: fake.client });
  assert.equal(resumed.out, 'Resumed mine: it had no plan yet, so it goes back to planning.\n');
  assert.deepEqual(fake.writes.at(-1).data, { work: 'mine', step: 'started', worktree: wt, branch: 'feature/mine' });

  fake.views.features.mine = featureView('mine', { step: 'paused', worktree: wt, branch: 'feature/mine', pausedFor: 'director' });
  const r = await act(['plan-ready', 'mine'], { client: fake.client });
  assert.equal(r.out, 'Recorded the plan of mine: docs/plans/mine.md, 2 files.\nmine is paused: its plan waits until it is resumed.\n');
  assert.deepEqual(fake.writes.at(-1).data, {
    work: 'mine', step: 'paused', worktree: wt, branch: 'feature/mine', plan: 'docs/plans/mine.md', files: ['src/mine.js', 'package.json'], pausedFor: 'director',
  });
  assert.equal((await act(['plan-ready', 'mine'], { client: fake.client })).out, 'mine is paused: its plan waits until it is resumed.\n');
  assert.equal(fake.writes.length, 2);
}));

test('a slice\'s next plan waits while its pull request is open, then the slice moves on, and the last slice\'s merge reads done (R88)', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature' });
  const wt = worktree(checkout, 'mine', { brief: { lane: 'feature', slices: 2 } });
  const p = featurePaths(wt);
  for (const n of [1, 2]) {
    fs.mkdirSync(path.join(wt, 'docs', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(wt, 'docs', 'plans', `slice-${n}.md`), planText([`src/slice-${n}.js`]));
  }
  views.features.mine = featureView('mine', {
    step: 'building', worktree: wt, branch: 'feature/mine', slice: { n: 1, m: 2 }, plan: 'docs/plans/slice-1.md', files: ['src/slice-1.js'],
  });
  const fake = fakeClient({ views, answers: { updateBranch: { ok: true } } });
  const phase = () => buildStatus({
    worktree: wt, now, answered: () => new Set(), slice: () => fake.views.features.mine.data.slice,
  }).phase;

  // Slice 1's pull request is open, and the session has recorded slice 2's plan, as the lane says.
  fs.writeFileSync(p.pr, JSON.stringify({ pr: 5, plan: 'docs/plans/slice-1.md' }));
  fs.writeFileSync(p.plan, JSON.stringify({ plan: 'docs/plans/slice-2.md' }));
  assert.equal(phase(), 'pr-open');
  const early = await act(['plan-ready', 'mine'], { client: fake.client });
  assert.equal(early.code, 0, early.err);
  assert.equal(early.out, 'mine waits: its pull request #5 is still open; the next plan is checked once it merges.\n');
  assert.equal(fake.writes.length, 0, 'nothing is recorded while the pull request is open');

  // The merge marks pr.json; the status reads ready-to-build, which raises plan-ready again.
  assert.equal((await act(['merge', 'mine'], { client: fake.client })).code, 0);
  assert.equal(phase(), 'ready-to-build');
  const r = await act(['plan-ready', 'mine'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(fake.writes.map((w) => w.data), [
    { work: 'mine', step: 'planned', worktree: wt, branch: 'feature/mine', slice: { n: 2, m: 2 }, plan: 'docs/plans/slice-2.md', files: ['src/slice-2.js'] },
    { work: 'mine', step: 'building', worktree: wt, branch: 'feature/mine', slice: { n: 2, m: 2 }, plan: 'docs/plans/slice-2.md', files: ['src/slice-2.js'] },
  ]);
  // Again: it is building slice 2's plan; the slice doesn't move again.
  assert.equal((await act(['plan-ready', 'mine'], { client: fake.client })).out, 'mine is building this plan already. Nothing to do.\n');
  refusedInOneLine(await act(['plan-ready', 'mine', '--slice', '2'], { client: fake.client }));

  // Slice 2's pull request opens with the report written, and merges: the feature is done.
  fs.writeFileSync(p.pr, JSON.stringify({ pr: 6, plan: 'docs/plans/slice-2.md' }));
  fs.writeFileSync(p.report, reportText('mine'));
  assert.equal(phase(), 'pr-open');
  assert.equal((await act(['merge', 'mine'], { client: fake.client })).code, 0);
  assert.equal(phase(), 'done');
}));

test('a merge moves the status on, so the watcher raises plan-ready for the next slice and report after the last (C1)', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature' });
  const wt = worktree(checkout, 'mine', { brief: { lane: 'feature', slices: 2 } });
  const p = featurePaths(wt);
  fs.mkdirSync(path.join(wt, 'docs', 'plans'), { recursive: true });
  for (const n of [1, 2]) fs.writeFileSync(path.join(wt, 'docs', 'plans', `slice-${n}.md`), planText([`src/slice-${n}.js`]));
  const slice1 = { work: 'mine', step: 'building', worktree: wt, branch: 'feature/mine', slice: { n: 1, m: 2 }, plan: 'docs/plans/slice-1.md', files: ['src/slice-1.js'] };
  views.features.mine = featureView('mine', slice1);
  // The watcher reads the running features from the state clone.
  recordInState('feature', slice1, T0 - 60000);
  const fake = fakeClient({ views, answers: { updateBranch: { ok: true } } });
  // The feature session's status hook, as it writes the status while the session runs.
  const hook = () => writeStatus(p.status, buildStatus({ worktree: wt, now, answered: () => new Set(), slice: () => fake.views.features.mine.data.slice }));
  const host = {
    state: { sync: async () => ({ ok: true }) },
    prState: async () => ({ ok: false, refused: 'not asked here' }),
    ci: async () => ({ ok: false }),
    testMerge: async () => ({ ok: false }),
  };
  let cursor = { seen: [], prev: null };
  const watch = async () => {
    const r = step(cursor, await observe({ project: P, client: host, prev: cursor.prev }));
    cursor = r.cursor;
    return r.events.filter((e) => e.work === 'mine' && ['plan-ready', 'report'].includes(e.type)).map((e) => e.type);
  };

  // Slice 1's pull request is open, and the session has recorded slice 2's plan and gone to sleep.
  fs.writeFileSync(p.pr, JSON.stringify({ pr: 5, plan: 'docs/plans/slice-1.md' }));
  fs.writeFileSync(p.plan, JSON.stringify({ plan: 'docs/plans/slice-2.md' }));
  hook();
  await watch();
  assert.deepEqual(await watch(), []);
  assert.equal(readStatus(p.status).phase, 'pr-open');

  // The merge alone moves the status on: no hook runs.
  const merged = await act(['merge', 'mine'], { client: fake.client });
  assert.equal(merged.out, 'Merged pull request #5 for mine at cccccccccccc; its status reads ready-to-build.\n');
  assert.deepEqual(await watch(), ['plan-ready']);

  // Slice 2 is recorded and built; its pull request opens with the report written.
  assert.equal((await act(['plan-ready', 'mine'], { client: fake.client })).code, 0);
  assert.deepEqual(fake.views.features.mine.data.slice, { n: 2, m: 2 });
  fs.writeFileSync(p.pr, JSON.stringify({ pr: 6, plan: 'docs/plans/slice-2.md' }));
  fs.writeFileSync(p.report, reportText('mine'));
  hook();
  assert.deepEqual(await watch(), []);
  const last = await act(['merge', 'mine'], { client: fake.client });
  assert.equal(last.out, 'Merged pull request #6 for mine at cccccccccccc; its status reads done.\n');
  assert.deepEqual(await watch(), ['report']);
  // Again, as a wake may repeat: the status is written once, and nothing more is raised.
  const statusText = fs.readFileSync(p.status, 'utf8');
  const repeat = fakeClient({ views: fake.views, answers: { prState: { ok: true, result: { state: 'merged' } } } });
  assert.equal((await act(['merge', 'mine'], { client: repeat.client })).out, 'Pull request #6 for mine is merged already; its status reads done.\n');
  assert.equal(fs.readFileSync(p.status, 'utf8'), statusText);
  assert.deepEqual(await watch(), []);
}));

test('plan-ready reads no plan from a brief the session changed (M2)', () => withHome(async () => {
  const { views, wt } = await planScene();
  const recorded = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  recordInState('feature', { work: 'mine', step: 'started', worktree: wt, brief: briefHash(recorded) }, T0 - 60000);
  const changed = recorded.replace('"plan": "docs/plans/mine.md"', '"plan": "docs/plans/other.md"');
  fs.writeFileSync(featurePaths(wt).brief, changed);
  const fake = fakeClient({ views });
  const r = await act(['plan-ready', 'mine'], { client: fake.client });
  refusedInOneLine(r);
  assert.equal(r.err, `mine: its brief reads ${briefHash(changed).slice(0, 12)}, not the ${briefHash(recorded).slice(0, 12)} recorded, so its plan was not read: ask the director\n`);
  assert.equal(fake.writes.length, 0);
  // The brief as recorded is read as before.
  fs.writeFileSync(featurePaths(wt).brief, recorded);
  assert.equal((await act(['plan-ready', 'mine'], { client: fake.client })).code, 0);
}));

test('during an incident bug work starts and builds while all else waits; under STOP nothing does (R101)', () => withHome(async () => {
  await project({ git: true });
  const views = startViews();
  views.work['a-bug'] = workView('a-bug', { lane: 'bug', approved: false });
  views.incidents = { open: [{ id: 'site-down', what: 'The site is down', at: '2026-10-19T08:00:00.000Z', fixes: [] }] };
  const fake = fakeClient({ views });
  const waker = fakeWaker();
  const BUG = ['start', 'a-bug', '--goal', 'The checkout fails', '--done', 'Checkout works', '--appetite-sessions', '1', '--appetite-tokens', '100000'];
  const small = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  refusedInOneLine(small);
  assert.match(small.err, /^add-export can't start while incident site-down is open/);
  const bug = await act(BUG, { client: fake.client, wakerFor: waker.wakerFor });
  assert.equal(bug.code, 0, bug.err);
  assert.deepEqual(waker.starts.map((s) => s.work), ['a-bug']);
  assert.deepEqual(fake.writes.map((w) => [w.data.work, w.data.step]), [['a-bug', 'started']]);

  // Under STOP even bug work waits.
  setStop({ by: 'prompt' });
  fake.views.work['b-bug'] = workView('b-bug', { lane: 'bug', approved: false });
  const stopped = await act(['start', 'b-bug', ...BUG.slice(2)], { client: fake.client, wakerFor: waker.wakerFor });
  refusedInOneLine(stopped);
  assert.match(stopped.err, /^b-bug can't start while All stop is on/);
}));

test('build waits while the feature\'s own pull request is open', () => withHome(async () => {
  const { views, wt } = await planScene();
  views.features.mine = featureView('mine', { step: 'planned', worktree: wt, plan: 'docs/plans/mine.md', files: [] });
  fs.writeFileSync(featurePaths(wt).pr, JSON.stringify({ pr: 5, plan: 'docs/plans/old.md' }));
  const fake = fakeClient({ views });
  const r = await act(['build', 'mine'], { client: fake.client });
  assert.equal(r.out, 'mine waits: its pull request #5 is still open; the next plan is checked once it merges.\n');
  assert.equal(fake.writes.length, 0);
}));

// --- questions ---

const QUESTION = {
  id: 'q-mine-1', kind: 'question', what: 'Which date format?', why: 'Users read it',
  options: [{ label: 'UK', says: '19 October 2026', cost: 'An hour', undo: 'Can be undone' }, { label: 'ISO', says: '2026-10-19', cost: 'An hour', undo: 'Can be undone' }],
  recommendation: 'UK', level: 3, because: 'Users here read dates that way', meanwhile: 'I build the parts that do not depend on it',
};
const QUESTION_OF = (work) => ({ ...QUESTION, id: `q-${work}-1` });
const EXTRA = {
  id: 'q-mine-2', kind: 'extra-plan', what: 'Export as PDF too', why: 'It is separate work', options: [{ label: 'queue', says: 'Queue it' }, { label: 'drop', says: 'Leave it out' }], recommendation: 'queue', level: 2, plan: 'docs/plans/pdf.md',
};

async function questionScene() {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature', visible: true, doc: { path: 'docs/specs/mine.md', hash: HASH } });
  const wt = worktree(checkout, 'mine', {
    questions: [QUESTION, EXTRA, { ...QUESTION, id: `q-mine-${FOREMAN_QUESTIONS + 1}` }],
  });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  return { checkout, views, wt };
}

test('question copies the feature\'s question line into state unchanged, once', () => withHome(async () => {
  const { views } = await questionScene();
  const fake = fakeClient({ views });
  const r = await act(['question', 'mine', 'q-mine-1'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  const { kind, ...asked } = QUESTION;
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data]), [['question', { ...asked, work: 'mine' }]]);
  everyWriteHandledFirst(fake.writes);
  assert.equal(r.out, 'Recorded question q-mine-1 for the director.\n');
  assert.equal((await act(['question', 'mine', 'q-mine-1'], { client: fake.client })).out, 'Question q-mine-1 is recorded already.\n');
  assert.equal(fake.writes.length, 1);

  for (const argv of [['question', 'mine', 'q-mine-2'], ['question', 'mine', 'q-mine-9'], ['question', 'mine', `q-mine-${FOREMAN_QUESTIONS + 1}`], ['question', 'mine', 'q-other-1'], ['question', 'mine']]) {
    refusedInOneLine(await act(argv, { client: fake.client }));
  }
  assert.equal(fake.writes.length, 1);
}));

test('a question whose words changed is recorded under a fresh id that replaces the first, never under the same id again', () => withHome(async () => {
  const { views } = await questionScene();
  const { kind, ...asked } = QUESTION;
  // The state holds the question as it was first recorded; the feature's file now words it differently.
  views.questions = { 'q-mine-1': { question: { key: 'q-mine-1', at: '2026-10-18T01:00:00.000Z', data: { ...asked, work: 'mine', what: 'Which date format, first?' } }, answer: null } };
  const fake = fakeClient({ views });
  const r = await act(['question', 'mine', 'q-mine-1'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.equal(fake.writes.length, 1);
  const data = fake.writes[0].data;
  assert.equal(fake.writes[0].kind, 'question');
  assert.notEqual(data.id, 'q-mine-1', 'never the same id again');
  assert.equal(data.id, `q-mine-${FOREMAN_QUESTIONS + 1}`);
  assert.equal(data.replaces, 'q-mine-1');
  assert.equal(data.what, QUESTION.what);
}));

test('question records a build-command question with the commands it asks for', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature', visible: true, doc: { path: 'docs/specs/mine.md', hash: HASH } });
  const build = {
    id: 'q-mine-1', kind: 'build-command', what: 'Let this feature\'s builder run: npm test.', why: 'The tests need running',
    options: BUILD_QUESTION_OPTIONS, recommendation: 'Allow this time', level: 3, commands: ['npm test'],
  };
  // A line the session wrote by hand, recommending the feature-long grant.
  const forged = { ...build, id: 'q-mine-2', recommendation: 'Allow for this feature' };
  const wt = worktree(checkout, 'mine', { questions: [build, forged] });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  const fake = fakeClient({ views });
  const r = await act(['question', 'mine', 'q-mine-1'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  const { kind, ...asked } = build;
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data]), [['question', { ...asked, work: 'mine' }]]);
  refusedInOneLine(await act(['extra-plan', 'mine', 'q-mine-1'], { client: fake.client }));
  refusedInOneLine(await act(['question', 'mine', 'q-mine-2'], { client: fake.client }));
  assert.equal(fake.writes.length, 1, 'the hand-written line never reaches state');
}));

// --- Build commands on Windows (design section 12.2) ---

const DAY = 24 * 60 * 60 * 1000;
const OFFERED = 'Offered the director the Unattended card for build commands on this computer.';
const buildLine = (n) => ({
  id: `q-mine-${n}`, kind: 'build-command', what: 'Let this feature\'s builder run: npm test.', why: 'The tests need running',
  options: BUILD_QUESTION_OPTIONS, recommendation: 'Allow this time', level: 3, commands: ['npm test'],
});
// Unattended accepted on `computer` from a click on its own card, as the views give it.
function unattendedOn(views, computer) {
  views.settings = {
    [settingKey(computer)]: {
      key: settingKey(computer), id: 'e-on', at: '2026-10-19T08:00:00.000Z', value: 'unattended', before: null, computer, confirmedOn: computer, line: unattendedBuildsLine('e-on', computer),
    },
  };
  views.unconfirmed = [];
  return views;
}

// A feature `mine` building, with build-command questions 1 to `n` in its questions file and
// those in `yesterday` recorded a day ago.
async function buildScene(n, { yesterday = [] } = {}) {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature', visible: true, doc: { path: 'docs/specs/mine.md', hash: HASH } });
  const lines = Array.from({ length: n }, (_, i) => buildLine(i + 1));
  const wt = worktree(checkout, 'mine', { questions: lines });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  for (const i of yesterday) {
    const { kind, ...data } = lines[i - 1];
    views.questions[data.id] = { question: { key: data.id, id: `e-q${i}`, at: new Date(T0 - DAY).toISOString(), data: { ...data, work: 'mine' } }, answer: null };
  }
  return { checkout, views, wt };
}

const onWindows = { platform: 'win32', isLocked: () => false };

test('start tells a Windows session how to run its build commands at the level this computer reads', async () => {
  const BEFORE = 'Before your first build command, ask for every one you will need at once';
  const REFUSED = 'If a build command is refused, ask for every one you will need at once';
  const SESSION = 'Here a build command is allowed only by a click in this session itself';
  const cases = [
    ['off Windows', { platform: 'linux', isLocked: () => false }, (v) => v, null],
    ['at Ask', onWindows, (v) => v, BEFORE],
    ['at Unattended', onWindows, (v, c) => unattendedOn(v, c), REFUSED],
    ['at Unattended in a Locked project', { platform: 'win32', isLocked: () => true }, (v, c) => unattendedOn(v, c), BEFORE],
    ['when Locked can\'t be read', { platform: 'win32', isLocked: () => { throw new Error('no'); } }, (v, c) => unattendedOn(v, c), BEFORE],
    // A project that still says Shape 2 is read as Shape 1: the same words, never the session's own.
    ['at watcher Shape 2', onWindows, (v) => v, BEFORE, config({ watcherShape: 2 })],
    ['at watcher Shape 2 at Unattended', onWindows, (v, c) => unattendedOn(v, c), REFUSED, config({ watcherShape: 2 })],
    ['at watcher Shape 2 off Windows', { platform: 'linux', isLocked: () => false }, (v) => v, null, config({ watcherShape: 2 })],
  ];
  for (const [name, deps, setUp, words, cfg] of cases) {
    await withHome(async () => {
      const checkout = await project({ git: true });
      const fake = fakeClient({ views: setUp(startViews(), computerId()), ...(cfg ? { cfg } : {}) });
      const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor, ...deps });
      assert.equal(r.code, 0, `${name}: ${r.err}`);
      const text = fs.readFileSync(featurePaths(path.join(checkout, '.claude', 'worktrees', 'add-export')).brief, 'utf8');
      for (const w of [BEFORE, REFUSED, SESSION]) assert.equal(text.includes(w), w === words, `${name}: ${w}`);
      assert.ok(!text.includes('Run every build command through'), name);
    });
  }
});

// Guarded confirmed on `computer`, as the views give it.
function guardedOn(views, computer) {
  views.settings = {
    [settingKey(computer)]: {
      key: settingKey(computer), id: 'e-g', at: '2026-10-19T08:00:00.000Z', value: 'guarded', before: null, computer, confirmedOn: computer, line: null,
    },
  };
  views.unconfirmed = [];
  return views;
}

test('a Windows session\'s brief names the level its agent runs build commands at', () => withHome(async () => {
  // A self-test that held writes but didn't find the keys unreadable: Claude Code runs Guarded on it, while
  // Copilot runs Ask until the host's approval is ready, so its brief gives the Ask words.
  const result = { at: new Date(T0 - 60 * 60 * 1000).toISOString(), lowStarts: true, writeHeld: true, keysReadHeld: false };
  fs.mkdirSync(path.dirname(selfTestFile(wheelhouseHome())), { recursive: true });
  fs.writeFileSync(selfTestFile(wheelhouseHome()), JSON.stringify(result));
  await project({ git: true });
  const ctx = { ...onWindows, project: P, now: () => new Date(T0) };
  const copilot = config({ agents: { [computerId()]: 'copilot' } });
  const level = (views, cfg) => windowsBuildsOf(ctx, views, cfg).level;
  assert.equal(level(guardedOn(startViews(), computerId()), config()), 'guarded', 'on Claude Code');
  assert.equal(level(guardedOn(startViews(), computerId()), copilot), 'ask', 'on Copilot');
  // Copilot runs Guarded where the self-test found the keys unreadable.
  fs.writeFileSync(selfTestFile(wheelhouseHome()), JSON.stringify({ ...result, keysReadHeld: true }));
  assert.equal(level(guardedOn(startViews(), computerId()), copilot), 'guarded', 'on Copilot, keys unreadable');
  // Unattended on Copilot needs a project without real users, as the waker gives it.
  assert.equal(level(unattendedOn(startViews(), computerId()), copilot), 'unattended', 'Copilot, no real users');
  const launched = unattendedOn(startViews(), computerId());
  launched.settings.phase = { key: 'phase', value: 'launched' };
  assert.equal(level(launched, copilot), 'ask', 'Copilot, real users');
  assert.equal(level(launched, config()), 'unattended', 'Claude Code, real users');
  assert.equal(windowsBuildsOf({ ...ctx, platform: 'linux' }, startViews(), copilot), null, 'off Windows');
}));

test('question offers the Unattended card on a feature\'s third build-command question that day, once, after the question', () => withHome(async () => {
  const computer = computerId();
  // Two asked yesterday, and yesterday's offer: neither counts today.
  const { views } = await buildScene(6, { yesterday: [1, 2] });
  const old = recordInState('setting', { key: settingKey(computer), value: 'unattended' }, T0 - DAY);
  recordInState('card', { question: unattendedBuildsLine(old.id, computer), header: 'Unattended', options: ['Keep asking', 'Turn on (dangerous)'], kind: 'question', level: 3 }, T0 - DAY);
  const fake = fakeClient({ views });
  const run = (n) => act(['question', 'mine', `q-mine-${n}`], { client: fake.client, ...onWindows });

  for (const n of [3, 4]) {
    const r = await run(n);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, `Recorded question q-mine-${n} for the director.\n`, 'the first and second today offer nothing');
  }
  assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question']);

  const third = await run(5);
  assert.equal(third.code, 0, third.err);
  assert.equal(third.out, `Recorded question q-mine-5 for the director.\n${OFFERED}\n`);
  // The question first, then the setting it proposes, then the card that confirms that one event.
  assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question', 'setting', 'card']);
  everyWriteHandledFirst(fake.writes);
  const [setting, card] = fake.writes.slice(3);
  assert.deepEqual(setting.data, { key: settingKey(computer), value: 'unattended' });
  const words = UNATTENDED_CARD({ guardedReady: false });
  // A card event as the front desk's cards are: it asks it as it is, with no set line or reply code.
  assert.deepEqual(card.data.options, ['Keep asking', 'Turn on (dangerous)']);
  assert.deepEqual(card.data.descriptions, [`Recommended: ${words.options[0].says}`, words.options[1].says]);
  const { question: _q, options: _o, descriptions: _d, ...rest } = card.data;
  assert.deepEqual(rest, { header: 'Unattended', kind: 'question', level: 3, line: null, code: null });
  assert.doesNotThrow(() => makeEvent({ kind: 'card', data: card.data, now: () => new Date(T0) }));
  const shown = card.data.question;
  for (const said of [words.what, words.why, words.risk, words.meanwhile, 'To know more, just ask.']) {
    assert.ok(shown.split('\n').includes(said), said);
  }
  assert.ok(card.data.descriptions[0].startsWith('Recommended: '), 'the recommendation is on the option');
  assert.ok(!shown.includes('Use Guarded'));
  assert.deepEqual(shown.split('\n').slice(-2), [unattendedBuildsLine(setting.id, computer), 'To know more, just ask.'], 'the line names the setting event written');
  // A Turn on (dangerous) click on this card confirms that setting event, for this computer alone.
  const click = await earned({ project: P, question: shown, label: 'Turn on (dangerous)' });
  assert.equal(click?.made?.kind, 'confirmation');
  assert.equal(click.made.data.confirms, setting.id);
  assert.equal(click.made.data.line, unattendedBuildsLine(setting.id, computer));

  // Run again, and a fourth question that day: no second offer.
  assert.equal((await run(5)).out, 'Question q-mine-5 is recorded already.\n');
  assert.equal((await run(6)).out, 'Recorded question q-mine-6 for the director.\n');
  assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question', 'setting', 'card', 'question']);
}));

test('the Unattended card passes the card check and fits the card, with and without Use Guarded', () => withHome(async () => {
  const computer = computerId();
  const setting = recordInState('setting', { key: settingKey(computer), value: 'unattended' }, T0);
  const guarded = recordInState('setting', { key: settingKey(computer), value: 'guarded', words: GUARDED_SETTING_WORDS }, T0 + 1);
  for (const [guardedReady, readsHeld] of [[false, false], [true, false], [true, true]]) {
    const name = `guardedReady ${guardedReady}, readsHeld ${readsHeld}`;
    const words = UNATTENDED_CARD({ guardedReady, readsHeld });
    const data = unattendedCardData(words, setting.id, computer, guardedReady ? guarded : null);
    assert.deepEqual(cardProblems(data.question), [], name);
    assert.ok(data.question.length <= CARD.chars, `${name}: ${data.question.length} characters`);
    assert.equal(unattendedCardFault(data), null, name);
    assert.ok(data.question.includes(words.risk), 'the design\'s words on the risk, as they are');
    assert.deepEqual(data.options, words.options.map((o) => o.label));
    assert.equal(data.question.split('\n').includes(unattendedBuildsLine(setting.id, computer)), true, name);
    // No reply code answers it, so it says a click is needed.
    assert.ok(data.question.split('\n').includes('The Crew keeps asking; answer by a click only.'), name);
    assert.doesNotThrow(() => makeEvent({ kind: 'card', data, now: () => new Date(T0) }));
    // A Turn on (dangerous) click on it still confirms the Unattended setting event, with its line.
    const click = await earned({ project: P, question: data.question, label: 'Turn on (dangerous)' });
    assert.equal(click?.made?.data?.confirms, setting.id, name);
    assert.equal(click?.made?.data?.line, unattendedBuildsLine(setting.id, computer), name);
    if (!guardedReady) {
      assert.ok(!data.question.includes('Use Guarded'), name);
      assert.ok(!data.question.includes('Confirm setting'), name);
      continue;
    }
    // Use Guarded is recommended, says the network stays open and what the self-test found of
    // the keys folder, and its click confirms the Guarded event with no line.
    const use = words.options.find((o) => o.label === 'Use Guarded');
    assert.equal(words.recommend, 'guarded');
    assert.match(use.says, /network/);
    assert.match(use.says, readsHeld ? /keys folder shut/ : /keys folder open/);
    assert.equal(data.descriptions[2], `Recommended: ${use.says}`, name);
    assert.deepEqual(data.question.split('\n').slice(-2), [confirmLine(guarded), replyCodeLine(replyCode(confirmLine(guarded)))]);
    const used = await earned({ project: P, question: data.question, label: 'Use Guarded' });
    assert.equal(used?.made?.kind, 'confirmation', name);
    assert.equal(used.made.data.confirms, guarded.id);
    assert.equal(used.made.data.line, undefined, 'an ordinary confirmation');
  }
}));

test('an Unattended card past the card\'s length, or in a form the card check refuses, is found where it is written', () => withHome(async () => {
  const computer = computerId();
  const setting = recordInState('setting', { key: settingKey(computer), value: 'unattended' }, T0);
  const words = UNATTENDED_CARD({ guardedReady: false });
  const long = unattendedCardData({ ...words, what: `${words.what} ${'More words. '.repeat(120)}` }, setting.id, computer);
  assert.match(unattendedCardFault(long), new RegExp(`would pass ${CARD.chars} characters \\(it is ${long.question.length}\\)`));
  const blank = unattendedCardData({ ...words, meanwhile: '' }, setting.id, computer);
  assert.match(unattendedCardFault(blank), /^the card has an empty line/);
  assert.match(unattendedCardFault({}), /^the card lacks its "To know more, just ask\." line/);
}));

test('question writes no Unattended card that would pass the card\'s length, and says so', () => withHome(async () => {
  // Guarded ready here, so the card is at its longest, and event ids as long as an id may be: the
  // card's set line, which names the setting event, takes it past the card's length.
  const result = { at: new Date(T0 - 60 * 60 * 1000).toISOString(), lowStarts: true, writeHeld: true, keysReadHeld: false };
  fs.mkdirSync(path.dirname(selfTestFile(wheelhouseHome())), { recursive: true });
  fs.writeFileSync(selfTestFile(wheelhouseHome()), JSON.stringify(result));
  const { views } = await buildScene(3);
  const fake = fakeClient({ views });
  let n = 0;
  const makeId = () => { n += 1; return `e-${String(n).padStart(198, '0')}`; };
  const run = (k) => act(['question', 'mine', `q-mine-${k}`], { client: fake.client, makeId, ...onWindows });
  for (const k of [1, 2]) assert.equal((await run(k)).code, 0);
  const third = await run(3);
  assert.equal(third.code, 0, third.err);
  assert.match(third.out, new RegExp(`^Recorded question q-mine-3 for the director\\.\\nThe Unattended card wasn't written, so the Crew keeps asking: it would pass ${CARD.chars} characters \\(it is \\d+\\)\\.\\n$`));
  assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question', 'setting', 'setting'], 'no card');
}));

test('question offers Use Guarded where this computer\'s self-test passed, proposing both levels, once', () => withHome(async () => {
  const computer = computerId();
  const result = { at: new Date(T0 - 60 * 60 * 1000).toISOString(), lowStarts: true, writeHeld: true, keysReadHeld: false };
  fs.mkdirSync(path.dirname(selfTestFile(wheelhouseHome())), { recursive: true });
  fs.writeFileSync(selfTestFile(wheelhouseHome()), JSON.stringify(result));
  const { views } = await buildScene(4);
  const fake = fakeClient({ views });
  const run = (n) => act(['question', 'mine', `q-mine-${n}`], { client: fake.client, ...onWindows });
  for (const n of [1, 2, 3]) assert.equal((await run(n)).code, 0);
  assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question', 'setting', 'setting', 'card']);
  everyWriteHandledFirst(fake.writes);
  const [unattended, guarded, card] = fake.writes.slice(3);
  assert.deepEqual(unattended.data, { key: settingKey(computer), value: 'unattended' });
  assert.deepEqual(guarded.data, { key: settingKey(computer), value: 'guarded', words: GUARDED_SETTING_WORDS });
  assert.ok(card.data.question.includes(`Confirm setting ${guarded.id}: "${GUARDED_SETTING_WORDS}"`), 'the line reads as words');
  const words = UNATTENDED_CARD({ guardedReady: true, readsHeld: false });
  assert.deepEqual(card.data.options, ['Keep asking', 'Turn on (dangerous)', 'Use Guarded']);
  assert.equal(card.data.descriptions[2], `Recommended: ${words.options[2].says}`);
  assert.deepEqual(cardProblems(card.data.question), []);
  const lines = card.data.question.split('\n');
  assert.ok(lines.includes(unattendedBuildsLine(unattended.id, computer)));
  assert.ok(lines.includes(confirmLine({ kind: 'setting', id: guarded.id, data: guarded.data })));

  // The helper keeps the two events, and a click on Use Guarded confirms the Guarded one.
  const click = await earned({ project: P, question: card.data.question, label: 'Use Guarded' });
  assert.equal(click?.made?.data?.confirms, guarded.id);

  // A fourth question that day offers nothing more.
  assert.equal((await run(4)).out, 'Recorded question q-mine-4 for the director.\n');
  assert.equal(fake.writes.length, 7);
}));

test('a self-test over a day old, or one where a write got through, offers no Use Guarded', async () => {
  for (const result of [
    { at: new Date(T0 - 25 * 60 * 60 * 1000).toISOString(), lowStarts: true, writeHeld: true, keysReadHeld: true },
    { at: new Date(T0).toISOString(), lowStarts: true, writeHeld: false, keysReadHeld: true },
    { at: new Date(T0).toISOString(), lowStarts: false, writeHeld: true, keysReadHeld: true },
  ]) {
    await withHome(async () => {
      fs.mkdirSync(path.dirname(selfTestFile(wheelhouseHome())), { recursive: true });
      fs.writeFileSync(selfTestFile(wheelhouseHome()), JSON.stringify(result));
      const { views } = await buildScene(3);
      const fake = fakeClient({ views });
      for (const n of [1, 2, 3]) await act(['question', 'mine', `q-mine-${n}`], { client: fake.client, ...onWindows });
      assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question', 'setting', 'card'], JSON.stringify(result));
      assert.deepEqual(fake.writes.at(-1).data.options, ['Keep asking', 'Turn on (dangerous)']);
    });
  }
});

test('question offers no Unattended card off Windows, in a Locked project, at Unattended or for other questions', async () => {
  const cases = [
    ['off Windows', { platform: 'darwin', isLocked: () => false }, (v) => v],
    ['in a Locked project', { platform: 'win32', isLocked: () => true }, (v) => v],
    ['when Locked can\'t be read', { platform: 'win32', isLocked: () => { throw new Error('no'); } }, (v) => v],
    ['at Unattended', onWindows, (v, c) => unattendedOn(v, c)],
  ];
  for (const [name, deps, setUp] of cases) {
    await withHome(async () => {
      const { views } = await buildScene(3);
      const fake = fakeClient({ views: setUp(views, computerId()) });
      for (const n of [1, 2, 3]) {
        const r = await act(['question', 'mine', `q-mine-${n}`], { client: fake.client, ...deps });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.ok(!r.out.includes('Unattended'), name);
      }
      assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question'], name);
    });
  }
  // Questions that aren't build-command questions never count.
  await withHome(async () => {
    const checkout = await project();
    const views = emptyViews();
    views.work.mine = workView('mine', { lane: 'feature' });
    const wt = worktree(checkout, 'mine', { questions: [1, 2, 3].map((n) => ({ ...QUESTION, id: `q-mine-${n}` })) });
    views.features.mine = featureView('mine', { step: 'building', worktree: wt });
    const fake = fakeClient({ views });
    for (const n of [1, 2, 3]) assert.equal((await act(['question', 'mine', `q-mine-${n}`], { client: fake.client, ...onWindows })).code, 0);
    assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question']);
  });
});

test('an offer whose card wasn\'t written is finished on the next run, with the setting already written', () => withHome(async () => {
  const computer = computerId();
  const { views } = await buildScene(3, { yesterday: [] });
  const fake = fakeClient({ views });
  const write = fake.client.state.write;
  let failCard = true;
  fake.client.state.write = async (body) => {
    if (body.kind === 'card' && failCard) {
      failCard = false;
      return { ok: false, refused: 'the remote could not be reached' };
    }
    return write(body);
  };
  for (const n of [1, 2]) assert.equal((await act(['question', 'mine', `q-mine-${n}`], { client: fake.client, ...onWindows })).code, 0);
  const first = await act(['question', 'mine', 'q-mine-3'], { client: fake.client, ...onWindows });
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^Recorded question q-mine-3 for the director\.\nThe Unattended card wasn't offered: .*the remote could not be reached.*\n$/);
  assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question', 'setting']);

  const again = await act(['question', 'mine', 'q-mine-3'], { client: fake.client, ...onWindows });
  assert.equal(again.code, 0, again.err);
  assert.equal(again.out, `Question q-mine-3 is recorded already.\n${OFFERED}\n`);
  assert.deepEqual(fake.writes.map((w) => w.kind), ['question', 'question', 'question', 'setting', 'card']);
  const [setting, card] = fake.writes.slice(3);
  assert.equal(card.data.question.split('\n').at(-2), unattendedBuildsLine(setting.id, computer));
  assert.equal((await act(['question', 'mine', 'q-mine-3'], { client: fake.client, ...onWindows })).out, 'Question q-mine-3 is recorded already.\n');
  assert.equal(fake.writes.length, 5);
}));

test('extra-plan queues the plan as work of its own, with the parent\'s lane, visibility and document', () => withHome(async () => {
  const { views } = await questionScene();
  const fake = fakeClient({ views });
  const r = await act(['extra-plan', 'mine', 'q-mine-2'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data]), [['work', {
    id: 'mine-x2', title: 'Export as PDF too', lane: 'feature', visible: true, dependsOn: [], doc: { path: 'docs/specs/mine.md', hash: HASH }, parent: 'mine',
  }]]);
  everyWriteHandledFirst(fake.writes);
  assert.match(r.out, /^Queued mine-x2 \(feature\), an extra plan of mine: Export as PDF too\.$/m);
  assert.match(r.out, /^Its plan is docs\/plans\/pdf\.md in mine's worktree\. It needs the director's approval to start\.$/m);
  assert.equal((await act(['extra-plan', 'mine', 'q-mine-2'], { client: fake.client })).out, 'mine-x2 is queued already.\n');
  assert.equal(fake.writes.length, 1);
  refusedInOneLine(await act(['extra-plan', 'mine', 'q-mine-1'], { client: fake.client }));

  // A long work id still makes a short slug of its own, the same each time.
  const long = 'a'.repeat(38);
  assert.ok(extraPlanId(long, `q-${long}-12`).length <= 40);
  assert.equal(extraPlanId(long, `q-${long}-12`), extraPlanId(long, `q-${long}-12`));
  assert.notEqual(extraPlanId(long, `q-${long}-12`), extraPlanId(`${'a'.repeat(37)}b`, `q-${'a'.repeat(37)}b-12`));
}));

test('ask records the foreman\'s own question with an id the feature can never use', () => withHome(async () => {
  const { views } = await questionScene();
  const fake = fakeClient({ views });
  const argv = ['ask', 'mine', '--what', 'mine has made no progress for 20 minutes', '--why', 'It may be stuck on a prompt',
    '--option', 'wait=Leave it a while', '--option', 'stop=Close it', '--recommend', 'wait', '--level', '2'];
  const r = await act(argv, { client: fake.client });
  assert.equal(r.code, 0, r.err);
  const id = `q-mine-${FOREMAN_QUESTIONS + 1}`;
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data]), [['question', {
    id, work: 'mine', what: 'mine has made no progress for 20 minutes', why: 'It may be stuck on a prompt',
    options: [{ label: 'wait', says: 'Leave it a while' }, { label: 'stop', says: 'Close it' }], recommendation: 'wait', level: 2,
  }]]);
  everyWriteHandledFirst(fake.writes);
  assert.equal(r.out, `Asked the director: ${id}.\n`);
  assert.equal((await act(argv, { client: fake.client })).out, `The director was asked this already: ${id}.\n`);
  const other = await act([...argv.slice(0, 3), 'Another question', ...argv.slice(4)], { client: fake.client });
  assert.equal(other.out, `Asked the director: q-mine-${FOREMAN_QUESTIONS + 2}.\n`);

  for (const bad of [
    ['ask', 'mine', '--what', 'x', '--why', 'y', '--option', 'a=1', '--recommend', 'a', '--level', '2'],
    ['ask', 'mine', '--what', 'x', '--why', 'y', '--option', 'a=1', '--option', 'b=2', '--recommend', 'c', '--level', '2'],
    ['ask', 'mine', '--what', 'x', '--why', 'y', '--option', 'a=1', '--option', 'b=2', '--recommend', 'a', '--level', '5'],
    ['ask', 'nobody', '--what', 'x', '--why', 'y', '--option', 'a=1', '--option', 'b=2', '--recommend', 'a', '--level', '2'],
    // An option's words are printed whole by wake read: one line, single spaces, at most 300 characters.
    ['ask', 'mine', '--what', 'x', '--why', 'y', '--option', `a=act merge ${'m'.repeat(291)}`, '--option', 'b=waiting', '--recommend', 'a', '--level', '2'],
    ['ask', 'mine', '--what', 'x', '--why', 'y', '--option', 'a=act merge\nmine', '--option', 'b=waiting', '--recommend', 'a', '--level', '2'],
    ['ask', 'mine', '--what', 'x', '--why', 'y', '--option', 'a=act  merge mine', '--option', 'b=waiting', '--recommend', 'a', '--level', '2'],
    ['ask', 'mine', '--what', 'x', '--why', 'y', '--option', 'a=', '--option', 'b=waiting', '--recommend', 'a', '--level', '2'],
  ]) refusedInOneLine(await act(bad, { client: fake.client }));
  const long = await act(['ask', 'mine', '--what', 'x', '--why', 'y', '--option', `a=act merge ${'m'.repeat(291)}`,'--option', 'b=waiting', '--recommend', 'a', '--level', '2'], { client: fake.client });
  assert.match(long.err, /^--option "a" must say what it means on one line, with single spaces, in at most 300 characters\. Type it on one line, like this: act ask mine /m);
  // Exactly 300 is taken.
  const fits = await act(['ask', 'mine', '--what', 'x', '--why', 'y', '--option', `a=act merge ${'m'.repeat(290)}`, '--option', 'b=waiting', '--recommend', 'a', '--level', '2'], { client: fake.client });
  assert.equal(fits.code, 0, fits.err);
  assert.equal(fake.writes.at(-1).data.options[0].says.length, 300);
}));

test('ask refuses an option whose command has a placeholder, and a question whose options are all waiting', () => withHome(async () => {
  const { views } = await questionScene();
  const fake = fakeClient({ views });
  const base = ['ask', 'mine', '--what', 'x', '--why', 'y'];
  const end = ['--recommend', 'a', '--level', '2'];
  const placeholder = await act([...base, '--option', 'a=act start mine --goal … --done … --appetite-sessions … --appetite-tokens …', '--option', 'b=waiting', ...end], { client: fake.client });
  refusedInOneLine(placeholder);
  assert.match(placeholder.err, /^--option "a" has a placeholder .* instead of asking/);
  const dots = await act([...base, '--option', 'a=act start mine --appetite-sessions ... --appetite-tokens 1', '--option', 'b=waiting', ...end], { client: fake.client });
  assert.match(dots.err, /has a placeholder/);
  const allWaiting = await act([...base, '--option', 'a=waiting', '--option', 'b=waiting', ...end], { client: fake.client });
  refusedInOneLine(allWaiting);
  assert.match(allWaiting.err, /^Every option is "waiting"/);
  assert.deepEqual(fake.writes, []);
  // A real command with its values, beside waiting, is taken; so is prose that merely ends in dots.
  const ok = await act([...base, '--option', 'a=act start mine --goal \'g\' --done \'d\' --appetite-sessions 4 --appetite-tokens 1000000', '--option', 'b=waiting', ...end], { client: fake.client });
  assert.equal(ok.code, 0, ok.err);
}));

test('ask refuses a question the director\'s card could not carry, in the composer\'s words, and writes nothing', () => withHome(async () => {
  const { views } = await questionScene();
  const fake = fakeClient({ views });
  const options = (labels) => labels.flatMap((label, i) => ['--option', `${label}=${i === 0 ? 'act merge mine' : 'waiting'}`]);
  for (const [name, rest, why] of [
    ['five options', [...options(['a', 'b', 'c', 'd', 'e']), '--recommend', 'a'], /at most 4/],
    ['a put-off label', [...options(['a', 'Show me']), '--recommend', 'a'], /Show me/],
  ]) {
    const r = await act(['ask', 'mine', '--what', 'x', '--why', 'y', ...rest, '--level', '2'], { client: fake.client });
    refusedInOneLine(r);
    assert.match(r.err, why, name);
    assert.match(r.err, /can't be put to the director as a card/, name);
  }
  const long = await act(['ask', 'mine', '--what', 'w'.repeat(1200), '--why', 'y', ...options(['a', 'b']), '--recommend', 'a', '--level', '2'], { client: fake.client });
  refusedInOneLine(long);
  assert.match(long.err, /1200 characters/);
  assert.deepEqual(fake.writes, []);
}));

// --- amend ---

// The director's signed amend click, and the amendment it names, in the state clone.
function recordAmend(work, change, hash, at) {
  try {
    enrol({ ...makeSigningKey(), enrolledAt: '2026-10-18T00:00:00.000Z' });
  } catch (error) {
    if (!/already exists/.test(error.message)) throw error; // made by an earlier call
  }
  const put = (event) => {
    const file = path.join(stateDir(P), eventPath(event));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(event));
  };
  put(makeEvent({ kind: 'amendment', data: { work, change, hash }, now: () => new Date(at - 1000) }));
  put(makeEvent({ kind: 'action', data: { action: 'amend', question: 'Change it?', label: `Change the approved ${work} to this, ${hash.slice(0, 12)}`, work, hash }, now: () => new Date(at) }));
}

test('amend refuses work whose feature is closed or whose builder has finished, and writes nothing', () => withHome(async () => {
  for (const finish of ['closed', 'done']) {
    const checkout = await project();
    const views = emptyViews();
    views.work.mine = workView('mine');
    const wt = worktree(checkout, 'mine');
    if (finish === 'done') fs.writeFileSync(featurePaths(wt).status, JSON.stringify({ v: 1, work: 'mine', lane: 'small', phase: 'done', task: null, fixRound: null, waitingOn: null, head: 'a'.repeat(40), pr: null, slice: null, tokens: null, updatedAt: '2026-11-05T18:32:29.284Z' }));
    views.features.mine = featureView('mine', { step: finish === 'closed' ? 'closed' : 'building', worktree: wt, branch: 'feature/mine', plan: 'p.md', files: ['a.js'] });
    recordAmend('mine', 'Add a --json flag to list', 'c'.repeat(64), T0 - 60000);
    const fake = fakeClient({ views });
    const r = await act(['amend', 'mine', 'c'.repeat(64)], { client: fake.client });
    assert.notEqual(r.code, 0, finish);
    assert.match(r.err, /has finished|is closed/, finish);
    assert.equal(fake.writes.length, 0, finish);
  }
}));

test('amend records the amended brief\'s hash before it writes the brief, at the feature\'s own step', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine');
  const before = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  views.features.mine = featureView('mine', { step: 'building', worktree: wt, branch: 'feature/mine', plan: 'p.md', files: ['a.js'] });
  // The brief the foreman recorded at start; the go-ahead after it carries none (R85).
  recordInState('feature', { work: 'mine', step: 'started', worktree: wt, brief: briefHash(before) }, T0 - 120000);
  recordInState('feature', { work: 'mine', step: 'building', worktree: wt }, T0 - 90000);
  recordAmend('mine', 'Make the export CSV, not Excel', 'b'.repeat(64), T0 - 60000);
  const fake = fakeClient({ views });
  const fileAtWrite = [];
  const write = fake.client.state.write;
  fake.client.state.write = async (body) => {
    fileAtWrite.push(fs.readFileSync(featurePaths(wt).brief, 'utf8'));
    return write(body);
  };
  const r = await act(['amend', 'mine', 'b'.repeat(64)], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  const after = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  assert.equal(parseBrief(after).fields.version, 2);
  assert.match(after, /^- 19 October 2026 \(version 2\): Make the export CSV, not Excel$/m);
  assert.deepEqual(fake.writes.map((w) => w.data), [{
    work: 'mine', step: 'building', worktree: wt, branch: 'feature/mine', plan: 'p.md', files: ['a.js'], brief: briefHash(after),
  }]);
  assert.deepEqual(fileAtWrite, [before], 'the hash was recorded while the file still held the brief before');
  everyWriteHandledFirst(fake.writes);
  assert.equal(r.out, `Amended mine's brief to version 2 (${briefHash(after).slice(0, 12)}); its session is woken with brief-changed.\n`);

  const again = await act(['amend', 'mine', 'b'.repeat(64)], { client: fake.client });
  assert.equal(again.out, 'mine\'s brief has this amendment already.\n');
  assert.equal(fake.writes.length, 1);
  assert.equal(fs.readFileSync(featurePaths(wt).brief, 'utf8'), after);

  // Stopped after the hash was recorded and before the file was written: the repeat writes the file only.
  fs.writeFileSync(featurePaths(wt).brief, before);
  const midway = await act(['amend', 'mine', 'b'.repeat(64)], { client: fake.client });
  assert.equal(midway.code, 0, midway.err);
  assert.equal(fake.writes.length, 1);
  assert.equal(fs.readFileSync(featurePaths(wt).brief, 'utf8'), after);
}));

test('amend refuses a brief the session changed, records nothing and leaves the file', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine');
  const recorded = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  recordInState('feature', { work: 'mine', step: 'started', worktree: wt, brief: briefHash(recorded) }, T0 - 120000);
  recordAmend('mine', 'Make the export CSV, not Excel', 'b'.repeat(64), T0 - 60000);
  // The session rewrote its own brief, even putting the change in itself.
  const changed = recorded.replace('The goal.', 'A goal of the session\'s own.');
  for (const text of [changed, amendBrief(changed, { change: 'Make the export CSV, not Excel', now: new Date(T0 - 60000) })]) {
    fs.writeFileSync(featurePaths(wt).brief, text);
    const fake = fakeClient({ views: structuredClone(views) });
    const r = await act(['amend', 'mine', 'b'.repeat(64)], { client: fake.client });
    refusedInOneLine(r);
    assert.match(r.err, /mine's brief isn't the one recorded, so it was not amended: ask the director/);
    assert.equal(fake.writes.length, 0);
    assert.equal(fs.readFileSync(featurePaths(wt).brief, 'utf8'), text);
  }
}));

test('two amendments that land together are each applied, by hash, in order (I4)', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine');
  const before = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  views.features.mine = featureView('mine', { step: 'building', worktree: wt, branch: 'feature/mine' });
  recordInState('feature', { work: 'mine', step: 'started', worktree: wt, brief: briefHash(before) }, T0 - 120000);
  recordAmend('mine', 'Make the export CSV, not Excel', 'b'.repeat(64), T0 - 60000);
  recordAmend('mine', 'Add a header row', 'c'.repeat(64), T0 - 50000);
  const fake = fakeClient({ views });
  // The wake lists both; each is run as it names it.
  assert.equal((await act(['amend', 'mine', 'b'.repeat(64)], { client: fake.client })).code, 0);
  const second = await act(['amend', 'mine', 'c'.repeat(64)], { client: fake.client });
  assert.equal(second.code, 0, second.err);
  const after = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  assert.equal(parseBrief(after).fields.version, 3);
  assert.match(after, /^- 19 October 2026 \(version 3\): Add a header row\n- 19 October 2026 \(version 2\): Make the export CSV, not Excel$/m);
  assert.deepEqual(fake.writes.map((w) => w.data.brief), [briefHash(amendBrief(before, { change: 'Make the export CSV, not Excel', now: new Date(T0 - 60000) })), briefHash(after)]);
  // Run again, in either order, each says it is there already.
  for (const h of ['b', 'c']) assert.equal((await act(['amend', 'mine', h.repeat(64)], { client: fake.client })).out, 'mine\'s brief has this amendment already.\n');
  assert.equal(fake.writes.length, 2);
}));

test('an amendment of work not yet started needs nothing: the start reads the amended document (M5)', () => withHome(async () => {
  await project();
  const views = emptyViews();
  views.work.later = workView('later');
  recordAmend('later', 'Make the export CSV, not Excel', 'b'.repeat(64), T0 - 60000);
  const fake = fakeClient({ views });
  const r = await act(['amend', 'later', 'b'.repeat(64)], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'later has not started. Nothing to do: the start reads the amended document.\n');
  assert.equal(fake.writes.length, 0);
}));

test('an amendment that says to pause pauses the feature, and one that says to resume resumes it; none refuses', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine');
  views.features.mine = featureView('mine', { step: 'building', worktree: wt, plan: 'p.md', files: [] });
  const fake = fakeClient({ views });
  refusedInOneLine(await act(['amend', 'mine'], { client: fake.client }));
  const none = await act(['amend', 'mine', 'c'.repeat(64)], { client: fake.client });
  refusedInOneLine(none);
  assert.match(none.err, /There is no amendment cccccccccccc of mine the director has approved/);

  recordAmend('mine', 'Pause it until the pricing is settled', 'c'.repeat(64), T0 - 60000);
  const brief = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  const r = await act(['amend', 'mine', 'c'.repeat(64)], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'The amendment says to pause: paused mine.\n');
  assert.deepEqual(fake.writes.map((w) => w.data.step), ['paused']);
  assert.equal(fake.writes[0].data.pausedFor, 'director');
  assert.equal(fs.readFileSync(featurePaths(wt).brief, 'utf8'), brief, 'the brief is not changed');
  refusedInOneLine(await act(['resume', 'mine'], { client: fake.client }));

  recordAmend('mine', 'Resume it', 'd'.repeat(64), T0 - 30000);
  const resumed = await act(['amend', 'mine', 'd'.repeat(64)], { client: fake.client });
  assert.equal(resumed.out, 'The amendment says to resume: mine may build: recorded building, so its session is woken with build.\n');
  assert.deepEqual(fake.writes.map((w) => w.data.step), ['paused', 'building']);
}));

// --- merge and close ---

test('merge brings the pull request up to date, then merges it, or waits for CI on the new head; a refusal is one line for the director, never tried again', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/a.md' } });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  const kept = () => JSON.parse(fs.readFileSync(featurePaths(wt).pr, 'utf8'));

  const refused = fakeClient({ views });
  const r = await act(['merge', 'mine'], { client: refused.client });
  refusedInOneLine(r);
  assert.match(r.err.trim(), /^Pull request #12 for mine couldn't be brought up to date: unknown request\. Ask the director, with --about merge; don't try again\.$/);
  assert.deepEqual(refused.calls.map(([name]) => name), ['prState', 'updateBranch']);
  assert.deepEqual(kept(), { pr: 12, plan: 'docs/plans/a.md' });

  // Brought up to date: a new head, so the merge waits for CI on it, and the next merge-ready wakes the foreman.
  const behind = fakeClient({ views, answers: { updateBranch: { ok: true, updated: true, head: 'd'.repeat(40) } } });
  const brought = await act(['merge', 'mine'], { client: behind.client });
  assert.equal(brought.code, 0, brought.err);
  assert.equal(brought.out, 'Brought pull request #12 for mine up to date at dddddddddddd; the merge waits for CI on that commit, and the next merge-ready wakes the Bosun.\n');
  assert.deepEqual(behind.calls.map(([name]) => name), ['prState', 'updateBranch']);
  assert.deepEqual(kept(), { pr: 12, plan: 'docs/plans/a.md' });

  const current = { ok: true, updated: false, head: 'b'.repeat(40) };
  const gate = fakeClient({ views, answers: { updateBranch: current, merge: { ok: false, refused: 'no signed CLEAN review on the head commit' } } });
  const no = await act(['merge', 'mine'], { client: gate.client });
  refusedInOneLine(no);
  assert.match(no.err.trim(), /^Pull request #12 for mine was not merged: no signed CLEAN review on the head commit\. Ask the director, with --about merge; don't try again\.$/);
  assert.equal(kept().merged, undefined);

  const ok = fakeClient({ views, answers: { updateBranch: current } });
  const merged = await act(['merge', 'mine'], { client: ok.client });
  assert.equal(merged.code, 0, merged.err);
  assert.equal(merged.out, 'Merged pull request #12 for mine at cccccccccccc; its status reads planning.\n');
  assert.deepEqual(ok.calls.map(([name, body]) => [name, body]), [['prState', { project: P, number: 12 }], ['updateBranch', { project: P, number: 12 }], ['merge', { project: P, number: 12 }]]);
  // pr.json marks the merge, so the status moves on (R88).
  assert.deepEqual(kept(), { pr: 12, plan: 'docs/plans/a.md', merged: true });

  // Merged already (a stop after the merge, before pr.json was marked): it is marked now.
  fs.writeFileSync(featurePaths(wt).pr, JSON.stringify({ pr: 12, plan: 'docs/plans/a.md' }));
  const done = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'merged' } } } });
  assert.equal((await act(['merge', 'mine'], { client: done.client })).out, 'Pull request #12 for mine is merged already; its status reads planning.\n');
  assert.deepEqual(kept(), { pr: 12, plan: 'docs/plans/a.md', merged: true });

  views.features.nopr = featureView('nopr', { step: 'building', worktree: worktree(checkout, 'nopr') });
  refusedInOneLine(await act(['merge', 'nopr'], { client: ok.client }));
}));

test('at Thorough, work in a critical area goes to the gate only once two reviewers have each reported CLEAN on its head', () => withHome(async () => {
  const checkout = await project({ git: true });
  const { computer, publicKey } = makeSigningKey();
  enrol({ computer, publicKey, enrolledAt: '2026-10-19T00:00:00.000Z' });
  const head = 'b'.repeat(40);
  const scene = (level, files, at = head) => {
    const views = emptyViews();
    views.work.mine = workView('mine');
    views.features.mine = featureView('mine', { step: 'building', worktree: worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/a.md' } }), files });
    views.settings = { efficiency: { key: 'efficiency', value: level } };
    return fakeClient({
      views,
      cfg: config({ criticalAreas: [{ name: 'payments', paths: ['src/pay/**'], checks: [] }], tiers: { pins: { mostCapable: 'model-top', midSized: 'model-mid' } } }),
      answers: { updateBranch: { ok: true, updated: false, head: at } },
    });
  };
  const review = (n, verdict = 'CLEAN', commit = head) => recordInState('review', { pr: 12, commit, verdict, findings: 0 }, T0 - 60000 + n);

  // Balanced: one review is the gate's to weigh, as always.
  const balanced = scene('balanced', ['src/pay/a.js']);
  assert.equal((await act(['merge', 'mine'], { client: balanced.client })).code, 0);
  assert.deepEqual(balanced.calls.map(([name]) => name), ['prState', 'updateBranch', 'merge']);

  // Thorough, a critical area, one CLEAN review: it waits, and the gate isn't asked.
  review(1);
  review(2, 'FINDINGS');
  review(3, 'CLEAN', 'c'.repeat(40));
  const one = scene('thorough', ['src/pay/a.js']);
  const waits = await act(['merge', 'mine'], { client: one.client });
  assert.equal(waits.code, 0, waits.err);
  assert.equal(waits.out, "Pull request #12 for mine is in a critical area, and at Thorough it merges only once two fresh Lookouts have each reported CLEAN on bbbbbbbbbbbb: 1 so far. It waits for the feature session's second Lookout; nothing to do.\n");
  assert.deepEqual(one.calls.map(([name]) => name), ['prState', 'updateBranch']);

  // Outside the critical areas, as its plan and git both say, one review is the gate's to weigh.
  const main = String((await runProgram('git', ['rev-parse', 'HEAD'], { cwd: checkout })).stdout).trim();
  const elsewhere = scene('thorough', ['src/other.js'], main);
  assert.equal((await act(['merge', 'mine'], { client: elsewhere.client })).code, 0);
  assert.deepEqual(elsewhere.calls.map(([name]) => name), ['prState', 'updateBranch', 'merge']);
  // A head git doesn't know can't be told apart: it counts as in a critical area.
  const unknown = scene('thorough', ['src/other.js']);
  const unsure = (await act(['merge', 'mine'], { client: unknown.client })).out;
  assert.match(unsure, /in a critical area.*: 1 so far/);
  assert.match(unsure, /because git couldn't say which files it changes/);
  assert.doesNotMatch(unsure, /nothing to do/);

  // With no pins Thorough can't run: Balanced, so one review is the gate's to weigh.
  const flat = scene('thorough', ['src/pay/a.js']);
  const flatClient = { ...flat.client, config: async () => ({ ok: true, config: config({ criticalAreas: [{ name: 'payments', paths: ['src/pay/**'], checks: [] }] }) }) };
  assert.equal((await act(['merge', 'mine'], { client: flatClient })).code, 0);
  assert.deepEqual(flat.calls.map(([name]) => name), ['prState', 'updateBranch', 'merge']);

  // A record kept twice in the state (sent again) never counts as two: here review 1 is the only one counted.
  const first = review(5);
  const copy = path.join(stateDir(P), eventPath(first).replace(/\.json$/, '-again.json'));
  fs.writeFileSync(copy, JSON.stringify(first));
  const sentAgain = scene('thorough', ['src/pay/a.js']);
  assert.match((await act(['merge', 'mine'], { client: sentAgain.client })).out, /: 1 so far/);
  fs.rmSync(copy);

  // A second reviewer's CLEAN record on the head, with the same data as the first: it goes to the gate.
  review(4);
  const two = scene('thorough', ['src/pay/a.js']);
  const merged = await act(['merge', 'mine'], { client: two.client });
  assert.equal(merged.code, 0, merged.err);
  assert.deepEqual(two.calls.map(([name]) => name), ['prState', 'updateBranch', 'merge']);
}));

test('at Thorough, work waits for one review, as the gate requires', () => withHome(async () => {
  const checkout = await project({ git: true });
  const { computer, publicKey } = makeSigningKey();
  enrol({ computer, publicKey, enrolledAt: '2026-10-19T00:00:00.000Z' });
  const head = 'b'.repeat(40);
  const views = emptyViews();
  views.work.mine = workView('mine');
  views.features.mine = featureView('mine', { step: 'building', worktree: worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/a.md' } }), files: ['src/pay/a.js'] });
  views.settings = { efficiency: { key: 'efficiency', value: 'thorough' } };
  recordInState('review', { pr: 12, commit: head, verdict: 'CLEAN', findings: 0 }, T0 - 60000);
  const cfg = (agent) => config({ ...(agent ? { agents: { [computerId()]: agent } } : {}), criticalAreas: [{ name: 'payments', paths: ['src/pay/**'], checks: [] }], tiers: { pins: { mostCapable: 'model-top', midSized: 'model-mid' } } });
  const answers = { updateBranch: { ok: true, updated: false, head } };
  const claude = fakeClient({ views, cfg: cfg(), answers });
  assert.match((await act(['merge', 'mine'], { client: claude.client })).out, /: 1 so far/);
  assert.deepEqual(claude.calls.map(([name]) => name), ['prState', 'updateBranch']);
}));

test('at Thorough, a project with no critical areas merges as before', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  views.features.mine = featureView('mine', { step: 'building', worktree: worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/a.md' } }), files: ['src/pay/a.js'] });
  views.settings = { efficiency: { key: 'efficiency', value: 'thorough' } };
  const fake = fakeClient({ views, cfg: config({ tiers: { pins: { mostCapable: 'model-top', midSized: 'model-mid' } } }), answers: { updateBranch: { ok: true, updated: false, head: 'b'.repeat(40) } } });
  assert.equal((await act(['merge', 'mine'], { client: fake.client })).code, 0);
  assert.deepEqual(fake.calls.map(([name]) => name), ['prState', 'updateBranch', 'merge']);
}));

test('a merged pins-only release records its briefing line once, as the merge\'s words for users (F73)', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { pr: { pr: 12 } });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  const current = { ok: true, updated: false, head: 'c'.repeat(40) };
  const merges = (writes) => writes.filter((w) => w.kind === 'merge').map((w) => w.data);
  const line = briefingLine('v1.4.0');
  const release = { ok: true, merged: true, sha: 'c'.repeat(40), guardrailPaths: ['.claude/settings.json'], criticalAreas: [], release: { kind: 'pins-only', ref: 'v1.4.0', sha: 'a'.repeat(40) }, briefing: line };

  // Without a briefing line, a merge records nothing for the briefing.
  const plain = fakeClient({ views, answers: { updateBranch: current } });
  assert.equal((await act(['merge', 'mine'], { client: plain.client })).code, 0);
  assert.deepEqual(merges(plain.writes), []);

  fs.writeFileSync(featurePaths(wt).pr, JSON.stringify({ pr: 12 }));
  const first = fakeClient({ views, answers: { updateBranch: current, merge: release } });
  const r = await act(['merge', 'mine'], { client: first.client });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^Merged pull request #12 for mine at cccccccccccc; its status reads [\w-]+\.\n$/);
  assert.deepEqual(merges(first.writes), [{ pr: 12, commit: 'c'.repeat(40), forUsers: line }]);
  everyWriteHandledFirst(first.writes);

  // A retry after it merged finds the pull request merged, and records nothing more.
  const retry = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'merged' } } } });
  assert.equal((await act(['merge', 'mine'], { client: retry.client })).code, 0);
  assert.deepEqual(retry.writes, []);
  // Nor does one the host answers with the line again: the record is found.
  fs.writeFileSync(featurePaths(wt).pr, JSON.stringify({ pr: 12 }));
  const again = fakeClient({ views, answers: { updateBranch: current, merge: release } });
  assert.equal((await act(['merge', 'mine'], { client: again.client })).code, 0);
  assert.deepEqual(merges(again.writes), []);
}));

test('merge goes through for closed work whose own pull request is still open, only when close would have called it merged', () => withHome(async () => {
  const checkout = await project();
  const current = { ok: true, updated: false, head: 'b'.repeat(40) };
  const merged = { ok: true, sha: 'c'.repeat(40) };
  const setup = ({ pr = { pr: 12, plan: 'docs/plans/p.md' }, report = reportText('mine'), reportPr = 12, outcome = 'closed' } = {}) => {
    const views = emptyViews();
    views.work.mine = workView('mine', { lane: 'feature' });
    const wt = worktree(checkout, 'mine', { pr, report });
    views.features.mine = featureView('mine', { step: 'closed', worktree: wt, branch: 'feature/mine', plan: 'docs/plans/p.md' });
    views.reports.mine = { data: { work: 'mine', outcome, summary: 'Shipped.', rulings: [], pr: reportPr } };
    return { views, wt };
  };
  const answers = (state, over = {}) => ({ prState: { ok: true, result: { state } }, updateBranch: current, merge: merged, ...over });

  const ok = setup();
  const fake = fakeClient({ views: ok.views, answers: answers('open') });
  const r = await act(['merge', 'mine'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.ok(fake.calls.some(([name]) => name === 'merge'));
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data.outcome]), [['report', 'merged']]);
  assert.equal(JSON.parse(fs.readFileSync(featurePaths(ok.wt).pr, 'utf8')).merged, true);

  // Each of these is a close that would not have recorded the work as merged, or a pull request the report doesn't name.
  const cases = {
    'a report naming another pull request': () => setup({ reportPr: 99 }),
    'a report that says partial': () => setup({ report: reportText('mine', { status: 'partial' }) }),
    'a pull request for another plan': () => setup({ pr: { pr: 12, plan: 'docs/plans/other.md' } }),
    'a report already settled': () => setup({ outcome: 'blocked' }),
  };
  for (const [what, c] of Object.entries(cases)) {
    const f = fakeClient({ views: c().views, answers: answers('open') });
    const refused = await act(['merge', 'mine'], { client: f.client });
    assert.notEqual(refused.code, 0, what);
    assert.match(refused.err, /mine is closed: ask the director/, what);
    assert.equal(f.writes.length, 0, what);
    assert.equal(f.calls.some(([name]) => name === 'merge'), false, what);
  }
  // A pull request the host shows closed has nothing to merge.
  const gone = fakeClient({ views: setup().views, answers: answers('closed') });
  assert.match((await act(['merge', 'mine'], { client: gone.client })).err, /mine is closed/);
  // Merged on the host but not through act merge: the director's call.
  const outside = fakeClient({ views: setup().views, answers: answers('merged') });
  const out = await act(['merge', 'mine'], { client: outside.client });
  assert.match(out.err, /merged, but not through act merge: ask the director/);
  assert.equal(outside.writes.length, 0);
  // Merged through act merge (pr.json marks it) but the report not yet settled: it is settled.
  const marked = setup({ pr: { pr: 12, plan: 'docs/plans/p.md', merged: true } });
  const again = fakeClient({ views: marked.views, answers: answers('merged') });
  assert.equal((await act(['merge', 'mine'], { client: again.client })).code, 0);
  assert.deepEqual(again.writes.map((w) => w.data.outcome), ['merged']);
}));

test('a report that fails to settle after the host merge is settled on the retry, which the pr.json mark lets through', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature' });
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/p.md' }, report: reportText('mine') });
  views.features.mine = featureView('mine', { step: 'closed', worktree: wt, plan: 'docs/plans/p.md' });
  views.reports.mine = { data: { work: 'mine', outcome: 'closed', summary: 'Shipped.', rulings: [], pr: 12 } };
  const answers = { prState: { ok: true, result: { state: 'open' } }, updateBranch: { ok: true, updated: false, head: 'b'.repeat(40) }, merge: { ok: true, sha: 'c'.repeat(40) } };
  const fake = fakeClient({ views, answers });
  const write = fake.client.state.write;
  let failing = true;
  fake.client.state.write = async (a) => { if (failing && a.kind === 'report') return { ok: false, refused: 'down' }; return write(a); };
  const first = await act(['merge', 'mine'], { client: fake.client });
  assert.notEqual(first.code, 0);
  assert.equal(JSON.parse(fs.readFileSync(featurePaths(wt).pr, 'utf8')).merged, true, 'the mark is written before the settle');
  // The host has merged it by now; the retry settles the report.
  failing = false;
  answers.prState = { ok: true, result: { state: 'merged' } };
  const retry = await act(['merge', 'mine'], { client: fake.client });
  assert.equal(retry.code, 0, retry.err);
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data.outcome]), [['report', 'merged']]);
}));

test('a report already settled by someone else is not written again', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature' });
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/p.md' }, report: reportText('mine') });
  views.features.mine = featureView('mine', { step: 'closed', worktree: wt, plan: 'docs/plans/p.md' });
  views.reports.mine = { data: { work: 'mine', outcome: 'closed', summary: 'Shipped.', rulings: [], pr: 12 } };
  const fake = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'open' } }, updateBranch: { ok: true, updated: false, head: 'b'.repeat(40) }, merge: { ok: true, sha: 'c'.repeat(40) } } });
  // The views as they are when the merge ends say the report is merged already.
  const first = fake.client.state.views;
  let reads = 0;
  fake.client.state.views = async (...a) => { const got = await first(...a); if (reads++ > 0) got.views.reports.mine.data.outcome = 'merged'; return got; };
  const r = await act(['merge', 'mine'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.equal(fake.writes.length, 0);
}));

test('a merge that waits only for the director\'s click records what it waits for, once, and asks nothing (R117)', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { pr: { pr: 12 } });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  const head = 'b'.repeat(40);
  const current = { ok: true, updated: false, head };
  const asks = (writes) => writes.filter((w) => w.kind === 'gate-asks');

  // The gate lacks only the director's approval of the head.
  const approval = { ok: false, refused: 'no approval of bbbbbbb', reasons: ['no approval of bbbbbbb'], needs: { approval: { pr: 12, commit: head } } };
  const waiting = 'Pull request #12 for mine waits for the director\'s click on #12 at bbbbbbbbbbbb: their approval of that commit. Nothing to do.\n';
  const first = fakeClient({ views, answers: { updateBranch: current, merge: approval } });
  const r = await act(['merge', 'mine'], { client: first.client });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, waiting);
  assert.deepEqual(asks(first.writes).map((w) => w.data), [{ work: 'mine', pr: 12, ask: 'approval', sha: head }]);
  everyWriteHandledFirst(first.writes);
  // Again, on a later wake: the record is found, and nothing more is written.
  const again = fakeClient({ views, answers: { updateBranch: current, merge: approval } });
  assert.equal((await act(['merge', 'mine'], { client: again.client })).out, waiting);
  assert.deepEqual(again.writes, []);

  // A release that is not pins-only lacks only the approval too: why it needs one is its own
  // field, not a second reason (R148), so the merge waits for the click.
  const releaseLine = 'release pull request, so it needs the director\'s approval: the tag is not at the commit the pull request names';
  const releaseHead = 'a'.repeat(40);
  const release = {
    ok: false, refused: `${releaseLine}; no approval of aaaaaaa`, reasons: ['no approval of aaaaaaa'], releaseApproval: releaseLine,
    needs: { approval: { pr: 12, commit: releaseHead } }, guardrailPaths: ['.claude/settings.json'], criticalAreas: [],
  };
  const releaseWork = fakeClient({ views, answers: { updateBranch: { ok: true, updated: false, head: releaseHead }, merge: release } });
  const forRelease = await act(['merge', 'mine'], { client: releaseWork.client });
  assert.equal(forRelease.code, 0, forRelease.err);
  assert.equal(forRelease.out, 'Pull request #12 for mine waits for the director\'s click on #12 at aaaaaaaaaaaa: their approval of that commit. Nothing to do.\n');
  assert.deepEqual(asks(releaseWork.writes).map((w) => w.data), [{ work: 'mine', pr: 12, ask: 'approval', sha: releaseHead }]);

  // Anything else unmet besides is still put to the director.
  const more = { ...approval, refused: 'CI has not passed on bbbbbbb; no approval of bbbbbbb', reasons: ['CI has not passed on bbbbbbb', 'no approval of bbbbbbb'] };
  const mixed = fakeClient({ views, answers: { updateBranch: current, merge: more } });
  const asked = await act(['merge', 'mine'], { client: mixed.client });
  refusedInOneLine(asked);
  assert.match(asked.err, /Ask the director, with --about merge; don't try again\.$/m);
  assert.deepEqual(mixed.writes, []);
  // One reason with no need named is put to the director too.
  const plain = fakeClient({ views, answers: { updateBranch: current, merge: { ok: false, refused: 'CI has not passed on bbbbbbb', reasons: ['CI has not passed on bbbbbbb'] } } });
  const told = await act(['merge', 'mine'], { client: plain.client });
  refusedInOneLine(told);
  assert.match(told.err, /^Pull request #12 for mine was not merged: CI has not passed on bbbbbbb\. Ask the director, with --about merge; don't try again\.$/m);
  // A need that names another commit than one in full is not waited on either.
  const odd = fakeClient({ views, answers: { updateBranch: current, merge: { ...approval, needs: { approval: { pr: 12, commit: 'b'.repeat(12) } } } } });
  refusedInOneLine(await act(['merge', 'mine'], { client: odd.client }));
  assert.deepEqual(odd.writes, []);

  // Bringing it up to date waits for the director's CI push of that exact merge commit.
  const merge = 'e'.repeat(40);
  const ci = { ok: false, refused: 'the branch changes a CI file, so it needs the director\'s click on its card', ciPush: { branch: 'feature/mine', sha: merge } };
  const ciWaiting = 'Pull request #12 for mine waits for the director\'s click on #12 at eeeeeeeeeeee: their push of feature/mine, which changes a CI file. Nothing to do.\n';
  const pushing = fakeClient({ views, answers: { updateBranch: ci } });
  const p = await act(['merge', 'mine'], { client: pushing.client });
  assert.equal(p.code, 0, p.err);
  assert.equal(p.out, ciWaiting);
  assert.deepEqual(pushing.calls.map(([name]) => name), ['prState', 'updateBranch']);
  // It names the head the update was made from, as the host gave it, so the front desk can tell whether it was pushed (ruling F78).
  assert.deepEqual(asks(pushing.writes).map((w) => w.data), [{ work: 'mine', pr: 12, ask: 'ci-push', sha: merge, branch: 'feature/mine', from: head }]);
  const pushAgain = fakeClient({ views, answers: { updateBranch: ci } });
  assert.equal((await act(['merge', 'mine'], { client: pushAgain.client })).out, ciWaiting);
  assert.deepEqual(pushAgain.writes, []);
  // A head the host gave in no full form is not named.
  const otherMerge = 'd'.repeat(40);
  const unread = fakeClient({ views, answers: { updateBranch: { ...ci, ciPush: { branch: 'feature/mine', sha: otherMerge } }, prState: { ok: true, result: { state: 'open', headSha: 'b'.repeat(12) } } } });
  await act(['merge', 'mine'], { client: unread.client });
  assert.deepEqual(asks(unread.writes).map((w) => w.data), [{ work: 'mine', pr: 12, ask: 'ci-push', sha: otherMerge, branch: 'feature/mine' }]);
  // The approval asked for earlier is another click: a new head's approval is recorded too.
  const later = 'f'.repeat(40);
  const next = fakeClient({ views, answers: { updateBranch: { ok: true, updated: false, head: later }, merge: { ...approval, needs: { approval: { pr: 12, commit: later } } } } });
  await act(['merge', 'mine'], { client: next.client });
  assert.deepEqual(asks(next.writes).map((w) => w.data.sha), [later]);
}));

test('close is refused for work with an open pull request and no report, and writes nothing', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, merged: false } });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt, branch: 'feature/mine' });
  const fake = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'open' } } } });
  const r = await act(['close', 'mine'], { client: fake.client });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /report/);
  assert.equal(fake.writes.length, 0);
}));

test('close records the report with every ruling, then closes the feature and forgets its session', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const rulings = ['Ruling: dates show as day month year', 'Ruling: the export streams'];
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, merged: true }, rulings, report: reportText('mine', { pr: 99, rulings }) });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt, branch: 'feature/mine' });
  fs.mkdirSync(path.dirname(sessionFile(P, 'mine')), { recursive: true });
  fs.writeFileSync(sessionFile(P, 'mine'), '{}');
  const fake = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'merged' } } } });
  const r = await act(['close', 'mine'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  // The pull request is pr.json's, never the one the report names.
  assert.deepEqual(fake.calls, [['prState', { project: P, number: 12 }]]);
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data]), [
    ['report', { work: 'mine', outcome: 'merged', summary: 'Shipped the export. Tests pass.', rulings, pr: 12 }],
    ['feature', { work: 'mine', step: 'closed', worktree: wt, branch: 'feature/mine' }],
  ]);
  everyWriteHandledFirst(fake.writes);
  assert.equal(fs.existsSync(sessionFile(P, 'mine')), false);
  assert.ok(fs.existsSync(featurePaths(wt).pr), 'pr.json is left as it is');
  // A closed feature's slot, and what depended on it, may be free: its records wake no one, so the foreman reads again (I3).
  assert.equal(r.out, 'Recorded mine\'s report (merged, 2 rulings) and closed it.\nA slot or a dependency may be free: run wake read again.\n');
  assert.equal((await act(['close', 'mine'], { client: fake.client })).out, 'mine is closed already.\n');
  assert.equal(fake.writes.length, 2);
}));

test('close works out the outcome, and refuses a report that is missing or incomplete, naming what is missing', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  const add = (work, opts) => {
    views.work[work] = workView(work);
    views.features[work] = featureView(work, { step: 'building', worktree: worktree(checkout, work, opts) });
  };
  add('blocked', { report: reportText('blocked', { status: 'blocked' }) });
  add('partial', { report: reportText('partial', { status: 'partial' }) });
  add('none', {});
  add('short', { report: '```json\n{"v":1,"work":"short","status":"done"}\n```\n\nText.\n' });
  add('unruled', { rulings: ['Ruling: kept'], report: reportText('unruled') });
  add('open', { pr: 7, report: reportText('open', { pr: 7 }) });
  const fake = fakeClient({ views });

  assert.equal((await act(['close', 'blocked'], { client: fake.client })).code, 0);
  assert.equal(fake.writes.at(-2).data.outcome, 'blocked');
  assert.equal((await act(['close', 'partial'], { client: fake.client })).code, 0);
  assert.equal(fake.writes.at(-2).data.outcome, 'closed');
  // Work that reports done keeps its feature while its own pull request is open: it is merged first, then closed.
  const held = fake.writes.length;
  const open = await act(['close', 'open'], { client: fake.client });
  refusedInOneLine(open);
  assert.match(open.err, /pull request #7 is still open: merge it with act merge, then close/);
  assert.match(open.err, /merge it with act merge.*if it can't be merged, ask the director/);
  assert.equal(fake.writes.length, held, 'nothing is written while the pull request is open');

  // `merged` needs both pr.json's mark and the host's word.
  add('unmarked', { pr: 8, report: reportText('unmarked') });
  add('marked', { pr: { pr: 9, merged: true }, report: reportText('marked') });
  const hostSaysMerged = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'merged' } } } });
  const unmarked = await act(['close', 'unmarked'], { client: hostSaysMerged.client });
  refusedInOneLine(unmarked);
  assert.match(unmarked.err, /merged, but not through act merge/);
  const marked = await act(['close', 'marked'], { client: fake.client });
  refusedInOneLine(marked);
  assert.match(marked.err, /pr\.json says pull request #9 merged, but the host says it hasn't/);
  assert.equal(hostSaysMerged.writes.length, 0);

  const n = fake.writes.length;
  // A gap in the report goes back to the feature's session; nothing is refused to the Bosun, so no card is asked.
  const woken = [];
  const wakerFor = () => ({ wakeFeature: async (work, file) => { woken.push({ work, wake: JSON.parse(fs.readFileSync(file, 'utf8')) }); } });
  const status = (work) => ({
    v: 1, work, lane: 'feature', phase: 'done', task: null, fixRound: null, waitingOn: null, head: null, pr: null, slice: null, tokens: null, updatedAt: '2026-11-05T21:57:00.000Z',
  });
  // Work with no report yet is refused as before, and nothing is written or woken.
  const none = await act(['close', 'none'], { client: fake.client, wakerFor });
  refusedInOneLine(none);
  assert.match(none.err, /the report is not written/);
  assert.equal(woken.length, 0);
  // Work still building with a pull request open and a report with gaps is refused too: it is not finished.
  writeStatus(featurePaths(views.features.short.data.worktree).status, { ...status('short'), phase: 'building' });
  const building = await act(['close', 'short'], { client: fake.client, wakerFor });
  refusedInOneLine(building);
  assert.equal(woken.length, 0);
  // Finished (status done) with gaps goes back to the session.
  writeStatus(featurePaths(views.features.short.data.worktree).status, status('short'));
  writeStatus(featurePaths(views.features.unruled.data.worktree).status, status('unruled'));
  const short = await act(['close', 'short'], { client: fake.client, wakerFor });
  assert.equal(short.code, 0, short.err);
  assert.match(short.out, /required fields are missing from the report\. Sent back/);
  const unruled = await act(['close', 'unruled'], { client: fake.client, wakerFor });
  assert.equal(unruled.code, 0, unruled.err);
  assert.match(unruled.out, /1 ruling is missing from the report's rulings\. Sent back/);
  assert.doesNotMatch(unruled.out, /Ruling: kept/);
  assert.deepEqual(woken.map((w) => w.work), ['short', 'unruled']);
  assert.match(woken[1].wake.events[0].detail.next, /1 ruling is missing.*Run the report check/);
  assert.doesNotMatch(woken[1].wake.events[0].detail.next, /Ruling: kept/);
  // The host saying the pull request merged also counts as finished.
  add('hostdone', { pr: { pr: 11, merged: true }, report: '```json\n{"v":1,"work":"hostdone","status":"done"}\n```\n\nText.\n' });
  const hostDone = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'merged' } } } });
  const viaHost = await act(['close', 'hostdone'], { client: hostDone.client, wakerFor });
  assert.equal(viaHost.code, 0, viaHost.err);
  assert.equal(woken.length, 3);
  // With no way to wake the session, the gap is still reported and not turned into a card.
  const unwoken = await act(['close', 'unruled'], { client: fake.client, wakerFor: () => ({ wakeFeature: async () => { throw new Error('no session'); } }) });
  refusedInOneLine(unwoken);
  // The same gap again is not sent back a second time: the refusal stands and the Bosun asks the director.
  const again = await act(['close', 'short'], { client: fake.client, wakerFor });
  refusedInOneLine(again);
  assert.match(again.err, /still not whole: ask the director/);
  assert.equal(woken.length, 3);
  assert.equal(fake.writes.length, n);
}));

test('work that ends partial with no pull request does not close while other work depends on it', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.base = workView('base', { lane: 'feature' });
  views.features.base = featureView('base', { step: 'building', worktree: worktree(checkout, 'base', { report: reportText('base', { status: 'partial' }) }) });
  views.work.next = workView('next', { lane: 'feature', dependsOn: ['base'] });
  const fake = fakeClient({ views });
  const r = await act(['close', 'base'], { client: fake.client });
  refusedInOneLine(r);
  assert.match(r.err, /base would close as closed, not merged, and next depends on it: .*ask the director/);
  assert.equal(fake.writes.length, 0);
  // With nothing waiting on it, it closes and is put to the director as before.
  delete views.work.next;
  assert.equal((await act(['close', 'base'], { client: fake.client })).code, 0);
}));

test('work that will not close as merged is not closed while a dependent still waits, by the queue\'s own test of waiting', () => withHome(async () => {
  const checkout = await project();
  const setup = (status, pr) => {
    const views = emptyViews();
    views.work.base = workView('base', { lane: 'feature' });
    views.features.base = featureView('base', { step: 'building', worktree: worktree(checkout, 'base', { report: reportText('base', { status }), pr }), plan: 'p.md' });
    views.work.next = workView('next', { lane: 'feature', dependsOn: ['base'] });
    return views;
  };
  const refusedFor = async (views, state) => {
    const fake = fakeClient({ views, answers: state === undefined ? {} : { prState: { ok: true, result: { state } } } });
    const r = await act(['close', 'base'], { client: fake.client });
    refusedInOneLine(r);
    assert.match(r.err, /depends on it: don't close it: ask the director/);
    assert.equal(fake.writes.length, 0);
  };
  await refusedFor(setup('blocked'));
  await refusedFor(setup('partial', { pr: 5, plan: 'p.md' }), 'open');
  await refusedFor(setup('done', { pr: 5, plan: 'p.md' }), 'closed');
  // A dependent that ended after its work was last queued no longer waits; one queued again since does.
  const ended = setup('blocked');
  ended.reports.next = { key: 'next', at: '2026-10-19T09:00:00.000Z', data: { work: 'next', outcome: 'closed' } };
  assert.equal((await act(['close', 'base'], { client: fakeClient({ views: ended }).client })).code, 0);
  const again = setup('blocked');
  again.reports.next = { key: 'next', at: '2026-10-19T07:00:00.000Z', data: { work: 'next', outcome: 'closed' } };
  await refusedFor(again);
}));

test('a feature that ends blocked or partial never closes as merged, even after an earlier slice merged (I7)', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  const add = (work, report, pr) => {
    views.work[work] = workView(work, { lane: 'feature' });
    views.features[work] = featureView(work, {
      step: 'building', worktree: worktree(checkout, work, { brief: { lane: 'feature', slices: 2 }, pr, report }), slice: { n: 2, m: 2 }, plan: 'docs/plans/slice-2.md',
    });
  };
  const slice1 = { pr: 5, plan: 'docs/plans/slice-1.md', merged: true };
  add('partial', reportText('partial', { status: 'partial' }), slice1);
  add('blocked', reportText('blocked', { status: 'blocked' }), slice1);
  add('whole', reportText('whole'), { pr: 6, plan: 'docs/plans/slice-2.md', merged: true });
  const fake = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'merged' } } } });
  const outcome = async (work) => {
    const r = await act(['close', work], { client: fake.client });
    assert.equal(r.code, 0, r.err);
    return fake.writes.filter((w) => w.kind === 'report' && w.data.work === work).at(-1).data.outcome;
  };
  assert.equal(await outcome('partial'), 'closed');
  assert.equal(await outcome('blocked'), 'blocked');
  assert.equal(await outcome('whole'), 'merged');
}));

test('close refuses, writing nothing, while a sliced feature builds past the slice its report and pull request belong to', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  const slice2 = { pr: 6, plan: 'docs/plans/slice-2.md', merged: true };
  const add = (work, { lane = 'feature', slice = { n: 3, m: 3 }, plan = 'docs/plans/slice-3.md', pr = slice2, status = 'done', phase, running } = {}) => {
    views.work[work] = workView(work, { lane });
    const dir = worktree(checkout, work, { brief: { lane }, pr, report: reportText(work, { status }) });
    views.features[work] = featureView(work, { step: 'building', worktree: dir, ...(slice ? { slice } : {}), ...(plan ? { plan } : {}) });
    if (running) {
      fs.mkdirSync(path.join(watcherDir(P), 'running'), { recursive: true });
      fs.writeFileSync(path.join(watcherDir(P), 'running', `feature-${work}.json`), JSON.stringify({ state: 'running', pid: running, at: '2026-11-05T21:57:00.000Z' }));
    }
    if (phase) writeStatus(featurePaths(dir).status, { v: 1, work, lane, phase, task: null, fixRound: null, waitingOn: null, head: null, pr: null, slice: null, tokens: null, updatedAt: '2026-11-05T21:57:00.000Z' });
  };
  add('moved-on');
  add('ended-early', { phase: 'done' });
  add('still-running', { phase: 'done', running: process.pid });
  add('gone', { phase: 'done', running: spawnSync(process.execPath, ['-e', '']).pid });
  add('blocked', { status: 'blocked' });
  add('partial', { status: 'partial' });
  add('quick', { lane: 'quick', slice: null, plan: null });
  add('bug', { lane: 'bug', slice: null, plan: null });
  add('no-plan-kept', { pr: { pr: 6, merged: true } });
  add('no-pr', { pr: null });
  add('more-remain-one-plan', { slice: { n: 2, m: 3 }, plan: 'docs/plans/slice-2.md' });
  const fake = fakeClient({ views, answers: { prState: { ok: true, result: { state: 'merged' } } } });

  for (const work of ['moved-on', 'ended-early', 'still-running', 'gone']) {
    const r = await act(['close', work], { client: fake.client });
    assert.notEqual(r.code, 0, work);
    assert.match(r.err, /still building its next slice/, work);
    assert.equal(/: ask the director/.test(r.err), ['ended-early', 'gone'].includes(work), work);
  }
  assert.deepEqual(fake.writes, []);

  for (const work of ['blocked', 'partial', 'quick', 'bug', 'no-plan-kept', 'no-pr', 'more-remain-one-plan']) {
    const r = await act(['close', work], { client: fake.client });
    assert.equal(r.code, 0, `${work}: ${r.err}`);
    assert.equal(fake.writes.filter((w) => w.kind === 'feature' && w.data.work === work).at(-1).data.step, 'closed', work);
  }
}));

test('work that ends partial or blocked is put to the director, and once queued again it starts afresh in its worktree (R102)', () => withHome(async () => {
  const checkout = await project({ git: true });
  const fake = fakeClient({ views: startViews() });
  const waker = fakeWaker();
  assert.equal((await act(START, { client: fake.client, wakerFor: waker.wakerFor })).code, 0);
  const wt = path.join(checkout, '.claude', 'worktrees', 'add-export');
  const p = featurePaths(wt);
  // The session asked a question, recorded a plan and ended partial.
  fs.writeFileSync(p.questions, `${JSON.stringify(QUESTION_OF('add-export'))}\n`);
  fs.writeFileSync(p.plan, JSON.stringify({ plan: 'docs/plans/x.md' }));
  fs.writeFileSync(p.status, '{}');
  fs.writeFileSync(p.report, reportText('add-export', { status: 'partial' }, 'Found the cause; it is bigger than one step.'));
  const closed = await act(['close', 'add-export'], { client: fake.client });
  assert.equal(closed.code, 0, closed.err);
  const [, askLine] = /Next: (act ask .*)$/m.exec(closed.out) ?? [];
  assert.ok(askLine, closed.out);
  assert.match(closed.out, /^It ended partial: ask the director whether to queue it again, and in which lane, or to drop it\. Next: act ask add-export /m);
  assert.match(askLine, /--option 'small=The front desk queues it again as small work' --option 'feature=The front desk queues it again as feature work' --option 'drop=The front desk drops it' --recommend small --level 2$/);
  // The line runs as printed.
  const asked = await act(words(askLine, false).slice(1), { client: fake.client });
  assert.equal(asked.code, 0, asked.err);
  assert.equal(fake.writes.at(-1).data.what, 'add-export ended partial: queue it again, or drop it?');

  // Closed, and not recorded again: start does nothing.
  assert.equal((await act(START, { client: fake.client, wakerFor: waker.wakerFor })).out, 'add-export was started already (it is at closed).\n');

  // The front desk records the work again after the close: it starts afresh, in the same worktree and branch.
  fake.views.work['add-export'].work.at = new Date(T0 + 3600 * 1000).toISOString();
  const n = fake.writes.length;
  const again = await act(START, { client: fake.client, wakerFor: waker.wakerFor });
  assert.equal(again.code, 0, again.err);
  const ended = path.join(p.dir, 'ended', '1');
  assert.match(again.out, new RegExp(`^add-export closed and was queued again: it starts afresh in its worktree .*add-export on feature/add-export, with what the run before left for its status set aside in .*${path.join('ended', '1').replace(/[\\/]/g, '.')}\\.$`, 'm'));
  assert.deepEqual(fs.readdirSync(ended).sort(), ['plan.json', 'report.md', 'status.json']);
  for (const kept of [p.questions, p.brief]) assert.ok(fs.existsSync(kept), kept);
  assert.equal(branchOf(wt), 'feature/add-export');
  const brief = fs.readFileSync(p.brief, 'utf8');
  assert.deepEqual(fake.writes.slice(n).map((w) => w.data), [{
    work: 'add-export', step: 'started', worktree: wt, branch: 'feature/add-export', brief: briefHash(brief),
  }]);
  assert.deepEqual(waker.starts.map((s) => s.work), ['add-export', 'add-export']);
  // Again: it is started.
  assert.equal((await act(START, { client: fake.client, wakerFor: waker.wakerFor })).out, 'add-export was started already (it is at started).\n');
}));

test('every command checks the work id, and an unknown command is refused', () => withHome(async () => {
  await project();
  const fake = fakeClient({ views: emptyViews() });
  for (const command of ['start', 'plan-ready', 'build', 'pause', 'resume', 'question', 'extra-plan', 'ask', 'amend', 'merge', 'close']) {
    const r = await act([command, '../x'], { client: fake.client });
    refusedInOneLine(r);
    assert.match(r.err, /work id/, command);
  }
  refusedInOneLine(await act(['launch', 'x'], { client: fake.client }));
  refusedInOneLine(await act([], { client: fake.client }));
  assert.equal(fake.writes.length, 0);
}));

// --- start on a project in git alone (the local host) ---

// A main checkout with no `origin`: its one remote is the folder's `wheelhouse`, at the engine's
// mirror path (which need not exist), and the project's record names no remote address. The
// home's main is ahead of the folder's copy by one commit, as it is after a change merged.
async function localFolder() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wh-local-')));
  const checkout = path.join(root, 'main');
  fs.mkdirSync(checkout);
  await g(checkout, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(checkout, 'README.md'), 'The product.\n');
  await g(checkout, 'add', 'README.md');
  await g(checkout, 'commit', '-q', '-m', 'First');
  const home = path.join(root, 'home.git');
  await g(checkout, 'clone', '-q', '--bare', '.', home);
  await g(checkout, 'remote', 'add', 'wheelhouse', path.join(root, 'engine', 'mirrors', 'shop.git'));
  await g(checkout, 'update-ref', 'refs/remotes/wheelhouse/main', 'HEAD');
  const other = path.join(root, 'other');
  fs.mkdirSync(other);
  await g(other, 'clone', '-q', home, '.');
  fs.writeFileSync(path.join(other, 'NEW.md'), 'Merged since.\n');
  await g(other, 'add', 'NEW.md');
  await g(other, 'commit', '-q', '-m', 'Merged since');
  await g(other, 'push', '-q', 'origin', 'main');
  const ahead = await g(other, 'rev-parse', 'HEAD');
  writeProject(P, { folder: checkout, remoteUrl: null, host: 'local', repo: `local/${P}`, connection: { mode: 'none' } });
  const mirror = path.join(stateDir(P), '..', 'mirror.git');
  // The helper's /base/fetch for a project in git alone: the home's main into the project's mirror.
  const fetchBase = async () => {
    fs.mkdirSync(mirror, { recursive: true });
    await g(mirror, 'init', '-q', '--bare');
    await g(mirror, 'fetch', '-q', home, '+refs/heads/main:refs/wheelhouse/base');
    return { ok: true, branch: 'main', sha: await g(mirror, 'rev-parse', 'refs/wheelhouse/base') };
  };
  return { checkout, ahead, fetchBase };
}

test('start makes the worktree on a project in git alone, from the home\'s main as the folder\'s wheelhouse remote keeps it', () => withHome(async () => {
  const p = await localFolder();
  const fake = fakeClient({ views: startViews(), answers: { fetchBase: p.fetchBase } });
  const r = await act(START, { client: fake.client, wakerFor: fakeWaker().wakerFor });
  assert.equal(r.code, 0, r.err);
  assert.equal(await g(path.join(p.checkout, '.claude', 'worktrees', 'add-export'), 'rev-parse', 'HEAD'), p.ahead);
  assert.equal(await g(p.checkout, 'rev-parse', 'refs/remotes/wheelhouse/main'), p.ahead);
  assert.match(r.out, /^Brought wheelhouse\/main up to date\.$/m);
  assert.equal(await g(p.checkout, 'symbolic-ref', 'refs/remotes/wheelhouse/HEAD'), 'refs/remotes/wheelhouse/main');
  assert.doesNotMatch(r.out + r.err, /origin/);
}));

test('start on a project in git alone with the helper unable to fetch starts from the copy the folder holds', () => withHome(async () => {
  const p = await localFolder();
  const before = await g(p.checkout, 'rev-parse', 'refs/remotes/wheelhouse/main');
  const fake = fakeClient({ views: startViews(), answers: { fetchBase: async () => ({ ok: true, branch: 'main', sha: before }) } });
  await g(p.checkout, 'symbolic-ref', 'refs/remotes/wheelhouse/HEAD', 'refs/remotes/wheelhouse/main');
  const refusing = fakeClient({ views: startViews(), answers: { fetchBase: async () => ({ ok: false, refused: 'the home could not be read' }) } });
  const r = await act(START, { client: refusing.client, wakerFor: fakeWaker().wakerFor });
  assert.equal(r.code, 0, r.err);
  assert.equal(await g(path.join(p.checkout, '.claude', 'worktrees', 'add-export'), 'rev-parse', 'HEAD'), before);
  assert.match(r.out, /^wheelhouse\/main wasn't brought up to date: the helper couldn't fetch it/m);
  assert.ok(fake);
}));

test('a question about a refused start is asked once while it waits, however it is worded, and any other question is still asked', () => withHome(async () => {
  await project({ git: true });
  const fake = fakeClient({ views: startViews() });
  const ask = (what, about = true) => act(['ask', 'add-export', '--what', what, '--why', 'It could not start.', '--option', 'Wait=waiting', '--option', 'Drop it=act drop add-export', '--recommend', 'Wait', '--level', '3', ...(about ? ['--about', 'start'] : [])], { client: fake.client });
  const first = await ask('The change could not start.');
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /Asked the director: q-add-export-1000001/);
  const second = await ask('The work could not begin yet.');
  assert.equal(second.code, 0, second.err);
  assert.match(second.out, /asked about add-export already: q-add-export-1000001/);
  assert.equal(fake.writes.filter((w) => w.kind === 'question').length, 1);
  const other = await ask('Which colour should the button be?', false);
  assert.match(other.out, /Asked the director: q-add-export-1000002/);
  assert.equal(fake.writes.filter((w) => w.kind === 'question').length, 2);
}));

test('a question about a refused merge is asked once while it waits, however it is worded, and the merge refused again asks nothing more', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/a.md' } });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  const fake = fakeClient({ views, answers: { updateBranch: { ok: true, updated: false, head: 'b'.repeat(40) }, merge: { ok: false, refused: 'what passed review is not what is on the pull request now' } } });
  const ask = (what, recommend, about = true) => act(['ask', 'mine', '--what', what, '--why', 'It was built with something that has since changed.', '--option', 'Rebuild=act restart mine', '--option', 'Wait=waiting', '--recommend', recommend, '--level', '3', ...(about ? ['--about', 'merge'] : [])], { client: fake.client });

  const refused = await act(['merge', 'mine'], { client: fake.client });
  refusedInOneLine(refused);
  assert.match(refused.err, /Ask the director, with --about merge; don't try again\./);
  const first = await ask('Pull request #12 cannot go in yet. What should happen?', 'Rebuild');
  assert.match(first.out, /Asked the director: q-mine-1000001/);
  // The next merge-ready wake: the merge is refused again, and the open question is the one the director answers.
  const again = await act(['merge', 'mine'], { client: fake.client });
  refusedInOneLine(again);
  assert.match(again.err, /The director was asked about it already: q-mine-1000001\. Nothing to do until they answer\.\n?$/);
  const second = await ask('The change was built with an older Wheelhouse. Wait or rebuild?', 'Wait');
  assert.match(second.out, /asked about mine already: q-mine-1000001/);
  assert.equal(fake.writes.filter((w) => w.kind === 'question').length, 1, 'one question, one recommendation');
  const other = await ask('Which colour should the button be?', 'Wait', false);
  assert.match(other.out, /Asked the director: q-mine-1000002/);
}));

test('a merge closes the work\'s open questions about a refused merge, so the next slice\'s refusal is asked afresh', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/a.md' } });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  const answers = { prState: { ok: true, result: { state: 'open' } }, updateBranch: { ok: false, refused: 'the branch is behind' }, merge: { ok: true, sha: 'c'.repeat(40) } };
  const fake = fakeClient({ views, answers });
  const ask = (what, about) => act(['ask', 'mine', '--what', what, '--why', 'It could not be brought up to date.', '--option', 'Wait=waiting', '--option', 'Rebuild=act restart mine', '--recommend', 'Wait', '--level', '3', ...(about ? ['--about', about] : [])], { client: fake.client });

  refusedInOneLine(await act(['merge', 'mine'], { client: fake.client }));
  assert.match((await ask('Pull request #12 cannot go in yet.', 'merge')).out, /Asked the director: q-mine-1000001/);
  assert.match((await ask('Which colour should the button be?')).out, /Asked the director: q-mine-1000002/);
  // A later try goes through: the merge question is closed with its reason, and the other question is left.
  answers.updateBranch = { ok: true, updated: false, head: 'b'.repeat(40) };
  const merged = await act(['merge', 'mine'], { client: fake.client });
  assert.equal(merged.code, 0, merged.err);
  const closed = fake.writes.filter((w) => w.kind === 'question-closed');
  assert.deepEqual(closed.map((w) => w.data), [{ id: 'q-mine-1000001', why: 'Pull request #12 for mine was merged, so what this asked about has moved on' }]);
  assert.deepEqual(Object.keys(views.questions), ['q-mine-1000002']);
  // The next slice's pull request is refused: the refusal says to ask, and the question is asked.
  fs.writeFileSync(featurePaths(wt).pr, `${JSON.stringify({ pr: 13, plan: 'docs/plans/b.md' })}\n`);
  answers.updateBranch = { ok: false, refused: 'the branch is behind' };
  const next = await act(['merge', 'mine'], { client: fake.client });
  refusedInOneLine(next);
  assert.match(next.err, /^Pull request #13 for mine couldn't be brought up to date: the branch is behind\. Ask the director, with --about merge; don't try again\.$/m);
  assert.match((await ask('Pull request #13 cannot go in yet.', 'merge')).out, /Asked the director: q-mine-1000003/);
}));

test('start of work approved by the by-hand card takes the fixed done lines, whatever the foreman gives', () => withHome(async () => {
  const checkout = await project({ git: true });
  const waker = fakeWaker();
  const run = async (id, extra) => {
    const views = emptyViews();
    views.work[id] = workView(id);
    views.work[id].approval.byHand = true;
    const r = await act(['start', id, ...extra, '--appetite-sessions', '1', '--appetite-tokens', '200000'], { client: fakeClient({ views }).client, wakerFor: waker.wakerFor });
    assert.equal(r.code, 0, r.err);
    return parseBrief(fs.readFileSync(featurePaths(path.join(checkout, '.claude', 'worktrees', id)).brief, 'utf8')).fields;
  };
  const bare = await run('carry-on-4', []);
  assert.deepEqual(bare.done, HAND_DONE);
  assert.equal(bare.goal, HAND_GOAL);
  const given = await run('carry-on-5', ['--goal', 'Mine', '--done', 'Something else']);
  assert.deepEqual(given.done, HAND_DONE);
}));

test('the pass the helper gave a foreman command is taken out of the environment before any session starts', () => withHome(async () => {
  process.env.WHEELHOUSE_FOREMAN_RUN = 'a-pass';
  try {
    const { views } = await questionScene();
    const fake = fakeClient({ views });
    const r = await act(['question', 'mine', 'q-mine-1'], { client: fake.client });
    assert.equal(r.code, 0, r.err);
    assert.equal(process.env.WHEELHOUSE_FOREMAN_RUN, undefined, 'removed from the environment');
    assert.equal(fake.writes[0].foreman, 'a-pass', 'but sent with the command\'s own writes');
  } finally { delete process.env.WHEELHOUSE_FOREMAN_RUN; }
}));

test('act ask --help says exactly what to type, and a missing flag is answered with a command that runs', async () => {
  const help = await act(['ask', '--help'], {});
  assert.equal(help.code, 0);
  assert.match(help.out, /--what .*--why .*--option .*--recommend .*--level/);
  assert.match(help.out, /act ask <work> --what|act ask todo-cli|act ask <work>/);
  const missing = await act(['ask', 'todo-cli', '--what', 'Go on?'], { client: fakeClient().client });
  assert.equal(missing.code, 1);
  assert.match(missing.err, /--why is needed\. Type it on one line, like this: act ask todo-cli --what/);
});

// --- restart ---

async function restartScene({ review, cfg, questions = {} } = {}) {
  const checkout = await project({ git: true });
  const views = emptyViews();
  views.work.mine = workView('mine');
  views.features.mine = featureView('mine', { step: 'building', worktree: worktree(checkout, 'mine', { pr: { pr: 7, plan: 'a.md' } }) });
  Object.assign(views.questions, questions);
  if (review !== undefined) views.reviews = { 7: { abc123: { id: 'r1', at: T0, data: { pr: 7, commit: 'abc123', verdict: review } } } };
  const woken = [];
  const wakerFor = () => ({ wakeFeature: async (work, file) => { woken.push({ work, wake: JSON.parse(fs.readFileSync(file, 'utf8')) }); } });
  return { fake: fakeClient({ views, ...(cfg ? { cfg } : {}) }), woken, wakerFor };
}

test('restart wakes the feature to fix the findings when a signed review holds its pull request', () => withHome(async () => {
  const { fake, woken, wakerFor } = await restartScene({ review: 'FINDINGS' });
  const r = await act(['restart', 'mine'], { client: fake.client, wakerFor });
  assert.equal(r.code, 0, r.err);
  assert.equal(woken.length, 1);
  assert.equal(woken[0].work, 'mine');
  const [event] = woken[0].wake.events;
  assert.equal(event.type, 'findings');
  assert.equal(event.pr, 7);
  assert.match(event.detail.next, /Fix its BLOCKER and HIGH findings.*dispatch wheelhouse:reviewer/);
  assert.match(event.detail.next, /Read your brief again first/);
  assert.doesNotMatch(event.detail.next, /\bgit\b/i);
  assert.equal(fake.writes.length, 0);
}));

test('restart closes the work\'s unanswered stuck question, and leaves an answered one and another work\'s alone', () => withHome(async () => {
  const ask = (id, work, answered = false) => ({
    question: { key: id, id: `e-${id}`, at: T0, data: { id, work, what: 'Has not moved', why: 'x', options: [{ label: 'Restart', says: `act restart ${work}` }, { label: 'Wait', says: 'Nothing' }], recommendation: 'Restart', level: 2 } },
    answer: answered ? { label: 'Wait', at: T0 } : null,
  });
  const { fake, woken, wakerFor } = await restartScene({
    questions: {
      'q-mine-1000000': ask('q-mine-1000000', 'mine'),
      'q-mine-1000001': ask('q-mine-1000001', 'mine', true),
      'q-other-1000000': ask('q-other-1000000', 'other'),
      'q-mine-3': ask('q-mine-3', 'mine'),
    },
  });
  const r = await act(['restart', 'mine'], { client: fake.client, wakerFor });
  assert.equal(r.code, 0, r.err);
  assert.equal(woken.length, 1);
  assert.deepEqual(fake.writes.map((w) => [w.kind, w.data.id]), [['question-closed', 'q-mine-1000000']]);
  assert.match(fake.writes[0].data.why, /restarted/);
}));

test('restart wakes the feature to carry on from where it left off when no review holds it', () => withHome(async () => {
  for (const review of [undefined, 'CLEAN']) {
    const { fake, woken, wakerFor } = await restartScene({ review });
    const r = await act(['restart', 'mine'], { client: fake.client, wakerFor });
    assert.equal(r.code, 0, r.err);
    assert.equal(woken[0].wake.events[0].type, 'build');
    assert.match(woken[0].wake.events[0].detail.next, /carry on from where it left off/);
    assert.match(woken[0].wake.events[0].detail.next, /Read your brief again first \(\.wheelhouse\/feature\/brief\.md/);
    assert.doesNotMatch(woken[0].wake.events[0].detail.next, /\bgit\b/i);
  }
}));

test('restart wakes a feature whose agent runs commands by launcher with the launcher\'s commit, head and push, and no git step', () => withHome(async () => {
  for (const review of [undefined, 'FINDINGS']) {
    const { fake, woken, wakerFor } = await restartScene({ review, cfg: config({ agents: { [computerId()]: 'copilot' } }) });
    const r = await act(['restart', 'mine'], { client: fake.client, wakerFor });
    assert.equal(r.code, 0, r.err);
    const next = woken[0].wake.events[0].detail.next;
    assert.match(next, /Read your brief again first/);
    assert.match(next, /`wh-feature commit`.*`wh-feature head`.*`wh-feature push`/);
    assert.match(next, /shell can't run git/);
    assert.doesNotMatch(next, /git (add|commit|push|log|status|diff)/i);
  }
}));

test('restart on a launcher session names the Lookout by its launcher name, and a Claude Code session by its colon name', () => withHome(async () => {
  const { fake, woken, wakerFor } = await restartScene({ review: 'FINDINGS', cfg: config({ agents: { [computerId()]: 'copilot' } }) });
  await act(['restart', 'mine'], { client: fake.client, wakerFor });
  assert.match(woken[0].wake.events[0].detail.next, /dispatch wheelhouse-reviewer on the new head/);
  assert.doesNotMatch(woken[0].wake.events[0].detail.next, /wheelhouse:reviewer/);
}));

// The brief here is the one a session started with, before its agent ran by launcher: the colon names and git steps. It is the
// one the foreman recorded, with an amendment and a plan, so a restart may write it again.
test('restart writes a stale brief again for a launcher session, keeping its version, plan, fields and amendments, and records its hash first', () => withHome(async () => {
  const checkout = await project({ git: true });
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature' });
  const stale = renderBrief({ fields: briefFields('mine', { lane: 'feature', version: 1, plan: 'docs/plans/mine.md', slices: 2, goal: 'Greet people' }), pluginRoot: '/plugin' });
  const amended = amendBrief(stale, { change: 'Greet people by first name', now: new Date(T0 - 60000) });
  const wt = worktree(checkout, 'mine', { pr: { pr: 7, plan: 'docs/plans/mine.md' } });
  fs.writeFileSync(featurePaths(wt).brief, amended);
  assert.match(amended, /wheelhouse:reviewer/);
  assert.match(amended, /git diff/);
  views.features.mine = featureView('mine', { step: 'building', worktree: wt, branch: 'feature/mine', plan: 'docs/plans/mine.md', files: ['a.js'] });
  recordInState('feature', { work: 'mine', step: 'started', worktree: wt, brief: briefHash(amended) }, T0 - 120000);
  recordInState('feature', { work: 'mine', step: 'building', worktree: wt }, T0 - 90000);
  const fake = fakeClient({ views, cfg: config({ agents: { [computerId()]: 'copilot' } }) });
  const fileAtWrite = [];
  const write = fake.client.state.write;
  fake.client.state.write = async (body) => {
    fileAtWrite.push(fs.readFileSync(featurePaths(wt).brief, 'utf8'));
    return write(body);
  };
  const woken = [];
  const wakerFor = () => ({ wakeFeature: async (work, file) => { woken.push({ work, wake: JSON.parse(fs.readFileSync(file, 'utf8')) }); } });
  const r = await act(['restart', 'mine'], { client: fake.client, wakerFor });
  assert.equal(r.code, 0, r.err);
  const after = fs.readFileSync(featurePaths(wt).brief, 'utf8');
  // The words are the launcher's now.
  assert.doesNotMatch(after, /wheelhouse:(builder|reviewer|tester)/);
  assert.match(after, /wheelhouse-reviewer/);
  assert.doesNotMatch(after, /git diff/);
  assert.match(after, /wh-feature diff/);
  // Its fields and its amendment are as they were.
  assert.deepEqual(parseBrief(after).fields, parseBrief(amended).fields);
  assert.equal(parseBrief(after).fields.version, 2);
  assert.equal(parseBrief(after).fields.plan, 'docs/plans/mine.md');
  assert.match(after, /^- 19 October 2026 \(version 2\): Greet people by first name$/m);
  assert.equal(after.match(/# What changed/g).length, 1);
  assert.ok(after.indexOf('# What changed') < after.indexOf('# The goal'));
  // The hash is recorded at the feature's own step, while the file still held the old brief.
  assert.deepEqual(fake.writes.map((w) => w.data), [{ work: 'mine', step: 'building', worktree: wt, branch: 'feature/mine', plan: 'docs/plans/mine.md', files: ['a.js'], brief: briefHash(after) }]);
  assert.deepEqual(fileAtWrite, [amended]);
  assert.match(r.out, /Wrote mine's brief again/);
  assert.equal(woken.length, 1);

  // A second restart has nothing to write.
  const again = await act(['restart', 'mine'], { client: fake.client, wakerFor });
  assert.equal(again.code, 0, again.err);
  assert.equal(fake.writes.length, 1);
  assert.equal(fs.readFileSync(featurePaths(wt).brief, 'utf8'), after);
}));

test('restart leaves a brief the session changed as it is, says so, and still wakes the session', () => withHome(async () => {
  const checkout = await project({ git: true });
  const views = emptyViews();
  views.work.mine = workView('mine', { lane: 'feature' });
  const recorded = renderBrief({ fields: briefFields('mine', { lane: 'feature' }), pluginRoot: '/plugin' });
  const wt = worktree(checkout, 'mine', { pr: { pr: 7, plan: 'a.md' } });
  fs.writeFileSync(featurePaths(wt).brief, `${recorded}\nThe session added this line.\n`);
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  recordInState('feature', { work: 'mine', step: 'started', worktree: wt, brief: briefHash(recorded) }, T0 - 120000);
  const fake = fakeClient({ views, cfg: config({ agents: { [computerId()]: 'copilot' } }) });
  const woken = [];
  const wakerFor = () => ({ wakeFeature: async (work, file) => { woken.push(JSON.parse(fs.readFileSync(file, 'utf8'))); } });
  const r = await act(['restart', 'mine'], { client: fake.client, wakerFor });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /mine's brief isn't the one recorded, so it was not written again/);
  assert.match(fs.readFileSync(featurePaths(wt).brief, 'utf8'), /The session added this line\.\n$/);
  assert.equal(fake.writes.length, 0);
  assert.equal(woken.length, 1);
}));

test('restart on a held piece says the wake waits for the hand-back', () => withHome(async () => {
  const { fake, woken, wakerFor } = await restartScene();
  fs.mkdirSync(path.dirname(holdFile(P, 'mine')), { recursive: true });
  fs.writeFileSync(holdFile(P, 'mine'), '{}\n');
  const r = await act(['restart', 'mine'], { client: fake.client, wakerFor });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'mine is with the director at the helm. The wake waits until they hand it back.\n');
  assert.equal(woken.length, 0);
}));

test('restart refuses work that is not there', () => withHome(async () => {
  const { fake, woken, wakerFor } = await restartScene();
  refusedInOneLine(await act(['restart', 'ghost'], { client: fake.client, wakerFor }));
  assert.equal(woken.length, 0);
}));

test('act: merge refuses a held piece', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/a.md' } });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  fs.mkdirSync(path.dirname(holdFile(P, 'mine')), { recursive: true });
  fs.writeFileSync(holdFile(P, 'mine'), '{}\n');
  const fake = fakeClient({ views });
  const copy = 'mine is with the director at the helm. It waits until they hand it back.\n';
  for (const verb of ['merge', 'pause', 'resume', 'build']) {
    const r = await act([verb, 'mine'], { client: fake.client });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, copy, verb);
  }
  assert.deepEqual(fake.calls.map(([name]) => name), [], 'no merge call, no record written');
}));

test('act: close refuses a held piece', () => withHome(async () => {
  const checkout = await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  const wt = worktree(checkout, 'mine', { pr: { pr: 12, plan: 'docs/plans/a.md' } });
  views.features.mine = featureView('mine', { step: 'building', worktree: wt });
  fs.mkdirSync(path.dirname(holdFile(P, 'mine')), { recursive: true });
  fs.writeFileSync(holdFile(P, 'mine'), '{}\n');
  const fake = fakeClient({ views });
  const r = await act(['close', 'mine'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, 'mine is with the director at the helm. It waits until they hand it back.\n');
  assert.deepEqual(fake.calls.map(([name]) => name), []);
  assert.equal(fake.writes.length, 0);
}));

test('act: start refuses a held piece', () => withHome(async () => {
  await project();
  const views = emptyViews();
  views.work.mine = workView('mine');
  fs.mkdirSync(path.dirname(holdFile(P, 'mine')), { recursive: true });
  fs.writeFileSync(holdFile(P, 'mine'), '{}\n');
  const fake = fakeClient({ views });
  const r = await act(['start', 'mine', '--goal', 'g', '--done', 'd', '--appetite-sessions', '1', '--appetite-tokens', '1000'], { client: fake.client });
  assert.equal(r.out, 'mine is with the director at the helm. It waits until they hand it back.\n');
  assert.deepEqual(fake.calls.map(([name]) => name), []);
}));

// --- restore and reapprove ---

const APPROVED = '# Export\n\nThe report downloads as CSV.\n';
const CHANGED = `${APPROVED}A line added after the approval.\n`;

// Work not started, approved at APPROVED, whose document now holds CHANGED. The records are in the state clone as the
// helper keeps them: the work event, and the director's signed approval of the approved text.
async function driftedWork({ keep = true, started = false, lane = 'small', approved: signed = true, doc: docPath, visible = false } = {}) {
  const checkout = await project();
  fs.mkdirSync(path.join(checkout, '.wheelhouse', 'work'), { recursive: true });
  const rel = docPath ?? '.wheelhouse/work/add-export.md';
  const file = path.resolve(checkout, rel);
  const hash = briefHash(APPROVED);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, CHANGED);
  if (keep) keepApprovedText(P, APPROVED);
  try {
    enrol({ ...makeSigningKey(), enrolledAt: '2026-10-18T00:00:00.000Z' });
  } catch (error) {
    if (!/already exists/.test(error.message)) throw error;
  }
  const views = emptyViews();
  views.work['add-export'] = workView('add-export', { lane, visible, approved: signed, doc: { path: rel, hash } });
  if (signed) views.work['add-export'].approval.hash = hash;
  const put = (event) => {
    const at = path.join(stateDir(P), eventPath(event));
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, JSON.stringify(event));
  };
  put(makeEvent({ kind: 'work', data: views.work['add-export'].work.data, now: () => new Date(T0 - 100000) }));
  if (signed) put(makeEvent({ kind: 'action', data: { action: 'approve-work', work: 'add-export', lane, hash, shownFirst: false, question: 'as shown', label: 'Approve' }, now: () => new Date(T0 - 90000) }));
  if (started) views.features['add-export'] = featureView('add-export', { step: 'started', worktree: worktree(checkout, 'add-export'), branch: 'feature/add-export' });
  return { checkout, file, rel, hash, views };
}

test('restore puts the approved text back, so the document hashes to the approval again', () => withHome(async () => {
  const { file, hash, views } = await driftedWork();
  const fake = fakeClient({ views });
  const r = await act(['restore', 'add-export'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  assert.equal(fs.readFileSync(file, 'utf8'), APPROVED);
  assert.equal(briefHash(fs.readFileSync(file, 'utf8')), hash);
  assert.equal(r.out, `Restored add-export's document to the text the director approved (${hash.slice(0, 12)}).\n`);
  assert.equal(approvedText(P, briefHash(CHANGED)), CHANGED, 'the drifted text it overwrote is kept under its own hash');
  assert.deepEqual(fake.writes, []);
}));

test('restore refuses when no copy was kept, when the work has started, and when the change is pending', () => withHome(async () => {
  const none = await driftedWork({ keep: false });
  const r1 = await act(['restore', 'add-export'], { client: fakeClient({ views: none.views }).client });
  refusedInOneLine(r1);
  assert.match(r1.err, /No copy of the approved text was kept/);
  assert.equal(fs.readFileSync(none.file, 'utf8'), CHANGED);

  const started = await driftedWork({ started: true });
  const r2 = await act(['restore', 'add-export'], { client: fakeClient({ views: started.views }).client });
  refusedInOneLine(r2);
  assert.match(r2.err, /started/);
  assert.equal(fs.readFileSync(started.file, 'utf8'), CHANGED);

  const pending = await driftedWork();
  const amendment = makeEvent({ kind: 'amendment', data: { work: 'add-export', change: 'A line added.', hash: briefHash(CHANGED), doc: '.wheelhouse/work/add-export.change.md' }, now: () => new Date(T0 - 80000) });
  fs.writeFileSync(path.join(stateDir(P), eventPath(amendment)), JSON.stringify(amendment));
  const r3 = await act(['restore', 'add-export'], { client: fakeClient({ views: pending.views }).client });
  refusedInOneLine(r3);
  assert.match(r3.err, /holds a change the director has not yet approved/);
  assert.equal(fs.readFileSync(pending.file, 'utf8'), CHANGED);
}));

test('reapprove records the changed document as the work\'s own, so it has no approval, and records nothing twice', () => withHome(async () => {
  const { rel, views } = await driftedWork();
  const fake = fakeClient({ views });
  const r = await act(['reapprove', 'add-export'], { client: fake.client });
  assert.equal(r.code, 0, r.err);
  const hash = briefHash(CHANGED);
  assert.equal(r.out, `Recorded the changed document of add-export (${hash.slice(0, 12)}). It has no approval yet: the First Mate offers its approval card.\n`);
  assert.equal(fake.writes.length, 1);
  const [w] = fake.writes;
  assert.equal(w.kind, 'work');
  assert.deepEqual(w.data, { ...views.work['add-export'].work.data, doc: { path: rel, hash } });
  assert.equal(w.handledFirst, true);

  const shown = buildViews(listEvents(stateDir(P), { report: () => {} }), readEnrolled());
  assert.equal(shown.work['add-export'].approval, undefined);
  assert.equal(shown.work['add-export'].work.data.doc.hash, hash);

  const second = fakeClient({ views: shown });
  const again = await act(['reapprove', 'add-export'], { client: second.client });
  assert.equal(again.code, 0, again.err);
  assert.deepEqual(second.writes, []);
  assert.equal(listEvents(stateDir(P), { report: () => {} }).filter((e) => e.kind === 'work').length, 2);
}));

test('reapprove refuses work that has started and a change that is pending', () => withHome(async () => {
  const started = await driftedWork({ started: true });
  const fake = fakeClient({ views: started.views });
  const r1 = await act(['reapprove', 'add-export'], { client: fake.client });
  refusedInOneLine(r1);
  assert.deepEqual(fake.writes, []);

  const pending = await driftedWork();
  const amendment = makeEvent({ kind: 'amendment', data: { work: 'add-export', change: 'A line added.', hash: briefHash(CHANGED), doc: '.wheelhouse/work/add-export.change.md' }, now: () => new Date(T0 - 80000) });
  fs.writeFileSync(path.join(stateDir(P), eventPath(amendment)), JSON.stringify(amendment));
  const fake2 = fakeClient({ views: pending.views });
  const r2 = await act(['reapprove', 'add-export'], { client: fake2.client });
  refusedInOneLine(r2);
  assert.match(r2.err, /holds a change the director has not yet approved/);
  assert.deepEqual(fake2.writes, []);
}));

test('reapprove tells the truth about a lane that starts without an approval card, by the queue\'s own rule', () => withHome(async () => {
  for (const [lane, visible] of [['small', false], ['quick', false], ['quick', true]]) {
    const { views } = await driftedWork({ lane, visible });
    const fake = fakeClient({ views });
    const r = await act(['reapprove', 'add-export'], { client: fake.client });
    assert.equal(r.code, 0, r.err);
    const hash = briefHash(CHANGED).slice(0, 12);
    const needs = needsApprovalOfWork(views.work['add-export'].work.data);
    assert.equal(needs, !(lane === 'quick' && !visible));
    assert.equal(r.out, needs
      ? `Recorded the changed document of add-export (${hash}). It has no approval yet: the First Mate offers its approval card.\n`
      : `Recorded the changed document of add-export (${hash}). Its lane starts without an approval card, so it starts from this text.\n`);
  }
}));

test('restore and reapprove refuse work that needs approval and has none on record', () => withHome(async () => {
  for (const command of ['restore', 'reapprove']) {
    const { file, views } = await driftedWork({ approved: false });
    const fake = fakeClient({ views });
    const r = await act([command, 'add-export'], { client: fake.client });
    refusedInOneLine(r);
    assert.match(r.err, /add-export has no approval yet, so there is nothing to restore or re-approve: its approval card decides it\./);
    assert.deepEqual(fake.writes, []);
    assert.equal(fs.readFileSync(file, 'utf8'), CHANGED);
  }
  // A lane that starts without approval keeps the work event's own hash as the approved one.
  const { views } = await driftedWork({ approved: false, lane: 'quick' });
  const r = await act(['reapprove', 'add-export'], { client: fakeClient({ views }).client });
  assert.equal(r.code, 0, r.err);
}));

test('restore refuses a document outside the main checkout', () => withHome(async () => {
  for (const where of ['absolute', 'escaping']) {
    const outside = path.join(tempFolder('wh-outside-'), 'doc.md');
    const { checkout, file, views } = await driftedWork({ doc: where === 'absolute' ? outside : '../outside-doc.md' });
    const r = await act(['restore', 'add-export'], { client: fakeClient({ views }).client });
    refusedInOneLine(r);
    assert.match(r.err, /outside the main checkout/, where);
    assert.equal(fs.readFileSync(file, 'utf8'), CHANGED);
    if (where === 'escaping') fs.rmSync(path.resolve(checkout, '../outside-doc.md'), { force: true });
  }
}));
