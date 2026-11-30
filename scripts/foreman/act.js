// scripts/foreman/act.js
// The foreman's commands (ruling R63), one for each step of its playbook, run
// from the project's main checkout as `node act.js <command> <work> …`:
//
//   start <work> --goal <text> --done <line>… --appetite-sessions <n>
//         --appetite-tokens <n> [--ruling <id>…] [--plan <path>] [--slices <n>]
//       Opens the work's session. In order: the worktree
//       <checkout>/.claude/worktrees/<work> on a branch feature/<work> made
//       now from the default branch, with git in the main checkout (a branch
//       or folder there already is refused, and so is a repository config
//       that sets a filter or an include, ruling R93); `.wheelhouse/` kept
//       out of git through info/exclude; the brief written; a `feature` event
//       `started` recorded with the brief's hash (a first brief is written
//       before its hash is recorded, ruling R41); the session started through
//       the waker (under Shape 2 the waker's START line is passed on).
//       `--plan` is only for a plan the foreman knows is in the repository
//       already; a session records its own with `cli.js plan` (ruling R87).
//       On Windows the brief says how to run build commands at the level this
//       computer reads (design section 12.2).
//       Work whose feature closed and that a `work` event queued again since
//       (ruling R102) starts afresh in the worktree and branch its closed
//       feature recorded, with the ended run's status files set aside.
//   plan-ready <work>   records the feature's plan (the brief's, or the one
//       the session recorded) and its files (`planned`), then the go-ahead
//       (`building`) when it clears. When the slice in hand has merged and
//       this is the next slice's plan, the slice moves on by one (R88).
//       While the feature's own pull request (pr.json) is not merged, it
//       waits and records nothing: the merge raises plan-ready again. The
//       plan is read only through the brief the foreman recorded: a brief the
//       session changed is refused.
//   build <work>    the go-ahead for a recorded plan whose wait has cleared;
//       it waits, too, while the feature's own pull request is open.
//   `start --plan` is refused with `--slices` above 1: the brief's plan would
//       stand in for every slice's.
//   pause <work>    a pause for the five-hour window (`pausedFor: five-hour`).
//   resume <work>   lifts such a pause. A pause the director's amendment made
//       (`pausedFor: director`) is lifted only by their amendment beginning
//       "Resume"; `build` and `resume` refuse it.
//   question <work> <questionId>      the feature's question, into state. On
//       Windows, outside a Locked project and below Unattended, a feature's third
//       build-command question that day (the computer's own date) is followed by
//       the Unattended card, once a day: a setting event proposing Unattended for
//       this computer, then the card whose line confirms that one event.
//   extra-plan <work> <questionId>    the extra plan, queued as work.
//   ask <work> --what … --why … --option "<label>=<says>"… --recommend <label> --level <n>
//       The foreman's own question for the director.
//   amend <work> <hash>   applies the director's approved amendment with that
//       hash; each wake names its own, so several are applied in turn. Work
//       not started yet needs nothing: the start reads the amended document.
//   restore <work>  for work not started whose approved document has changed since the click: puts the kept text
//       of the approval back over it. Refuses when none was kept, or when the change waits for its card.
//   reapprove <work>  for the same work: records the document as it now stands in a `work` event, which has no
//       approval, so the First Mate offers its approval card. Run again, it records nothing more.
//   merge <work>    brings the pull request up to date, merges it, marks the
//       merge in pr.json and writes the feature's status again, as its status
//       hook would, so the watcher sees it move to the next slice or to done.
//       When bringing it up to date made a new head, it stops there: the merge
//       waits for CI on that commit, and the next merge-ready wakes the foreman.
//       When all the gate lacks is a click of the director's (their approval of
//       the head, or their push of an update that changes a CI file), it records
//       a `gate-asks` event once for that click and commit, and waits: the
//       watcher wakes the foreman once the click is on record (ruling R117).
//       When the gate lacks the helper's own review in a clean session (an
//       agent whose reviews are the helper's), it asks the helper for that
//       review once and stops: the next merge-ready wakes the foreman (ruling
//       P8-14). The helper reviews each commit once.
//       A pins-only release the gate merged without the director's approval
//       carries the helper's line for the briefing: it is recorded once, as a
//       `merge` event's words for users (ruling F73).
//   close <work>    records the report and closes the feature. Work that reports
//       done with its own pull request still open waits: it is merged first.
//       Work that ended
//       partial or blocked is put to the director (ruling R102), and it ends
//       by saying to read the wake again: a slot or a dependency may be free.
//
// STOP and incidents (ruling R95). While STOP is on or an incident is open,
// `start`, `build` and `resume` refuse, and `plan-ready` records the plan as
// planned and waits, so the queue offers `build` once it is over; nothing is
// given the go-ahead, an amendment's resume included. During an incident (not
// under STOP) bug work is the exception: it starts and builds (ruling R101).
// `merge` refuses but for an open incident's recorded fix, and under STOP
// refuses that too.
//
// The command forwards to the host helper (ruling R156, scripts/foreman/forward.js):
// the foreman's session is sandboxed, and these commands read and write the
// Wheelhouse home, so the helper runs `main` outside the sandbox, in the main checkout.
//
// Every command checks the work id, prints a few short lines, and refuses
// with one plain line and exit code 1. Each may be run again with nothing
// more done (a wake may repeat, ruling R27): it says what is so already.
//
// Writing state. Every event goes through the helper's /state/write with an
// id made here, and that id is recorded in the watcher's handled list
// (scripts/watcher/handled.js) before the write, so the foreman's own
// records never wake it (R64). The list has no lock of its own: the helper's
// /foreman/run runs a project's foreman commands one at a time, so a retry
// waits for the first to end. A `feature` event replaces the last one in the
// features view, so each carries the feature's worktree, branch, plan, files
// and slice forward. Only `start` and `amend` carry `brief`: a `building`
// event without it is the session's go-ahead (`build`, ruling R85), and one
// with it records an amendment's hash at the feature's own step.
//
// Which work may build (ruling R60, as wake.js works it out): a plan builds
// when it clashes with no running feature's recorded files or the hot files,
// and nextWork, counting only work that can build now, gives it a slot.
// Small or feature work held for pace or a dependency may still start, so its
// session plans while it waits. Quick and bug work have no plan: they start
// only when nextWork gives them a slot (ruling R89).
//
// Pausing and resuming (ruling R80). An amendment whose change begins with
// the word "Pause" pauses the feature, and one that begins with "Resume"
// resumes it; the brief is not changed. Any other amendment changes the
// brief: the amended brief's hash is recorded first, at the feature's own step, then the
// file is written (R41), so the watcher reads `brief-changed`, not tampering.
// The amendment's date is its click's, so running it again makes the same text.
//
// The foreman's own questions use ids `q-<work>-<n>` with n from
// FOREMAN_QUESTIONS (one million) up. A feature's own ids count up from 1
// (scripts/feature/cli.js), and `question` refuses any from one million up,
// so the two never meet. The answer still names the work (core.js's
// workOfQuestion), so it wakes that feature's session too.
//
// Git runs only in the main checkout, to bring the default branch up to date
// and make the worktree, with hooks and fsmonitor off. Everything read from a worktree goes through the safe
// readers of scripts/feature/files.js and status.js.
import { builderFinished } from '../desk/work-prs.js';
import { ASK_HELP, askExample, holdingReview } from './ask-help.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN_ROOT } from './tools.js';
import {
  ForemanError, NO_PLAN, PLANS_WHILE_HELD, SAYS_CHARS, TamperedBrief, checkoutOf, clashFor, featureOf, haltFor, haltOf, laneOf, loadConfig, loadViews, oneLine,
  builderCapOf, currentFeatureOf, documentOf, openPrWait, pausedBy, planOf, projectHere, queueToStart, queuedAgain, recordedBriefOf, slotFor, stateEvents, waitText, whyText, worktreeOf,
} from './wake.js';
import { questionProblem, shapeProblems } from '../cards/compose.js';
import { endedBy, needsApprovalOfWork } from './queue.js';
import { approvedText, installText, keepApprovedText } from '../state/approved-text.js';
import { amendBrief, LAUNCHER, renderAgain, renderBrief } from '../feature/brief.js';
import { crewAgent, runsByLauncher } from '../lib/crew-names.js';
import { approvedDocument, insideCheckout, placeApproved } from '../feature/approved.js';
import { report as reportCheck, STUCK_AFTER } from '../feature/cli.js';
import {
  briefHash, ensureIgnored, featurePaths, parseBrief, parseReport, appendLine, questionTrail, QUESTIONS_READ_BYTES, readQuestions, readStatus, writeStatus,
} from '../feature/files.js';
import {
  buildStatus, loadFeature, readCapped, readPrRecord, safeFeatureFolder, validSlice, writeWhole,
} from '../feature/status.js';
import { cardProblems } from '../hooks/card-check.js';
import { sameStatus } from '../hooks/feature-status.js';
import { lockedByPath } from '../hooks/kit.js';
import { branchOf } from '../hooks/session-start.js';
import { forward } from './forward.js';
import { classifyChange } from '../gate/guardrails.js';
import { routingFrom } from '../routing/in-force.js';
import { helperClient } from '../host/helper-client.js';
import { FOREMAN_QUESTIONS, HASH, SLUG, questionIdOf } from '../lib/build-loop.js';
import { HAND_DONE, HAND_GOAL } from '../lib/by-hand-done.js';
import { CARD } from '../lib/front-desk.js';
import { TO_KNOW_MORE } from '../lib/calm-words.js';
import { canonicalJson } from '../lib/canonical.js';
import { computerId, stateDir, wheelhouseHome } from '../lib/paths.js';
import { run as runProgram } from '../lib/run.js';
import { LookRefusal, safeGit } from '../lib/safe-git.js';
import { readProject } from '../lib/projects.js';
import { sameRemote } from '../state/git.js';
import { FOLDER_REMOTE } from '../host/local/folder.js';
import { sessionsOfProject } from '../agents/project-agent.js';
import { hostApprovalReady } from '../host/approval-ready.js';
import { readReadyRecord } from '../survey/ready-record.js';
import {
  GUARDED_SETTING_WORDS, UNATTENDED_CARD, buildsLevel, isBuildQuestion, settingKey,
} from '../protection/windows-builds.js';
import { confirmLine, replyCode, replyCodeLine, unattendedBuildsLine } from '../state/card-lines.js';
import { readEnrolled, verify } from '../state/signing.js';
import { recordHandled } from '../watcher/handled.js';
import { inWorktreesFolder, plainWorktreePath, recordedBriefs } from '../watcher/sources.js';
import { OFFER_FRESH_MS, dropPending, dropResume, keepPending, keepResume, readBuilder, readPending, readResume } from './desktop-builders.js';
import { desktopFindings } from './desktop-findings.js';
import { builderStart } from './desktop-start.js';
import { writeBaseline } from '../watcher/control-files.js';
import { makeWaker, pidAlive, sessionFile, watcherDir, writeJsonFile, writeWake } from '../watcher/waker.js';
import { helmHeld } from '../crew/hold.js';
import { guardedCardInput, guardedCommand, readSelfTest } from '../windows/low.js';
import { startedAsScript } from '../lib/started-as-script.js';

// The first number of the foreman's own question ids.
export { FOREMAN_QUESTIONS };

const BRIEF_BYTES = 1024 * 1024;
const REPORT_BYTES = 1024 * 1024;
const GIT_MS = 2 * 60 * 1000;
const CONFIG_BYTES = 1024 * 1024;
// What each `feature` event carries forward from the one before.
const CARRIED = Object.freeze(['worktree', 'branch', 'session', 'plan', 'files', 'slice']);
const BASE_REF = /^refs\/remotes\/(?:origin|wheelhouse)\/[A-Za-z0-9._/-]+$/;
// Where the helper keeps the host's default branch in the project's mirror (scripts/host/helper.js).
const MIRROR_BASE = 'refs/wheelhouse/base';

const isPlain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const refuse = (message) => { throw new ForemanError(message); };
const short = (h) => (typeof h === 'string' && h !== '' ? h.slice(0, 12) : 'unknown');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const same = (a, b) => canonicalJson(a ?? null) === canonicalJson(b ?? null);
const refusal = (answer) => oneLine(typeof answer?.refused === 'string' ? answer.refused : 'the helper gave no answer', 240);

function lstatOf(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

// --- Reading the arguments ---

// The flags in `argv` as `{ name: [values] }`; each takes a value.
function flagsOf(argv, allowed, command) {
  const found = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (typeof flag !== 'string' || !flag.startsWith('--')) refuse(`Unexpected "${oneLine(flag, 60)}": every value comes after a flag such as --goal`);
    const name = flag.slice(2);
    if (!allowed.includes(name)) refuse(`${oneLine(flag, 60)} is not a flag ${command} takes`);
    if (i + 1 >= argv.length) refuse(`${flag} needs a value`);
    i += 1;
    (found[name] ??= []).push(argv[i]);
  }
  return found;
}

function single(found, name) {
  const values = found[name];
  if (values === undefined) return undefined;
  if (values.length > 1) refuse(`--${name} is given once`);
  return values[0];
}

function needed(found, name) {
  const value = single(found, name);
  if (value === undefined || value.trim() === '') refuse(`--${name} is needed`);
  return value.trim();
}

function wholeNumber(found, name, what) {
  const value = needed(found, name);
  if (!/^[0-9]{1,12}$/.test(value) || Number(value) < 1) refuse(`--${name} is a whole number of ${what}, from 1`);
  return Number(value);
}

// The options of a question, as cli.js's ask reads them.
function optionsOf(found, recommendation) {
  const options = (found.option ?? []).map((text) => {
    const at = text.indexOf('=');
    const label = at < 0 ? '' : text.slice(0, at).trim();
    if (label === '') refuse(`--option "${oneLine(text, 60)}" is written as "<label>=<what it means>"`);
    const says = text.slice(at + 1).trim();
    // Wake read prints an option's words whole on one line, so a command in them is never cut.
    if (says === '') refuse(`--option "${oneLine(text, 60)}" says nothing after its "="`);
    if (/[^\S ]| {2}/.test(says) || says.length > SAYS_CHARS) {
      refuse(`--option "${label}" must say what it means on one line, with single spaces, in at most ${SAYS_CHARS} characters`);
    }
    // A placeholder is not a command: the director would be offered a line that cannot run.
    if (/…|(?:^|\s)\.\.\.(?:\s|$)/.test(says)) {
      refuse(`--option "${label}" has a placeholder (… or ...) where a value goes. Write the real command, with its real values, or the word waiting. If the values are in the work's document, read it and start the work with \`act start\` instead of asking`);
    }
    return { label, says };
  });
  if (options.length < 2) refuse('Give two or more options, each with --option "<label>=<what it means>"');
  if (options.every((o) => o.says === 'waiting')) {
    refuse('Every option is "waiting", so the director would have nothing to decide. Ask only when an option does something: give each a real command (act start …, act merge …) with its values, or do not ask and let the work wait');
  }
  if (new Set(options.map((o) => o.label)).size !== options.length) refuse('Each option needs its own label');
  if (!options.some((o) => o.label === recommendation)) refuse(`--recommend must be the label of one option (${options.map((o) => o.label).join(', ')})`);
  return options;
}

// --- Where things stand, and writing to state ---

function context({ project, client, now, run, wakerFor, pluginRoot, makeId, out, platform, isLocked, foremanPass, route, findings }) {
  let views = null;
  let config = null;
  const ctx = {
    project, client, now, run, pluginRoot, platform, isLocked, route, findings,
    say: (line) => out(`${line}\n`),
    async views() {
      views ??= (await loadViews(project, client)).views;
      return views;
    },
    async config() {
      config ??= await loadConfig(project, client);
      return config;
    },
    waker: (cfg) => wakerFor(cfg, (line) => out(`${line}\n`)),
    // STOP, or an open incident: what holds back every start and go-ahead (R95),
    // though during an incident bug work goes on (R101). `lane` is the work's.
    halt: (v, lane) => (lane === undefined ? haltOf(v) : haltFor(haltOf(v), lane)),
    // Refuses a start or a go-ahead for work in `lane` while either holds.
    refuseHalted(v, what, lane) {
      const halt = haltFor(haltOf(v), lane);
      if (halt !== null) refuse(`${what} while ${halt.why}: start nothing and give no go-ahead. Nothing to do until it is over`);
    },
    // Records the id as handled, then writes the event through the helper, and
    // lays it over the views this command reads.
    async write(kind, data) {
      const id = makeId();
      recordHandled(project, [id], { now });
      let answer;
      try {
        answer = await client.state.write({ project, kind, data, id, ...(foremanPass ? { foreman: foremanPass } : {}) });
      } catch {
        answer = null;
      }
      if (answer?.ok !== true) refuse(`The ${kind} record wasn't written: ${refusal(answer)}`);
      if (views !== null && kind === 'feature') views.features[data.work] = { key: data.work, id, at: now().toISOString(), data };
      return id;
    },
  };
  return ctx;
}

// Says so and answers true when the director has the piece in hand at its helm: nothing starts, resumes, pauses or merges it
// until they hand it back. It returns, as every wait here does, and does not throw.
function atTheHelm(ctx, work) {
  if (!helmHeld(ctx.project, work)) return false;
  ctx.say(`${work} is with the director at the helm. It waits until they hand it back.`);
  return true;
}

// The feature as recorded, refusing one that is not there or has closed.
function liveFeature(views, work) {
  const f = featureOf(views, work);
  if (f === null) refuse(`${work} has no feature recorded`);
  if (f.step === 'closed') refuse(`${work} is closed`);
  return f;
}

// What a feature event carries forward from `f`.
function carried(f) {
  const out = { work: f.work };
  for (const key of CARRIED) if (f[key] !== undefined) out[key] = f[key];
  return out;
}

const GO = (work) => `${work} may build: recorded building, so its session is woken with build.`;

// Records `building` when the feature's recorded plan clears the clash check
// and has a slot; otherwise says why it waits. `f` is the feature as it stands.
async function goAhead(ctx, work, f, { lead = '' } = {}) {
  if (atTheHelm(ctx, work)) return false;
  const views = await ctx.views();
  const halt = ctx.halt(views, laneOf(views, work));
  if (halt !== null) {
    ctx.say(`${lead}${work} waits: ${halt.why}.`);
    return false;
  }
  const config = await ctx.config();
  const clash = clashFor(views, config, work, Array.isArray(f.files) ? f.files : []);
  const wait = waitText(clash, slotFor(views, work, { now: ctx.now, builderCap: builderCapOf(views, config, ctx.now) }));
  if (wait !== null) {
    ctx.say(`${lead}${work} waits: ${wait}.`);
    return false;
  }
  await ctx.write('feature', { ...carried(f), step: 'building' });
  ctx.say(`${lead}${GO(work)}`);
  return true;
}

// --- start ---

// Makes each of `parts` under `root` a real folder, never a link.
function realFolders(root, parts) {
  let dir = root;
  for (const part of parts) {
    dir = path.join(dir, part);
    const stat = lstatOf(dir);
    if (stat !== null && !stat.isDirectory()) refuse(`${dir} isn't a real folder`);
    if (stat === null) fs.mkdirSync(dir);
  }
  return dir;
}

// The sections of the repository's own git configuration that could run a
// program, or read more configuration, when git checks out the worktree
// (ruling R93): a smudge filter an agent set would run in the foreman's git.
// This check stays: the look reads the config in the checkout's own context, but an includeIf
// file is read only on its branch or in its git folder, so the new worktree's git could act on
// what the look did not see (scripts/lib/safe-git.js says the same).
const RISKY_SECTIONS = Object.freeze(['filter', 'include', 'includeif']);

// Refuses when <checkout>/.git/config (or its config.worktree) holds a
// filter.*, include.* or includeIf.* key, read with fs, never with git.
function checkRepoConfig(checkout) {
  // A `.git` file (a linked checkout or a submodule) keeps its config elsewhere: refused, not followed.
  if (!lstatOf(path.join(checkout, '.git'))?.isDirectory()) refuse("The main checkout's .git isn't a folder of its own, so its config can't be checked and no worktree was made");
  for (const name of ['config', 'config.worktree']) {
    const file = path.join(checkout, '.git', name);
    const stat = lstatOf(file);
    if (stat === null) continue;
    const text = stat.isFile() ? readCapped(file, CONFIG_BYTES) : null;
    if (text === null) refuse(`The repository's .git/${name} can't be read, so no worktree was made`);
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*\[\s*([A-Za-z0-9.-]+)/.exec(line);
      const section = m?.[1].split('.')[0].toLowerCase();
      if (section !== undefined && RISKY_SECTIONS.includes(section)) {
        refuse(`The repository's .git/${name} sets ${m[1]}, which git would act on while making the worktree; no worktree was made: ask the director`);
      }
    }
  }
}

// Brings the main checkout's copy of the default branch (`base`, refs/remotes/origin/<name>) up to
// date before a worktree is made from it. No key or sign-in is used in the checkout, whose git
// settings an agent can change between the look and git's own read: the helper fetches the host's
// default branch into the project's mirror with its key (/base/fetch), and this copies it from
// the mirror, a local path, through the fenced route with no credential. Only while origin is the
// address setup recorded (ruling R111), so the copy stays origin's, and only when the host's
// default branch is the one origin/HEAD names. Anything else leaves the copy fetched last and says
// so: the gate brings a branch up to date before it merges. A look that refuses the repository's
// settings refuses the start, as it does for every other call here.
// A main checkout setup connected with `remote add` and a fetch, not a clone (a new product, a computer joining
// one), names no default branch. It is named here from the host's, as the helper reads it (/base/fetch): true when
// origin/HEAD now names it, false when the host's couldn't be read, which leaves the start refused.
// The remote whose copy of the default branch a worktree starts from: `origin` for a project on a code host, and the
// folder's own `wheelhouse` for a project in git alone, which has no `origin` and no address to hold a remote to.
const remoteOf = (ctx) => (readProject(ctx.project)?.host === 'local' ? FOLDER_REMOTE : 'origin');

async function nameBase(ctx, git) {
  let answer;
  try {
    answer = await ctx.client.fetchBase({ project: ctx.project });
  } catch {
    return false;
  }
  const remote = remoteOf(ctx);
  const ref = `refs/remotes/${remote}/${String(answer?.branch ?? '')}`;
  if (answer?.ok !== true || !BASE_REF.test(ref) || ref.includes('..')) return false;
  const named = await git(['symbolic-ref', `refs/remotes/${remote}/HEAD`, ref]);
  if (named.code !== 0) return false;
  ctx.say(`The main checkout named no default branch; it now names the host's, ${oneLine(answer.branch, 80)}.`);
  return true;
}

async function fetchBase(ctx, git, checkout, base) {
  const remote = remoteOf(ctx);
  const name = base.slice(`refs/remotes/${remote}/`.length);
  const behind = (why) => ctx.say(`${remote}/${name} wasn't brought up to date: ${why}, so the worktree starts from the copy fetched last.`);
  const record = readProject(ctx.project);
  // A project in git alone has no address to hold the remote to: its copy comes from the mirror, a local path, and
  // `wheelhouse` is only the name the copy is kept under.
  if (record?.host !== 'local') {
    const origin = await git(['remote', 'get-url', 'origin']);
    if (origin.code !== 0 || typeof record?.remoteUrl !== 'string' || !sameRemote(String(origin.stdout ?? '').trim(), record.remoteUrl)) {
      behind("the main checkout's origin isn't the address setup recorded");
      return;
    }
  }
  let answer;
  try {
    answer = await ctx.client.fetchBase({ project: ctx.project });
  } catch {
    answer = null;
  }
  if (answer?.ok !== true) {
    behind(`the helper couldn't fetch it from the host (${refusal(answer)})`);
    return;
  }
  if (answer.branch !== name) {
    behind(`the host's default branch is ${oneLine(String(answer.branch), 80)}, not ${name}`);
    return;
  }
  const mirror = path.join(stateDir(ctx.project), '..', 'mirror.git');
  const fenced = safeGit({
    run: ctx.run, cwd: checkout, reach: 'local', look: 'each', list: 'project', timeoutMs: GIT_MS, caller: 'foreman',
  });
  let copied;
  try {
    // The mirror's path is also read as a remote's name, so a remote of that name an agent slipped
    // into the checkout's config after the look could name a program to serve the fetch: the
    // argument names git's own, and outranks it.
    copied = await fenced(['fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--upload-pack=git-upload-pack', mirror, `+${MIRROR_BASE}:${base}`], {
      env: { GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' },
    });
  } catch (e) {
    if (e instanceof LookRefusal) refuse(e.message);
    copied = { code: 1, stderr: e instanceof Error ? e.message : '' };
  }
  if (copied.code !== 0) {
    behind(`copying it from the helper's mirror failed (${copied.timedOut ? 'it took too long' : oneLine(copied.stderr || copied.stdout || 'git gave no reason', 160)})`);
    return;
  }
  ctx.say(`Brought ${remote}/${name} up to date.`);
}

// Git in the main checkout by the fenced route, looking at the repository's settings before each
// call: a setting off the allowed list (a hook or fsmonitor an agent set, say) is refused, naming
// it, and git runs no more. A git that fails to run is refused with `nothing` said of the outcome.
function fencedGit(ctx, checkout, nothing) {
  const fenced = safeGit({
    run: ctx.run, cwd: checkout, look: 'each', list: 'project', timeoutMs: GIT_MS, caller: 'foreman',
  });
  return async (args) => {
    try {
      return await fenced(args, { env: { GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' } });
    } catch (e) {
      if (e instanceof LookRefusal) return refuse(e.message);
      return refuse(`${oneLine(e.message, 600)}; ${nothing}: ask the director`);
    }
  };
}

// Ready-made work (`from`, ruling P4) starts only from a change the helper made ready: its ready
// record, kept where no agent reaches, must name the same commit, ref and request, since the ref
// itself is one any agent can move. The session pushes feature/<work>, so that must be neither
// the request's own line nor already on the host as last fetched, or the push would carry the
// work onto someone's own line. Work queued again must still hold the change on its branch, so
// its brief never claims a change the branch lacks.
async function checkReadyMade(ctx, work, checkout, branch, from, again) {
  const record = readReadyRecord(ctx.project, work);
  if (record === null || record.sha !== from.sha || record.ref !== from.ref || record.request !== (from.request ?? null)) {
    refuse("The change this work starts from wasn't made ready by Wheelhouse: ask the director");
  }
  const onHost = `${branch} is already on the host, so the work would push to someone's own line: ask the director`;
  if (record.branch === branch) refuse(onHost);
  const git = fencedGit(ctx, checkout, 'nothing was started');
  if (again) {
    const held = await git(['merge-base', '--is-ancestor', from.sha, `refs/heads/${branch}`]);
    if (held.code !== 0) refuse(`${branch} doesn't hold the change this work starts from: ask the director`);
    return;
  }
  const pushed = await git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]);
  if (pushed.code === 0) refuse(onHost);
}

// The worktree on a branch made now from the default branch, in the main
// checkout. A feature/<work> branch or worktree folder that is there already
// was not made by a recorded start (a recorded feature never reaches here), so
// it is refused, never reused: an agent can make branches in the shared repository.
// Work that starts from a ready-made change (`from`, ruling P4) has its branch made
// from the recorded commit instead, and only while the work's ref still names that
// commit: a change that moved after it was recorded is refused, not followed.
// Straight after it is made, the files in it that steer agents are recorded (the baseline the
// watcher compares with before every wake, scripts/watcher/control-files.js). A record that can't
// be written is said, and the start goes on: with no record, the feature's wakes wait for the director.
async function makeWorktree(ctx, work, checkout, worktree, branch, from) {
  const git = fencedGit(ctx, checkout, 'no worktree was made');
  realFolders(checkout, ['.claude', 'worktrees']);
  if (lstatOf(worktree) !== null) refuse(`${worktree} is there already, but no recorded feature made it: ask the director`);
  checkRepoConfig(checkout);
  const headRef = `refs/remotes/${remoteOf(ctx)}/HEAD`;
  let head = await git(['symbolic-ref', '--quiet', headRef]);
  if (head.code !== 0 && await nameBase(ctx, git)) head = await git(['symbolic-ref', '--quiet', headRef]);
  const base = String(head.stdout ?? '').trim();
  if (head.code !== 0 || !BASE_REF.test(base) || base.includes('..')) {
    refuse(`The main checkout doesn't name its default branch (${headRef}), so no worktree was made`);
  }
  await fetchBase(ctx, git, checkout, base);
  const kept = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
  if (kept.code === 0) refuse(`The branch ${branch} is there already, but no recorded feature made it: ask the director`);
  if (from !== undefined) {
    const named = await git(['rev-parse', '--verify', '--quiet', `${from.ref}^{commit}`]);
    if (named.code !== 0 || String(named.stdout ?? '').trim() !== from.sha) {
      refuse("The change this work starts from isn't there as it was recorded: ask the director");
    }
  }
  const made = await git(['worktree', 'add', '--quiet', '--no-track', '-b', branch, worktree, from === undefined ? base : from.sha]);
  if (made.code !== 0) refuse(`git couldn't make the worktree: ${oneLine(made.stderr || made.stdout || 'no reason given', 200)}`);
  try {
    writeBaseline(ctx.project, work, worktree, { now: ctx.now, platform: ctx.platform });
  } catch (error) {
    ctx.say(`The record of the worktree's agent files couldn't be written, so its wakes wait for the director: ${oneLine(error instanceof Error ? error.message : 'unknown error', 200)}`);
  }
}

// The files of an ended run that the status reads, set aside when the work starts again.
const ENDED_FILES = Object.freeze(['report.md', 'pr.json', 'plan.json', 'status.json', 'checked.json']);

// Work queued again after its feature closed (ruling R102) starts in the
// worktree and on the branch its closed feature recorded, so its session
// carries on from what the ended run left (a bug's reproduction test, say).
// Both must be the ones a start makes, and still there as they were left;
// otherwise it is refused. What the ended run kept for the status (its report,
// pull request, plan, status and the hook's stamp) is moved to
// ended/<n>/ in the feature folder, so the status starts again from nothing;
// questions and rulings stay, so question ids keep counting up and no ruling
// is lost. Returns the folder they went to, or null when there was nothing.
function reuseWorktree(work, existing, worktree, branch) {
  if (existing.worktree !== worktree || existing.branch !== branch) {
    refuse(`${work}'s closed feature recorded another worktree or branch, so it can't start again there: ask the director`);
  }
  if (!lstatOf(worktree)?.isDirectory() || !safeFeatureFolder(worktree)) refuse(`${work}'s worktree ${worktree} isn't there as its feature left it: ask the director`);
  if (branchOf(worktree) !== branch) refuse(`${work}'s worktree isn't on ${branch}: ask the director`);
  const dir = featurePaths(worktree).dir;
  const files = ENDED_FILES.filter((name) => lstatOf(path.join(dir, name)) !== null);
  if (files.length === 0) return null;
  let n = 1;
  while (lstatOf(path.join(dir, 'ended', String(n))) !== null) n += 1;
  const into = realFolders(dir, ['ended', String(n)]);
  for (const name of files) fs.renameSync(path.join(dir, name), path.join(into, name));
  return into;
}

async function startSession(ctx, work, worktree, config) {
  let started;
  try {
    started = await ctx.waker(config).startFeature({ work, worktree });
  } catch (error) {
    refuse(`The ${work} session wasn't started: ${oneLine(error instanceof Error ? error.message : 'unknown error', 200)}`);
  }
  if (started?.printed !== true) ctx.say(`Started the ${work} session.`);
}

async function start(ctx, work, rest) {
  const found = flagsOf(rest, ['goal', 'done', 'appetite-sessions', 'appetite-tokens', 'ruling', 'plan', 'slices', 'foreman-session'], 'start');
  const desktop = (await ctx.route()) === 'desktop';
  const views = await ctx.views();
  const entry = views.work[work];
  if (!isPlain(entry?.work?.data)) refuse(`There is no work named ${work} in state`);
  const lane = entry.work.data.lane;
  if (atTheHelm(ctx, work)) return;
  ctx.refuseHalted(views, `${work} can't start`, lane);
  const config = await ctx.config();

  const existing = featureOf(views, work);
  // A feature that closed before the work was recorded again starts afresh (R102).
  const again = existing !== null && queuedAgain(views, work);
  if (existing !== null && !again) {
    // Recorded, but stopped before its session began (STOP, say): start the session only.
    if (existing.step === 'started' && lstatOf(sessionFile(ctx.project, work)) === null) {
      const worktree = worktreeOf(ctx.project, views, work);
      ctx.say(`${work} was started already, but its session had not begun.`);
      if (desktop) await offer(ctx, work, { views, found, text: await recordedText(ctx, work, worktree), worktree });
      else await startSession(ctx, work, worktree, config);
      return;
    }
    ctx.say(`${work} was started already (it is at ${existing.step}).`);
    return;
  }
  // On the Desktop route with no `cwd` on an offer, the record waits for the builder's own worktree: an offer made and not
  // taken up is not made twice.
  if (desktop && !ctx.findings.cwdOnOffer && readBuilder(ctx.project, work) === null && readPending(ctx.project, work, { now: ctx.now, fresh: true }) !== null) {
    ctx.say(`${work} was offered already: the foreman starts nothing more until the builder has started or the offer is 30 minutes old.`);
    return;
  }

  // The brief's fields, all checked before anything is made.
  // Work the director's press on the by-hand card approved has fixed words for its goal and done lines (never a model's).
  const byHand = entry.approval?.byHand === true;
  const goal = byHand ? HAND_GOAL : needed(found, 'goal');
  const done = byHand ? [...HAND_DONE] : (found.done ?? []).map((d) => d.trim()).filter((d) => d !== '');
  if (done.length === 0) refuse('Give the done contract: --done "<line>", once for each line');
  const appetite = { sessions: wholeNumber(found, 'appetite-sessions', 'sessions'), tokens: wholeNumber(found, 'appetite-tokens', 'tokens') };
  const rulings = [...new Set(found.ruling ?? [])].map((id) => {
    const r = views.rulebook.find((x) => x?.id === id);
    if (!r || r.status !== 'accepted') refuse(`${oneLine(id, 60)} is not an accepted ruling in the rulebook`);
    return { id, words: String(r.words ?? '') };
  });
  const plan = single(found, 'plan')?.trim();
  const slicesText = single(found, 'slices');
  if (slicesText !== undefined && !/^[1-9][0-9]{0,3}$/.test(slicesText)) refuse('--slices is a whole number of slices, from 1');
  const slices = slicesText === undefined ? undefined : Number(slicesText);
  // The brief's plan comes before the one the session records, so a brief that
  // named one could never move on to slice 2 (R87, R88).
  if (plan && slices > 1) refuse('--plan names one plan, so it can\'t be given for work in several slices: each slice\'s plan is recorded by its session');
  // The approved document, which the brief names as the spec (build-loop design, section 13).
  const approved = approvedDocument({ checkout: checkoutOf(ctx.project), views, work });
  if (approved?.problem) refuse(`${work}'s approved document ${approved.problem}, so it was not started: ask the director`);
  // A change the director has not yet answered holds the work, as the wake says; recording the work again lets it go.
  if (documentOf(ctx.project, views, work)?.drift?.pending) refuse(`${work} can't start: the director has not yet answered the change card for it. If the director no longer wants the change, the front desk records the work again`);
  // The brief carries no models: the watcher gives each wake the column in force (design section 14.6).
  // `routing` stays in the brief's shape, empty, so an older brief's is still read (and ignored).
  const fields = {
    v: 1, work, lane, version: 1, goal, done, appetite, rulings, routing: {}, shownFirst: entry.approval?.shownFirst === true,
    ...(plan ? { plan } : {}), ...(slices ? { slices } : {}),
    ...(entry.work.data.from === undefined ? {} : { from: entry.work.data.from }),
    ...(approved ? { approved: approved.hash } : {}),
  };
  let text;
  try {
    // A session whose agent runs Wheelhouse's commands by launcher (scripts/lib/launchers.js) is briefed with them.
    const launchers = runsByLauncher(config);
    text = renderBrief({ fields, pluginRoot: ctx.pluginRoot, windowsBuilds: windowsBuildsOf(ctx, views, config), launchers });
  } catch (error) {
    refuse(`The brief can't be written: ${oneLine(error.message, 200)}`);
  }

  // The queue: work it lets start, or small or feature work held for pace or a dependency (R60, R89).
  // At Lean and Lightest, one builds at a time beside pace (design section 14.6).
  const q = queueToStart(views, { now: ctx.now, builderCap: builderCapOf(views, config, ctx.now) });
  let held = null;
  if (!q.start.includes(work)) {
    const why = q.hold.find((h) => h.work === work)?.why ?? 'unknown';
    if (!(['pace', 'dependency'].includes(why) && PLANS_WHILE_HELD.includes(lane))) refuse(`${work} can't start: ${whyText(why)}`);
    held = why;
  }

  if (desktop && !ctx.findings.cwdOnOffer) {
    keepPending(ctx.project, work, { text, hash: briefHash(text), ...(approved ? { approved: { text: approved.text, hash: approved.hash } } : {}), held, now: ctx.now });
    await offer(ctx, work, { views, found, text });
    if (held !== null) ctx.say(`It is held (${whyText(held)}), so its session plans and then waits.`);
    return;
  }
  const checkout = checkoutOf(ctx.project);
  const worktree = path.join(checkout, '.claude', 'worktrees', work);
  const branch = `feature/${work}`;
  if (fields.from !== undefined) await checkReadyMade(ctx, work, checkout, branch, fields.from, again);
  if (again) {
    const set = reuseWorktree(work, existing, worktree, branch);
    ctx.say(`${work} closed and was queued again: it starts afresh in its worktree ${worktree} on ${branch}${set === null ? '' : `, with what the run before left for its status set aside in ${set}`}.`);
  } else {
    await makeWorktree(ctx, work, checkout, worktree, branch, fields.from);
    ctx.say(`Made the worktree ${worktree} on ${branch}${fields.from === undefined ? '' : `, from the ready-made change ${short(fields.from.sha)}`}.`);
  }
  try {
    ensureIgnored(worktree, { mainCheckout: checkout });
  } catch (error) {
    refuse(oneLine(error.message, 200));
  }
  realFolders(worktree, ['.wheelhouse', 'feature']);
  if (!safeFeatureFolder(worktree)) refuse("The worktree's feature folder isn't a real folder inside it");
  if (approved) {
    placeApproved(worktree, approved.text);
    ctx.say('Copied the approved document into the worktree.');
  }
  writeWhole(featurePaths(worktree).brief, text);
  const hash = briefHash(text);
  await ctx.write('feature', { work, step: 'started', worktree, branch, brief: hash, ...(slices ? { slice: { n: 1, m: slices } } : {}) });
  ctx.say(`Wrote the brief (version 1, ${short(hash)}) and recorded ${work} as started.`);
  if (held !== null) ctx.say(`It is held (${whyText(held)}), so its session plans and then waits.`);
  if (desktop) await offer(ctx, work, { views, found, text, worktree });
  else await startSession(ctx, work, worktree, config);
}

// The brief the piece's worktree holds, read back for an offer made again.
async function recordedText(ctx, work, worktree) {
  const text = readCapped(featurePaths(worktree).brief, BRIEF_BYTES);
  if (typeof text !== 'string') refuse(`${work}'s brief can't be read`);
  return text;
}

// The Desktop route: nothing is started here. The foreman is given the one line to start the builder with: its title and
// prompt, built from the record (never from a wake file), and the set `start_session` options (scripts/foreman/desktop-start.js).
async function offer(ctx, work, { views, found, text, worktree, resume = false }) {
  const given = single(found, 'foreman-session');
  if (given !== undefined && !/^[A-Za-z0-9_-]{8,64}$/.test(given)) refuse('--foreman-session is the foreman\'s own session id');
  const start = builderStart({
    project: ctx.project, work, title: views.work[work]?.work?.data?.title, brief: text, findings: ctx.findings, foremanSessionId: given, worktree, resume,
  });
  ctx.say(`Desktop offer: ${JSON.stringify(start)}`);
}

// A stopped builder on the Desktop route, started afresh (design section 7.5): `send_message` failed, so the foreman asks for the
// offer of a new session in the piece's own worktree, which reads the record and carries on. The same checks as a start: the
// piece is at no helm, and the offer is built from the record, never from a wake file.
async function resumeOffer(ctx, work, rest) {
  const found = flagsOf(rest, ['foreman-session'], 'resume-offer');
  if ((await ctx.route()) !== 'desktop') refuse('resume-offer is for the Desktop route: on the background route the watcher resumes a session itself');
  const views = await ctx.views();
  if (!isPlain(views.work[work]?.work?.data)) refuse(`There is no work named ${work} in state`);
  if (atTheHelm(ctx, work)) return;
  const existing = featureOf(views, work);
  if (existing === null || existing.step === 'closed' || typeof existing.worktree !== 'string' || typeof existing.session !== 'string') refuse(`${work} has no session to resume: it never started on Desktop, or it has closed`);
  const worktree = existing.worktree;
  if (!plainWorktreePath(worktree) || !lstatOf(worktree)?.isDirectory()) refuse(`The ${work} worktree isn't there to resume in`);
  // One fresh start at a time, and none once one came up outside the piece's folder: offering again would only loop.
  const kept = readResume(ctx.project, work);
  if (kept !== null && kept.session === existing.session) {
    if (kept.missed) {
      ctx.say(`Nothing to do: ${work} couldn't be carried on in its own folder after Desktop closed, so it waits for the director.`);
      return;
    }
    if (ctx.now().getTime() - Date.parse(kept.at) < OFFER_FRESH_MS) {
      ctx.say(`Nothing to do: a fresh start for ${work} was offered at ${kept.at}. Run act builder-started ${work} after its first turn.`);
      return;
    }
  }
  const text = await recordedText(ctx, work, worktree);
  keepResume(ctx.project, work, { session: existing.session, worktree, now: ctx.now });
  await offer(ctx, work, { views, found, text, worktree, resume: true });
}

// The session id kept for the piece (its transcript id, as its own hook sees it), or null.
function readSessionId(project, work) {
  try {
    const kept = JSON.parse(fs.readFileSync(sessionFile(project, work), 'utf8'));
    return typeof kept?.sessionId === 'string' ? kept.sessionId : null;
  } catch {
    return null;
  }
}

// --- builder-started ---

// A fresh start offered after Desktop closed came up outside the piece's own worktree: Desktop didn't open it in the folder it
// was given, so its hook recorded it elsewhere or not at all. The session is not kept, no fresh start is offered again for the
// piece (that would only repeat), and the director is told once, in plain words; the piece waits for them.
async function missedResume(ctx, work, existing, resumed, stray) {
  keepResume(ctx.project, work, { session: resumed.session, worktree: resumed.worktree, missed: true, now: ctx.now });
  await ctx.write('note', { about: 'engine', words: `Claude Desktop didn't open ${work}'s new session in that piece's own folder, so it can't carry on by itself after Desktop closed. It waits for you: take the helm of ${work} from the front desk to carry it on.` });
  ctx.say(`${work}'s fresh start came up ${stray === null ? 'outside its own worktree' : `in another worktree (${stray.worktree})`}, not ${existing.worktree}, so its session was not kept and the director has been told. Stop and archive that new session, then run the wait command with --ended ${work}. No more fresh starts are offered for ${work}.`);
}

// The builder Desktop started has adopted its worktree (its own hook recorded the session, folder and branch from the marker
// line of its first prompt): the piece is recorded as started there, its brief is written into it, and its session is kept so
// a wake finds it.
async function builderStarted(ctx, work, rest) {
  const found = flagsOf(rest, ['session'], 'builder-started');
  // The `local_` id Desktop gave the session: a message is sent to it, where the transcript id the hook records finds no session.
  // The session file keeps it as `localId`; its `sessionId` stays the transcript id, which every other reader of the file reads.
  const local = single(found, 'session');
  if (local !== undefined && !/^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(local)) refuse('--session is the local_ id Desktop gave the builder\'s session');
  const sessionKept = (record) => ({ sessionId: record.sessionId, ...(local === undefined ? {} : { localId: local }) });
  const views = await ctx.views();
  if (!isPlain(views.work[work]?.work?.data)) refuse(`There is no work named ${work} in state`);
  const existing = featureOf(views, work);
  if (existing !== null && existing.step !== 'closed' && typeof existing.worktree === 'string' && typeof existing.session === 'string') {
    // A session started afresh after Desktop closed (resume-offer): the new session is kept for the same worktree, so a wake finds
    // it. One that came up in any other worktree is not this piece's.
    const again = readBuilder(ctx.project, work);
    const fresh = again !== null && again.sessionId !== existing.session && again.endedAt === undefined && readSessionId(ctx.project, work) !== again.sessionId;
    const same = fresh && path.resolve(again.worktree) === path.resolve(existing.worktree);
    if (same) {
      fs.mkdirSync(path.dirname(sessionFile(ctx.project, work)), { recursive: true });
      writeJsonFile(sessionFile(ctx.project, work), { ...sessionKept(again), worktree: existing.worktree, at: ctx.now().toISOString() });
      dropResume(ctx.project, work);
      ctx.say(`${work} resumed in its own worktree, and its new session is kept.`);
      return;
    }
    const resumed = readResume(ctx.project, work);
    if (resumed !== null && !resumed.missed && resumed.session === existing.session) {
      await missedResume(ctx, work, existing, resumed, fresh ? again : null);
      return;
    }
    if (fresh) refuse(`The ${work} builder started in another worktree (${again.worktree}), not the piece's own, so its session was not kept`);
    ctx.say(`${work} was recorded as started already.`);
    return;
  }
  const record = readBuilder(ctx.project, work);
  if (record === null) refuse(`No builder has started for ${work} yet: its session records its worktree at its first prompt`);
  const checkout = checkoutOf(ctx.project);
  const worktree = record.worktree;
  if (!plainWorktreePath(worktree) || !inWorktreesFolder(checkout, worktree) || !lstatOf(worktree)?.isDirectory()) {
    refuse(`The ${work} builder's worktree isn't inside the project's .claude/worktrees folder, which Wheelhouse's records and guards need`);
  }
  const pending = readPending(ctx.project, work);
  if (pending === null) refuse(`${work} has no offer waiting: start it with act start first`);
  try {
    ensureIgnored(worktree, { mainCheckout: checkout });
  } catch (error) {
    refuse(oneLine(error.message, 200));
  }
  realFolders(worktree, ['.wheelhouse', 'feature']);
  if (!safeFeatureFolder(worktree)) refuse("The worktree's feature folder isn't a real folder inside it");
  if (pending.approved) placeApproved(worktree, pending.approved.text);
  writeWhole(featurePaths(worktree).brief, pending.text);
  const hash = briefHash(pending.text);
  if (hash !== pending.hash) refuse(`${work}'s kept brief doesn't match its hash, so nothing was recorded`);
  await ctx.write('feature', { work, step: 'started', worktree, branch: record.branch, session: record.sessionId, brief: hash });
  fs.mkdirSync(path.dirname(sessionFile(ctx.project, work)), { recursive: true });
  writeJsonFile(sessionFile(ctx.project, work), { ...sessionKept(record), worktree, at: ctx.now().toISOString() });
  dropPending(ctx.project, work);
  ctx.say(`Recorded ${work} as started in ${worktree} on ${record.branch}, and wrote its brief there.`);
}

// --- plan-ready, build, pause, resume ---

// The next slice, when the slice in hand has merged (pr.json marks the merge of
// the plan the feature recorded) and this is another plan; otherwise undefined.
function nextSlice(worktree, f, plan) {
  const s = f.slice;
  if (!isPlain(s) || !Number.isInteger(s.n) || !Number.isInteger(s.m) || s.n >= s.m) return undefined;
  const kept = readPrRecord(worktree);
  return kept?.merged === true && kept.plan !== null && kept.plan === f.plan && plan !== f.plan ? { n: s.n + 1, m: s.m } : undefined;
}

// What a paused event keeps from the pause before it: why it was paused.
const pausedFields = (f) => (f.step === 'paused' ? { pausedFor: pausedBy(f) } : {});

async function planReady(ctx, work, rest) {
  flagsOf(rest, [], 'plan-ready');
  const views = await ctx.views();
  const f = liveFeature(views, work);
  const lane = laneOf(views, work);
  if (NO_PLAN.includes(lane)) refuse(`${work} is ${lane} work, which has no plan`);
  const worktree = worktreeOf(ctx.project, views, work);
  let read;
  try {
    // Only from the brief the foreman recorded: a plan is never taken from one the session changed.
    read = planOf(worktree, { recorded: recordedBriefOf(ctx.project, work) });
  } catch (error) {
    if (error instanceof TamperedBrief) refuse(`${work}: ${error.message}, so its plan was not read: ask the director`);
    if (error instanceof ForemanError) refuse(`${work}'s plan can't be read: ${error.message}`);
    throw error;
  }
  const slice = nextSlice(worktree, f, read.plan);
  const unchanged = f.plan === read.plan && same(f.files, read.files) && slice === undefined;
  if (f.step === 'building' && unchanged) {
    ctx.say(`${work} is building this plan already. Nothing to do.`);
    return;
  }
  // The slice in hand's pull request is still open: the next plan waits, unrecorded,
  // so the slice can move on once it merges (R88).
  const ownPr = openPrWait(worktree);
  if (ownPr !== null) {
    ctx.say(`${work} waits: ${ownPr}.`);
    return;
  }
  const data = { ...carried(f), plan: read.plan, files: read.files, ...(slice ? { slice } : {}) };
  const recordedLine = `Recorded the plan of ${work}: ${oneLine(read.plan, 120)}, ${plural(read.files.length, 'file')}.`;
  if (f.step === 'paused') {
    if (!unchanged) {
      await ctx.write('feature', { ...data, step: 'paused', ...pausedFields(f) });
      ctx.say(recordedLine);
    }
    ctx.say(`${work} is paused: its plan waits until it is resumed.`);
    return;
  }
  if (!(f.step === 'planned' && unchanged)) {
    await ctx.write('feature', { ...data, step: 'planned' });
    ctx.say(recordedLine);
  }
  await goAhead(ctx, work, { ...data, step: 'planned' });
}

async function build(ctx, work, rest) {
  flagsOf(rest, [], 'build');
  const views = await ctx.views();
  const f = liveFeature(views, work);
  if (atTheHelm(ctx, work)) return;
  const lane = laneOf(views, work);
  if (f.step === 'building') {
    ctx.say(`${work} is building already.`);
    return;
  }
  if (f.step === 'started') {
    refuse(NO_PLAN.includes(lane) ? `${work} is ${lane} work: it builds as soon as it starts` : `${work} has no plan recorded yet: act plan-ready ${work} records it`);
  }
  refuseDirectorsPause(work, f);
  ctx.refuseHalted(views, `${work} can't build`, lane);
  const ownPr = openPrWait(worktreeOf(ctx.project, views, work));
  if (ownPr !== null) {
    ctx.say(`${work} waits: ${ownPr}.`);
    return;
  }
  await resumeOrBuild(ctx, work, f, lane);
}

const refuseDirectorsPause = (work, f) => {
  if (f.step === 'paused' && pausedBy(f) === 'director') refuse(`${work} was paused by the director: only their amendment beginning "Resume" lifts it`);
};

// A planned or paused feature: the go-ahead once its wait clears. A paused
// feature with no plan recorded, in a lane that plans, goes back to planning.
// With `lifted`, the director's pause is over even when the plan still waits:
// it then waits as a planned feature, which the foreman's `build` may lift.
async function resumeOrBuild(ctx, work, f, lane, { lead = '', lifted = false } = {}) {
  if (f.step === 'paused' && !NO_PLAN.includes(lane) && typeof f.plan !== 'string') {
    await ctx.write('feature', { ...carried(f), step: 'started' });
    ctx.say(`${lead}Resumed ${work}: it had no plan yet, so it goes back to planning.`);
    return;
  }
  const went = await goAhead(ctx, work, f, { lead });
  if (!went && lifted && f.step === 'paused') {
    await ctx.write('feature', { ...carried(f), step: 'planned' });
    ctx.say(`${work} is no longer paused; its plan waits as planned work.`);
  }
}

// `why` is `five-hour` for the foreman's own pause (R61) and `director` for an
// amendment's (R80). A director's pause replaces a five-hour one, never the other way.
async function pause(ctx, work, rest, { lead = '', why = 'five-hour' } = {}) {
  flagsOf(rest, [], 'pause');
  const views = await ctx.views();
  const f = liveFeature(views, work);
  if (atTheHelm(ctx, work)) return;
  if (f.step === 'paused' && (pausedBy(f) === 'director' || why === 'five-hour')) {
    ctx.say(`${lead}${work} is paused already.`);
    return;
  }
  await ctx.write('feature', { ...carried(f), step: 'paused', pausedFor: why });
  ctx.say(`${lead}${lead === '' ? 'Paused' : 'paused'} ${work}.`);
}

// `lifted` when the director's amendment says to resume; otherwise only a
// five-hour pause is lifted.
async function resume(ctx, work, rest, { lead = '', lifted = false } = {}) {
  flagsOf(rest, [], 'resume');
  const views = await ctx.views();
  const f = liveFeature(views, work);
  if (atTheHelm(ctx, work)) return;
  if (f.step === 'building') {
    ctx.say(`${lead}${work} is building already.`);
    return;
  }
  if (f.step !== 'paused') {
    if (lifted && f.step === 'planned') {
      await goAhead(ctx, work, f, { lead });
      return;
    }
    refuse(`${work} isn't paused (it is at ${f.step})`);
  }
  if (!lifted) {
    refuseDirectorsPause(work, f);
    ctx.refuseHalted(views, `${work} can't resume`, laneOf(views, work));
  }
  await resumeOrBuild(ctx, work, f, laneOf(views, work), { lead, lifted });
}

// --- questions ---

// The feature's own question line `id`, from its questions file.
function featureQuestion(ctx, views, work, rest) {
  const [id, ...more] = rest;
  if (typeof id !== 'string' || more.length > 0) refuse('Give the question id the wake names: <work> <questionId>');
  const named = questionIdOf(id);
  if (named === null || named.work !== work || named.foreman) refuse(`${oneLine(id, 60)} isn't one of ${work}'s own question ids`);
  liveFeature(views, work);
  const worktree = worktreeOf(ctx.project, views, work);
  const q = readQuestions(featurePaths(worktree).questions, { maxBytes: QUESTIONS_READ_BYTES }).questions.find((x) => x.id === id);
  if (!q) refuse(`${work}'s questions file has no question ${id}`);
  return q;
}

async function question(ctx, work, rest) {
  const views = await ctx.views();
  const q = featureQuestion(ctx, views, work, rest);
  if (q.kind === 'extra-plan') refuse(`${q.id} is an extra plan: act extra-plan ${work} ${q.id}`);
  // A build-command question carries the commands it asks for, which a grant reads from state.
  const data = {
    id: q.id, work, what: q.what, why: q.why, options: q.options, recommendation: q.recommendation, level: q.level,
    ...(q.because === undefined ? {} : { because: q.because }),
    ...(q.holds === undefined ? {} : { holds: q.holds }),
    ...(q.meanwhile === undefined ? {} : { meanwhile: q.meanwhile }),
    ...(q.kind === 'build-command' ? { commands: q.commands } : {}),
  };
  // The question as it stands now: the one recorded under this id, or the latest that replaced it.
  const kept = Object.values(views.questions ?? {}).filter((x) => x?.question?.data?.id === q.id || x?.question?.data?.replaces === q.id)
    .sort((a, b) => String(a.question.at).localeCompare(String(b.question.at))).at(-1);
  const { replaces, ...keptBody } = kept?.question?.data ?? {};
  let at;
  // A decision that doesn't fit the shape is never recorded, so the director never sees it: it goes back to the session that raised
  // it, with what is missing (design section 6.2). One already on file is left as it is.
  const onFile = kept !== undefined && same(keptBody, kept.question.data.id === q.id ? data : { ...data, id: kept.question.data.id });
  const problems = q.kind === 'question' && !onFile ? shapeProblems({ ...q, work }, { older: !q.options.some((o) => o.cost !== undefined || o.undo !== undefined) }) : [];
  if (problems.length > 0) {
    await sendQuestionBack(ctx, views, work, q, problems);
    return;
  }
  if (kept !== undefined && same(keptBody, kept.question.data.id === q.id ? data : { ...data, id: kept.question.data.id })) {
    ctx.say(`Question ${q.id} is recorded already.`);
    at = kept.question.at;
  } else if (kept === undefined) {
    await ctx.write('question', data);
    ctx.say(`Recorded question ${q.id} for the director.`);
    at = ctx.now().toISOString();
  } else {
    // The words changed since it was recorded. A question's id is its card's, so the new words go under a new id, and the
    // earlier question is replaced in the views: the director meets one card, with the words now written.
    const n = Math.max(FOREMAN_QUESTIONS, ...Object.values(views.questions).map((x) => foremanNumber(x.question.data.id, work))) + 1;
    await ctx.write('question', { ...data, id: `q-${work}-${n}`, replaces: q.id });
    ctx.say(`Recorded question ${q.id} again, with its new words, for the director.`);
    at = ctx.now().toISOString();
  }
  await offerUnattended(ctx, views, work, { ...data, at });
}

// Records the session's own plain "stuck" message (cli.js stuck: a line in its questions.jsonl, named here by the time it was
// written) as one note in the state, which the front desk shows once. A message already noted is not written again.
async function stuckNote(ctx, work, rest) {
  const [at, ...more] = rest;
  if (typeof at !== 'string' || more.length > 0) refuse('Give the time the wake names: stuck-note <work> <time>');
  const views = await ctx.views();
  liveFeature(views, work);
  const line = questionTrail(featurePaths(worktreeOf(ctx.project, views, work)).questions, { maxBytes: QUESTIONS_READ_BYTES }).stuck.find((n) => n.at === at);
  if (line === undefined) refuse(`${work}'s questions file has no stuck message written at ${oneLine(at, 40)}`);
  const noted = stateEvents(ctx.project).some((e) => e.kind === 'note' && e.data?.about === 'stuck' && e.data.work === work && e.data.at === at);
  if (noted) {
    ctx.say(`${work}'s stuck message of ${at} is already noted.`);
    return;
  }
  await ctx.write('note', { about: 'stuck', work, at, words: line.why });
  ctx.say(`Noted that ${work}'s session says it is stuck: ${oneLine(line.why, 200)}`);
}

// Sends a decision that fails its shape back to the session that raised it, on its next wake: what is missing, and, after
// STUCK_AFTER failed tries in a row (counted in the session's questions.jsonl), to say it is stuck. Nothing reaches state.
async function sendQuestionBack(ctx, views, work, q, problems) {
  const worktree = worktreeOf(ctx.project, views, work);
  const file = featurePaths(worktree).questions;
  if (lstatOf(file)?.isFile() !== true) refuse(`${work}'s questions file can't be added to`);
  const failures = questionTrail(file, { maxBytes: QUESTIONS_READ_BYTES }).failures + 1;
  const stuck = failures >= STUCK_AFTER
    ? ` That is ${failures} tries in a row that failed: stop trying and send one plain message with \`stuck --why "<what keeps failing>"\`.`
    : ' Ask it again with the shape put right.';
  const id = `shape-back:${work}:${q.id}:${ctx.now().getTime()}`;
  const event = {
    type: 'build', work, id, detail: { next: `Your question ${q.id} wasn't put to the director: ${problems.join(' ')}${stuck}` },
  };
  // The session is woken first, and the try is counted only once it has heard: a wake that fails leaves nothing behind.
  const wake = writeWake(ctx.project, { to: 'feature', work, events: [event], digest: [], dropped: 0 }, { now: ctx.now });
  try {
    await ctx.waker(await ctx.config()).wakeFeature(work, wake);
  } catch (error) {
    fs.rmSync(wake, { force: true });
    refuse(`Question ${q.id} fails its shape (${oneLine(problems.join(' '), 300)}) and ${work}'s session wasn't woken: ${oneLine(error instanceof Error ? error.message : 'unknown error', 200)}`);
  }
  try {
    appendLine(file, { sentBack: true, at: ctx.now().toISOString(), problems });
  } catch {
    refuse(`${work}'s questions file can't be added to`);
  }
  ctx.say(`Question ${q.id} wasn't recorded: it fails its shape. Sent back to ${work}'s session: ${oneLine(problems.join(' '), 300)}`);
}

// --- Build commands on Windows (design section 12.2) ---

// The level of build commands on this computer, in the terms renderBrief takes: null off
// Windows, else `{ level, guardedCommand, shape }`, with the Guarded runner's command where it can
// be given. The level is the one the project's agent runs the session at: an adapter whose sessions
// part has `levelRuns` may run a lower one than buildsLevel reads (the waker gives it the same
// inputs), and the brief names that one. Anything that fails reads Ask. At watcher Shape 2 the
// waker gives a feature session no allow rules (ruling 4), so the brief tells it to ask for a click
// in the session itself, whatever the level.
export function windowsBuildsOf(ctx, views, config) {
  if (ctx.platform !== 'win32') return null;
  const shape = 1;
  let runner = null;
  try {
    runner = guardedCommand({ home: wheelhouseHome(), pluginRoot: ctx.pluginRoot, platform: ctx.platform });
  } catch { /* no runner to name: the brief gives the Ask words */ }
  try {
    const { level } = buildsHere(ctx, views);
    const { levelRuns } = sessionsOfProject(config);
    if (levelRuns === undefined || level === 'ask') return { level, guardedCommand: runner, shape };
    const runs = levelRuns({
      level,
      realUsers: views.settings?.phase?.value === 'launched',
      keysUnreadable: guardedHere(ctx).readsHeld === true,
      hostApproval: hostApprovalReady() === true,
      unattendedConfirmed: level === 'unattended',
      platform: ctx.platform,
    });
    return { level: runs === level ? level : 'ask', guardedCommand: runner, shape };
  } catch {
    return { level: 'ask', guardedCommand: runner, shape };
  }
}

// This computer's Guarded self-test (scripts/windows/low.js): `ready`, a result under a day old
// found the runner low and a write outside the worktree refused; `readsHeld`, it found the helper's
// keys folder unreadable. Anything that can't be read is not ready.
function guardedHere(ctx) {
  try {
    const result = readSelfTest({ home: wheelhouseHome(), now: ctx.now, platform: ctx.platform });
    const { writesHeld, readsHeld } = guardedCardInput(result);
    return { ready: writesHeld, readsHeld };
  } catch {
    return { ready: false, readsHeld: false };
  }
}

// Whether the project is Locked, and buildsLevel for this computer and project. An isLocked that
// throws reads as Locked; lockedByPath itself answers false (not Locked) when it can't tell.
function buildsHere(ctx, views) {
  let locked = true;
  try {
    locked = ctx.isLocked(checkoutOf(ctx.project)) !== false;
  } catch { /* read as Locked */ }
  return { locked, level: buildsLevel({ views, computer: computerId(), locked, guardedReady: guardedHere(ctx).ready }) };
}

// The computer's own date for a time, as "<year>-<month>-<day>", or null.
function localDay(at) {
  const when = at instanceof Date ? at : new Date(at);
  return Number.isNaN(when.getTime()) ? null : `${when.getFullYear()}-${when.getMonth() + 1}-${when.getDate()}`;
}

// The Unattended card's question: its plain lines as the composer writes a question's (the
// question, the design's words on the risk as they are, why it is the director's, what happens
// meanwhile), each on a line of its own, then the line that a Turn on (dangerous) click confirms the
// setting event `settingId` by, then the line that says more is there for the asking. Where Use
// Guarded is offered, `guarded` is the setting event proposing Guarded, and its confirm line and
// that line's reply code line follow (ruling 22): a Use Guarded click confirms that event, and the
// card check asks a card with a set line for its code. What each option says, and which is
// recommended, are in the options' descriptions.
function unattendedQuestion(card, settingId, computer, guarded) {
  const offersGuarded = guarded !== null && card.options.some((o) => o.name === 'guarded');
  return [
    card.what,
    card.risk,
    card.why,
    card.meanwhile,
    unattendedBuildsLine(settingId, computer),
    TO_KNOW_MORE,
    ...(offersGuarded ? [confirmLine(guarded), replyCodeLine(replyCode(confirmLine(guarded)))] : []),
  ].join('\n');
}

// The Unattended card as a card event holds it, for the front desk to ask as it is: its question,
// its own options with what each says (the recommendation marked, as the composer marks it), and
// no set line or reply code of its own, since only a click on Turn on (dangerous) or Use Guarded
// sets the level. `guarded` is the setting event Use Guarded confirms, where it is offered.
export function unattendedCardData(card, settingId, computer, guarded = null) {
  const recommended = card.options.find((o) => o.name === card.recommend);
  return {
    question: unattendedQuestion(card, settingId, computer, guarded),
    header: 'Unattended',
    options: card.options.map((o) => o.label),
    descriptions: card.options.map((o) => (o === recommended ? `Recommended: ${o.says}` : o.says)),
    kind: 'question',
    level: 3,
    line: null,
    code: null,
  };
}

// What stops the Unattended card as `data` holds it reaching the director, as a clause, or null:
// a question past the card's length, or one the card-check hook would refuse. Checked here, where
// the card is written, so a card in the wrong form is never written, whatever the hook does.
export function unattendedCardFault(data) {
  const question = typeof data?.question === 'string' ? data.question : '';
  if (question.length > CARD.chars) return `it would pass ${CARD.chars} characters (it is ${question.length})`;
  const problems = cardProblems(question);
  return problems.length === 0 ? null : `the card ${problems.join('; ')}`;
}

// After a feature's third build-command question recorded in a day (the computer's own date),
// on Windows, outside a Locked project and below Unattended: a setting event proposing
// Unattended for this computer, and where this computer's Guarded self-test passed one proposing
// Guarded, then the Unattended card that confirms either, once a day. Read from state, so running
// it again offers nothing more, and an offer whose card wasn't written gets its card. `asked` is
// the question as recorded, with its time.
async function offerUnattended(ctx, views, work, asked) {
  if (ctx.platform !== 'win32' || !isBuildQuestion(asked)) return;
  try {
    const here = buildsHere(ctx, views);
    if (here.locked || here.level === 'unattended') return;
    const today = localDay(ctx.now());
    if (localDay(asked.at) !== today) return;
    const earlier = Object.values(views.questions).filter((e) => e?.question?.data?.id !== asked.id && e?.question?.data?.work === work
      && isBuildQuestion(e.question.data) && localDay(e.question.at) === today);
    if (earlier.length + 1 < 3) return;

    const computer = computerId();
    const key = settingKey(computer);
    const events = stateEvents(ctx.project);
    const offers = events.filter((e) => e.kind === 'setting' && e.computer === computer && e.data?.key === key
      && e.data?.value === 'unattended' && localDay(e.at) === today);
    const carded = (id) => events.some((e) => e.kind === 'card' && typeof e.data?.question === 'string'
      && e.data.question.includes(unattendedBuildsLine(id, computer)));
    if (offers.some((e) => carded(e.id))) return;
    const settingId = offers.at(-1)?.id ?? await ctx.write('setting', { key, value: 'unattended' });
    const guarded = guardedHere(ctx);
    let guardedEvent = null;
    if (guarded.ready) {
      guardedEvent = events.filter((e) => e.kind === 'setting' && e.computer === computer && e.data?.key === key
        && e.data?.value === 'guarded' && localDay(e.at) === today).at(-1) ?? null;
      if (guardedEvent === null) {
        const data = { key, value: 'guarded', words: GUARDED_SETTING_WORDS };
        guardedEvent = { kind: 'setting', id: await ctx.write('setting', data), data };
      }
    }
    const card = UNATTENDED_CARD({ guardedReady: guarded.ready, readsHeld: guarded.readsHeld });
    const data = unattendedCardData(card, settingId, computer, guardedEvent);
    const fault = unattendedCardFault(data);
    if (fault !== null) {
      ctx.say(`The Unattended card wasn't written, so the Crew keeps asking: ${fault}.`);
      return;
    }
    await ctx.write('card', data);
    ctx.say('Offered the director the Unattended card for build commands on this computer.');
  } catch (error) {
    ctx.say(`The Unattended card wasn't offered: ${oneLine(error instanceof Error ? error.message : 'unknown error', 200)}. It is offered with the next build-command question.`);
  }
}

// The work id of an extra plan: `<work>-x<n>` for the question q-<work>-<n>,
// with the work's part cut and six characters of the question id's hash put
// in when that would pass 40 characters.
export function extraPlanId(work, questionId) {
  const n = questionIdOf(questionId)?.n ?? 0;
  const suffix = `-x${n}`;
  if (work.length + suffix.length <= 40) return `${work}${suffix}`;
  const hash = crypto.createHash('sha256').update(questionId).digest('hex').slice(0, 6);
  return `${work.slice(0, 40 - suffix.length - hash.length - 1).replace(/-+$/, '')}-${hash}${suffix}`;
}

async function extraPlan(ctx, work, rest) {
  const views = await ctx.views();
  const q = featureQuestion(ctx, views, work, rest);
  if (q.kind !== 'extra-plan') refuse(`${q.id} is a question for the director: act question ${work} ${q.id}`);
  const parent = views.work[work]?.work?.data;
  if (!isPlain(parent)) refuse(`There is no work named ${work} in state`);
  const id = extraPlanId(work, q.id);
  const there = views.work[id]?.work?.data;
  if (isPlain(there)) {
    if (there.parent !== work) refuse(`The id ${id} is taken by other work`);
    ctx.say(`${id} is queued already.`);
    return;
  }
  const title = oneLine(q.what, 200);
  await ctx.write('work', {
    id, title, lane: parent.lane, visible: parent.visible === true, dependsOn: [], ...(isPlain(parent.doc) ? { doc: parent.doc } : {}), parent: work,
  });
  const free = NO_PLAN.includes(parent.lane) && parent.visible !== true;
  ctx.say(`Queued ${id} (${parent.lane}), an extra plan of ${work}: ${title}.`);
  ctx.say(`Its plan is ${oneLine(q.plan, 120)} in ${work}'s worktree. ${free ? 'It may start without an approval.' : "It needs the director's approval to start."}`);
}

// What a foreman's question may be about, so a wake that finds the same refusal again raises no second card.
const ABOUTS = ['start', 'merge'];

// The foreman's unanswered question about `about` among `asked`, or undefined.
const openAbout = (asked, about) => asked.find((q) => q.answer === null && q.question.data.about === about);

const foremanNumber = (id, work) => {
  const named = questionIdOf(id);
  return named !== null && named.work === work && named.foreman ? named.n : null;
};

// Reads what `ask` takes; a refusal ends with a command that runs.
function askArguments(work, rest) {
  try {
    const found = flagsOf(rest, ['what', 'why', 'option', 'recommend', 'level', 'about'], 'ask');
    const what = needed(found, 'what');
    const why = needed(found, 'why');
    const recommendation = needed(found, 'recommend');
    const level = needed(found, 'level');
    if (!/^[1-4]$/.test(level)) refuse('--level is a decision level from 1 to 4');
    const about = single(found, 'about');
    if (about !== undefined && !ABOUTS.includes(about)) refuse('--about is start, for a question about work that could not start, or merge, for one about a pull request that was not merged');
    return { what, why, recommendation, level, about, options: optionsOf(found, recommendation) };
  } catch (error) {
    if (error instanceof ForemanError) refuse(`${error.message}. Type it on one line, like this: ${askExample(work)}`);
    throw error;
  }
}

async function ask(ctx, work, rest) {
  const {
    what, why, recommendation, level, about, options,
  } = askArguments(work, rest);
  const views = await ctx.views();
  if (!isPlain(views.work[work]) && featureOf(views, work) === null) refuse(`There is no work named ${work} in state`);

  const asked = Object.values(views.questions).filter((q) => isPlain(q?.question?.data) && foremanNumber(q.question.data.id, work) !== null);
  const body = { what, why, options, recommendation, level: Number(level), ...(about === undefined ? {} : { about }) };
  const bodyOf = (d) => ({ what: d.what, why: d.why, options: d.options, recommendation: d.recommendation, level: d.level, ...(d.about === undefined ? {} : { about: d.about }) });
  const again = asked.find((q) => q.answer === null && same(bodyOf(q.question.data), body));
  if (again) {
    ctx.say(`The director was asked this already: ${again.question.data.id}.`);
    return;
  }
  // Each wake that finds a start or a merge refused again would raise a new card, worded afresh, so one question about the
  // start, and one about the merge, stands until the director answers it. A question about anything else is raised as it comes.
  const open = about === undefined ? undefined : openAbout(asked, about);
  if (open) {
    ctx.say(`The director was asked about ${work} already: ${open.question.data.id}. It waits for their answer.`);
    return;
  }
  const n = Math.max(FOREMAN_QUESTIONS, ...asked.map((q) => foremanNumber(q.question.data.id, work))) + 1;
  const id = `q-${work}-${n}`;
  // A question no card could carry would wait for ever unasked: refused by the composer's own rules.
  const problem = questionProblem({ id, work, ...body });
  if (problem !== null) refuse(`This question can't be put to the director as a card, so it wasn't asked: ${problem}`);
  await ctx.write('question', { id, work, ...body });
  ctx.say(`Asked the director: ${id}.`);
}

// --- amend ---

// The amendment of `work` whose hash is `hash`, as the director approved it
// with a signed click: `{ change, at }`, or null. Read from the private record,
// as the views read it. Each wake names its amendment by hash, so one landing
// while another waits is never lost: each is applied in turn.
function approvedAmendment(unique, work, hash) {
  const enrolled = readEnrolled();
  const changes = unique.filter((e) => e.kind === 'amendment' && e.data?.work === work && typeof e.data.change === 'string' && e.data.hash === hash);
  if (changes.length === 0) return null;
  const click = unique.filter((e) => e.kind === 'action' && e.data?.action === 'amend' && e.data.work === work && e.data.hash === hash && verify(e, enrolled)).at(-1);
  if (!click) return null;
  return { change: changes.at(-1).data.change, at: click.at };
}

// An entry of "What changed" without its version: the same change on the same day.
const entryKey = (line) => line.replace(/ \(version \d+\):/, ':');
const changeEntries = (text) => {
  const section = /(?:^|\n)# What changed\r?\n([\s\S]*?)(?=\r?\n# |(?![\s\S]))/.exec(text);
  return section ? section[1].split(/\r?\n/).filter((l) => l.startsWith('- ')).map(entryKey) : [];
};

async function amend(ctx, work, rest) {
  const [wanted, ...more] = rest;
  if (typeof wanted !== 'string' || !HASH.test(wanted) || more.length > 0) refuse('Give the amendment\'s hash the wake names: amend <work> <hash>');
  const views = await ctx.views();
  const events = stateEvents(ctx.project);
  const amendment = approvedAmendment(events, work, wanted);
  if (amendment === null) refuse(`There is no amendment ${short(wanted)} of ${work} the director has approved`);
  // Not started yet: the approval carries over to the amended document, which the start reads.
  if ((featureOf(views, work) === null || queuedAgain(views, work)) && isPlain(views.work[work])) {
    ctx.say(`${work} has not started. Nothing to do: the start reads the amended document.`);
    return;
  }
  // Finished work takes no change: a closed feature, or one whose builder has finished or whose pull request has merged.
  if (featureOf(views, work)?.step === 'closed') refuse(`${work} has finished; the change becomes a new work, not an amendment of this one. Ask the director: act ask`);
  let builderDone = false;
  try { builderDone = builderFinished(worktreeOf(ctx.project, views, work), featureOf(views, work)); } catch { /* an unreadable worktree is not finished */ }
  if (builderDone) refuse(`${work} has finished (its builder is done or its pull request merged); the change becomes a new work, not an amendment of this one. Ask the director: act ask`);
  const f = liveFeature(views, work);
  const word = amendment.change.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z]/g, '');
  if (word === 'pause') {
    await pause(ctx, work, [], { lead: 'The amendment says to pause: ', why: 'director' });
    return;
  }
  if (word === 'resume') {
    await resume(ctx, work, [], { lead: 'The amendment says to resume: ', lifted: true });
    return;
  }

  const worktree = worktreeOf(ctx.project, views, work);
  const file = featurePaths(worktree).brief;
  const text = readCapped(file, BRIEF_BYTES);
  if (text === null) refuse(`${work}'s brief can't be read`);
  // The brief must be the one the foreman recorded (from state, as the watcher
  // judges it): an amendment never takes in a change the session made. The
  // file may also be the one recorded before, when this amendment's hash was
  // recorded and the file not yet written.
  const recorded = recordedBriefs(events).get(work) ?? { recorded: null, before: null };
  const found = briefHash(text);
  let next;
  try {
    next = amendBrief(text, { change: amendment.change, now: new Date(amendment.at) });
  } catch (error) {
    refuse(`${work}'s brief can't be amended: ${oneLine(error.message, 200)}`);
  }
  const hash = briefHash(next);
  const [entry] = changeEntries(next);
  if (found === recorded.recorded && changeEntries(text).includes(entry)) {
    ctx.say(`${work}'s brief has this amendment already.`);
    return;
  }
  const midway = recorded.recorded === hash && found === recorded.before;
  if (found !== recorded.recorded && !midway) refuse(`${work}'s brief isn't the one recorded, so it was not amended: ask the director`);
  // The hash first, then the file (R41): a repeat after a stop in between records nothing more.
  if (recorded.recorded !== hash) await ctx.write('feature', { ...carried(f), step: f.step, ...pausedFields(f), brief: hash });
  if (!safeFeatureFolder(worktree)) refuse("The worktree's feature folder isn't a real folder inside it");
  writeWhole(file, next);
  ctx.say(`Amended ${work}'s brief to version ${parseBrief(next).fields.version} (${short(hash)}); its session is woken with brief-changed.`);
}

// --- restore and reapprove ---

// The drifted document of work not started, for `restore` and `reapprove`: `{ entry, doc, approved }`, where `approved`
// is the hash the director approved. Refuses work that has started, one with no document, one whose document is not
// the approved one, and one whose change still waits for its card.
function driftedDocument(ctx, views, work) {
  const entry = views.work[work];
  if (!isPlain(entry?.work?.data)) refuse(`There is no work named ${work} in state`);
  if (currentFeatureOf(views, work) !== null) refuse(`${work} has started, so its document is not restored or approved again here`);
  const doc = documentOf(ctx.project, views, work);
  if (doc === null) refuse(`${work} names no document`);
  // Work that needs approval and has none is decided by its approval card; the work event's hash stands only for work that starts without one.
  if (entry.approval === undefined && needsApprovalOfWork(entry.work.data)) refuse(`${work} has no approval yet, so there is nothing to restore or re-approve: its approval card decides it.`);
  if (doc.drift === null) refuse(`${work}'s document ${doc.problem ?? 'is the one the director approved'}, so there is nothing to restore or approve again`);
  if (doc.drift.pending) refuse(`${work}'s document ${doc.problem}`);
  return { entry, doc, approved: typeof entry.approval?.hash === 'string' ? entry.approval.hash : entry.work.data.doc.hash };
}

async function restore(ctx, work, rest) {
  if (rest.length > 0) refuse('restore takes only the work id');
  const { doc, approved } = driftedDocument(ctx, await ctx.views(), work);
  if (insideCheckout(checkoutOf(ctx.project), doc.file) === null) refuse(`${work}'s document is outside the main checkout, so it was not restored`);
  const text = approvedText(ctx.project, approved);
  if (text === null) refuse(`No copy of the approved text was kept for ${work} (${short(approved)}): re-approve the change, or ask the director`);
  // The drifted text is kept under its own hash before it is overwritten, so it can be got back.
  const drifted = readCapped(doc.file, 1024 * 1024);
  if (drifted !== null) keepApprovedText(ctx.project, drifted);
  installText(doc.file, text);
  ctx.say(`Restored ${work}'s document to the text the director approved (${short(approved)}).`);
}

async function reapprove(ctx, work, rest) {
  if (rest.length > 0) refuse('reapprove takes only the work id');
  const views = await ctx.views();
  const entry = views.work[work];
  const recorded = entry?.work?.data;
  const said = (hash) => (needsApprovalOfWork(recorded)
    ? `Recorded the changed document of ${work} (${short(hash)}). It has no approval yet: the First Mate offers its approval card.`
    : `Recorded the changed document of ${work} (${short(hash)}). Its lane starts without an approval card, so it starts from this text.`);
  // The latest work event holds the document's text already (no approval stands for it): nothing more to record.
  if (isPlain(recorded?.doc) && entry.approval === undefined && currentFeatureOf(views, work) === null && documentOf(ctx.project, views, work)?.problem === null) {
    ctx.say(said(recorded.doc.hash));
    return;
  }
  const { doc } = driftedDocument(ctx, views, work);
  const text = readCapped(doc.file, 1024 * 1024);
  if (text === null) refuse(`${work}'s document can't be read`);
  const hash = briefHash(text);
  await ctx.write('work', { ...recorded, doc: { path: recorded.doc.path, hash } });
  ctx.say(said(hash));
}

// --- merge and close ---

// The feature's status rebuilt from its files, and written when it changed,
// as the status hook does (scripts/hooks/feature-status.js), with the slice
// and the answered questions from the views this command read. The hook runs
// only in the feature's own session, which sleeps once its pull request is
// open, so after a merge only this moves the status on: to the next slice's
// plan (plan-ready) or to done (report), which the watcher reads.
function writeFeatureStatus(ctx, views, work, worktree) {
  if (!safeFeatureFolder(worktree)) throw new Error("the worktree's feature folder isn't a real folder inside it");
  const answered = new Set(Object.entries(views.questions).filter(([, q]) => isPlain(q?.answer)).map(([id]) => id));
  const slice = validSlice(featureOf(views, work)?.slice);
  const next = buildStatus({
    worktree, now: ctx.now, feature: loadFeature(worktree), answered: () => answered, slice: () => slice,
  });
  const file = featurePaths(worktree).status;
  if (!sameStatus(readStatus(file), next)) writeStatus(file, next);
  return next;
}

const FULL_COMMIT = /^[0-9a-f]{40}$/;

// The director's CI push the update-branch refusal names, when that is all it lacks, or null.
function ciPushNeeded(answer) {
  const c = answer.ciPush;
  return isPlain(c) && typeof c.branch === 'string' && c.branch !== '' && typeof c.sha === 'string' && FULL_COMMIT.test(c.sha) ? c : null;
}

// The director's approval the merge refusal names, when it is the only condition unmet (one
// reason, and the need names this pull request and a full commit), or null: anything else unmet
// is put to the director as before.
function approvalNeeded(answer, pr) {
  const needs = answer.needs;
  if (!isPlain(needs) || Object.keys(needs).length !== 1 || !Array.isArray(answer.reasons) || answer.reasons.length !== 1) return null;
  const a = needs.approval;
  return isPlain(a) && a.pr === pr && typeof a.commit === 'string' && FULL_COMMIT.test(a.commit) ? a : null;
}

// The gate waits for one click of the director's (ruling R117): a `gate-asks` record says which,
// once per pull request, click and commit, for the card that asks for it; the watcher wakes the
// foreman when the click is on record. Nothing is asked here.
async function gateAsks(ctx, data, what) {
  const recorded = stateEvents(ctx.project).some((e) => e.kind === 'gate-asks' && isPlain(e.data)
    && e.data.pr === data.pr && e.data.ask === data.ask && e.data.sha === data.sha);
  if (!recorded) await ctx.write('gate-asks', data);
  ctx.say(`Pull request #${data.pr} for ${data.work} waits for the director's click on #${data.pr} at ${short(data.sha)}: ${what}. Nothing to do.`);
}

// The helper's line for a pins-only release it merged without the director's approval (ruling
// F73), recorded once as the merge's words for users, which the briefing shows in what changed.
async function releaseMerged(ctx, pr, merged) {
  const recorded = stateEvents(ctx.project).some((e) => e.kind === 'merge' && isPlain(e.data)
    && e.data.pr === pr && e.data.forUsers === merged.briefing);
  if (recorded) return;
  const commit = typeof merged.sha === 'string' && FULL_COMMIT.test(merged.sha) ? { commit: merged.sha } : {};
  await ctx.write('merge', { pr, ...commit, forUsers: merged.briefing });
}

// Thorough means stricter: only a CLEAN verdict counts here, never findings that are all minor.
// The verified CLEAN reviews of pull request `pr` at `head` on record, each counted once: by its record's id, which a
// record sent again (from a session's pending folder, say) keeps, and its signer. Two reviewers' records may hold
// the same data (the same verdict, model and version), so the data alone never makes two reviews one.
function cleanReviewsOf(project, pr, head) {
  const enrolled = readEnrolled();
  const seen = new Set();
  for (const e of stateEvents(project)) {
    if (!(e.kind === 'review' && isPlain(e.data) && e.data.pr === pr && e.data.commit === head && e.data.verdict === 'CLEAN' && verify(e, enrolled))) continue;
    seen.add(`${e.sig.computer}:${e.id}`);
  }
  return seen.size;
}

// Whether `work`'s change is in one of the project's critical areas: the files its plan names and those its branch
// changes from the default branch at `head`. 'yes', 'no', or 'unknown' when git can't say, which counts as in one, so
// the check is never skipped.
async function criticalAreaOf(ctx, config, views, work, head) {
  const areas = Array.isArray(config?.criticalAreas) ? config.criticalAreas : [];
  if (areas.length === 0) return 'no';
  const planned = featureOf(views, work)?.files;
  const paths = Array.isArray(planned) ? planned.filter((x) => typeof x === 'string') : [];
  if (classifyChange({ paths, config }).criticalAreas.length > 0) return 'yes';
  if (head === undefined) return 'unknown';
  try {
    const git = fencedGit(ctx, checkoutOf(ctx.project), 'nothing was merged');
    const diff = await git(['diff', '--name-only', '-z', `refs/remotes/origin/HEAD...${head}`]);
    if (diff.code !== 0) return 'unknown';
    const changed = String(diff.stdout ?? '').split('\0').filter((x) => x !== '');
    return classifyChange({ paths: changed, config }).criticalAreas.length > 0 ? 'yes' : 'no';
  } catch {
    return 'unknown';
  }
}

// Whether the agent the project runs here passes each subagent its column (`takesColumn`), so its feature session
// can dispatch a second reviewer at Thorough. When which agent that is can't be told, it counts as one that does:
// the second review is never dropped on a guess.
function takesColumn(config) {
  try {
    return sessionsOfProject(config).takesColumn === true;
  } catch {
    return true;
  }
}

// At Thorough, work in a critical area merges only once two fresh reviewers have each reported CLEAN on its head
// (design section 14.6): the foreman's check, asked before the gate is; the gate's own condition stays as it is.
// Null when the merge may go to the gate, else the line saying why it waits.
async function secondReviewWait(ctx, views, work, pr, head) {
  // A configuration that can't be read falls back to Balanced, whose one review is the gate's to weigh as always; the
  // gate itself is unchanged, and reads the configuration again for its own conditions.
  let config;
  try {
    config = await ctx.config();
  } catch (error) {
    if (!(error instanceof ForemanError)) throw error;
    return null;
  }
  if (routingFrom({ config, views, now: ctx.now }).extra?.secondReviewer !== true) return null;
  const area = await criticalAreaOf(ctx, config, views, work, head);
  if (area === 'no') return null;
  // An agent that doesn't take the column is never told to dispatch a second reviewer, so it has one
  // review, as the gate requires.
  if (!takesColumn(config)) return null;
  const clean = head === undefined ? 0 : cleanReviewsOf(ctx.project, pr, head);
  if (clean >= 2) return null;
  const merges = `at Thorough it merges only once two fresh Lookouts have each reported CLEAN on ${head === undefined ? 'its head' : short(head)}: ${clean} so far. `;
  if (area === 'unknown') {
    return `Pull request #${pr} for ${work} is treated as in a critical area, because git couldn't say which files it changes, and ${merges}`
      + "It waits for the feature session's second Lookout; if none comes, ask the director.";
  }
  return `Pull request #${pr} for ${work} is in a critical area, and ${merges}`
    + "It waits for the feature session's second Lookout; nothing to do.";
}

async function merge(ctx, work, rest) {
  flagsOf(rest, [], 'merge');
  const views = await ctx.views();
  // Work closed while its own pull request was still open (a close that went through before it was held back) still has that
  // pull request to merge: the merge is let through for it, and settles the report so what waits on the work can go on.
  const closed = featureOf(views, work)?.step === 'closed';
  if (!closed) liveFeature(views, work);
  if (atTheHelm(ctx, work)) return;
  // A refused merge is asked about once: each merge-ready wake tries again, and while the director's answer to the first
  // question waits, a refusal says so rather than raise a second card worded afresh.
  const refuseMerge = (words) => {
    const asked = Object.values(views.questions ?? {}).filter((q) => isPlain(q?.question?.data) && foremanNumber(q.question.data.id, work) !== null);
    const open = openAbout(asked, 'merge');
    refuse(open ? `${words} The director was asked about it already: ${open.question.data.id}. Nothing to do until they answer.` : `${words} Ask the director, with --about merge; don't try again.`);
  };
  const worktree = worktreeOf(ctx.project, views, work);
  const kept = readPrRecord(worktree);
  if (kept === null) refuse(closed ? `${work} is closed` : `${work} has no pull request kept in its pr.json`);
  const pr = kept.pr;
  // Closed work is let through only for what close would have recorded as merged: the signed report names this pull request,
  // the report in the worktree says done, and the pull request is the one for the feature's current plan. pr.json alone,
  // being in the worktree, is not trusted.
  if (closed) {
    const f = featureOf(views, work);
    const report = views.reports[work]?.data;
    let status;
    try {
      status = parseReport(readCapped(featurePaths(worktree).report, REPORT_BYTES)).fields.status;
    } catch { /* an unreadable report is not done */ }
    const current = NO_PLAN.includes(laneOf(views, work)) || kept.plan === (typeof f.plan === 'string' ? f.plan : null);
    if (!(isPlain(report) && report.outcome === 'closed' && report.pr === pr && status === 'done' && current)) refuse(`${work} is closed: ask the director`);
  }
  // pr.json marks the merge (ruling R88), and the status is rebuilt from it, so
  // the watcher sees the feature move on to the next slice or to done.
  const markMerged = async () => {
    if (!safeFeatureFolder(worktree)) refuse("The worktree's feature folder isn't a real folder inside it");
    if (!kept.merged) writeWhole(featurePaths(worktree).pr, `${JSON.stringify({ pr, ...(kept.plan ? { plan: kept.plan } : {}), merged: true })}\n`);
    // The mark is written first, so a settle that fails can be tried again (a merged pull request needs the mark), and the
    // report before the status, so a status that fails to write can't strand what waits on the work.
    await settleClosed();
    let status;
    try {
      status = writeFeatureStatus(ctx, views, work, worktree);
    } catch (error) {
      refuse(`Pull request #${pr} for ${work} merged, but its status wasn't written: ${oneLine(error instanceof Error ? error.message : 'unknown error', 200)}. Ask the director`);
    }
    await closeMergeQuestions(ctx, views, work, pr);
    return status.phase;
  };
  // The closed work's report read `closed`, so nothing that depends on the work could start; its own pull request merged,
  // so it reads `merged` now. It is written after the pr.json mark and before the status, so a status that fails to write can't strand what waits on
  // the work, and from the views as they are now: only a report still `closed` for this pull request is changed.
  const settleClosed = async () => {
    if (!closed) return;
    const report = (await loadViews(ctx.project, ctx.client)).views.reports[work]?.data;
    if (isPlain(report) && report.outcome === 'closed' && report.pr === pr) await ctx.write('report', { ...report, outcome: 'merged' });
  };
  const number = { project: ctx.project, number: pr };
  const state = await ctx.client.prState(number);
  if (closed && !(state?.ok === true && ['open', 'merged'].includes(state.result?.state))) refuse(`${work} is closed`);
  if (state?.ok === true && state.result?.state === 'merged') {
    if (closed && kept.merged !== true) refuse(`Pull request #${pr} for ${work} merged, but not through act merge: ask the director`);
    // Marked and its status written again: a stop between the merge and either is put right.
    const phase = await markMerged();
    ctx.say(`Pull request #${pr} for ${work} is merged already; its status reads ${phase}.`);
    return;
  }
  // While STOP or an incident holds, only an incident's recorded fix merges.
  const halt = ctx.halt(views);
  if (halt !== null && !halt.fixes.includes(pr)) refuse(`Pull request #${pr} for ${work} can't merge while ${halt.why}: only an incident's fix merges. Nothing to do until it is over`);
  const updated = await ctx.client.updateBranch(number);
  const ciPush = updated?.ok === false ? ciPushNeeded(updated) : null;
  if (ciPush !== null) {
    // The head the update was made from, as the host gave it just now, so the front desk can tell
    // a pushed update from one not yet pushed (ruling F78).
    const from = typeof state?.result?.headSha === 'string' && FULL_COMMIT.test(state.result.headSha) ? { from: state.result.headSha } : {};
    await gateAsks(ctx, { work, pr, ask: 'ci-push', sha: ciPush.sha, branch: ciPush.branch, ...from }, `their push of ${ciPush.branch}, which changes a CI file`);
    return;
  }
  if (updated?.ok !== true) refuseMerge(`Pull request #${pr} for ${work} couldn't be brought up to date: ${refusal(updated)}.`);
  // A new head needs CI on that exact commit before the gate lets it merge (design section 12).
  if (updated.updated === true) {
    ctx.say(`Brought pull request #${pr} for ${work} up to date at ${short(updated.head)}; the merge waits for CI on that commit, and the next merge-ready wakes the Bosun.`);
    return;
  }
  const head = [updated.head, state?.result?.headSha].find((h) => typeof h === 'string' && FULL_COMMIT.test(h));
  const second = await secondReviewWait(ctx, views, work, pr, head);
  if (second !== null) {
    ctx.say(second);
    return;
  }
  const merged = await ctx.client.merge(number);
  const approval = merged?.ok === false ? approvalNeeded(merged, pr) : null;
  if (approval !== null) {
    await gateAsks(ctx, { work, pr, ask: 'approval', sha: approval.commit }, 'their approval of that commit');
    return;
  }
  if (merged?.ok !== true) refuseMerge(`Pull request #${pr} for ${work} was not merged: ${refusal(merged)}.`);
  if (typeof merged.briefing === 'string' && merged.briefing !== '') await releaseMerged(ctx, pr, merged);
  const phase = await markMerged();
  ctx.say(`Merged pull request #${pr} for ${work} at ${short(merged.sha)}; its status reads ${phase}.${Array.isArray(merged.answeredNoChange) && merged.answeredNoChange.length > 0 ? ` The session marked the director's answer to ${merged.answeredNoChange.join(', ')} as needing no change.` : ''}`);
}

// Whether the work's session is running: its running record says so and the process it names is alive.
function sessionRunning(ctx, work) {
  try {
    const r = JSON.parse(readCapped(path.join(watcherDir(ctx.project), 'running', `feature-${work}.json`), 64 * 1024) ?? 'null');
    return isPlain(r) && r.state === 'running' && Number.isInteger(r.pid) && pidAlive(r.pid);
  } catch {
    return false;
  }
}

async function close(ctx, work, rest) {
  flagsOf(rest, [], 'close');
  const views = await ctx.views();
  const f = featureOf(views, work);
  if (f === null) refuse(`${work} has no feature recorded`);
  if (f.step === 'closed') {
    fs.rmSync(sessionFile(ctx.project, work), { force: true });
    ctx.say(`${work} is closed already.`);
    return;
  }
  if (atTheHelm(ctx, work)) return;
  const worktree = worktreeOf(ctx.project, views, work);
  let missing;
  try {
    missing = reportCheck({ worktree }).missing;
  } catch (error) {
    refuse(oneLine(error.message, 200));
  }
  if (missing.length > 0) {
    // A gap in the report is the feature session's to fill, never a card to the director: it goes back to the session.
    // Only for finished work, with a report that has gaps: work still building, or with no report yet, is refused as
    // before, and nothing is written. Finished means its status reads done or the host says its pull request merged.
    if (!safeFeatureFolder(worktree) || !(await finished(ctx, worktree, missing))) refuse(`${work}'s report isn't whole: ${gapKinds(missing)}`);
    await reportBack(ctx, work, missing);
    return;
  }
  const parsed = parseReport(readCapped(featurePaths(worktree).report, REPORT_BYTES));
  const summary = parsed.body.trim();
  if (summary === '') refuse(`${work}'s report has no text after its fields`);
  // The pull request is the one open-pr kept, never one the report names. It
  // counts as merged only when the foreman's merge marked it in pr.json and the
  // host says so too. The work is `merged` only when the report says it is
  // done and that pull request was opened for the feature's current plan: an
  // earlier slice's merge never makes a feature that ended blocked or partial
  // read as merged.
  const kept = readPrRecord(worktree);
  const pr = kept?.pr ?? null;
  const status = parsed.fields.status;
  // Mid-slices, the report, the status and the kept pull request may be an earlier slice's while the session builds the
  // next: closing then would drop the feature from the watch and lose the slice to come. Work that ended blocked or
  // partial is not building, so it still closes. A status at done with no live session recorded means nothing is
  // building the next slice, so that refusal goes to the director; a live session is left to build it.
  const earlier = kept?.plan != null && typeof f.plan === 'string' && kept.plan !== f.plan && !NO_PLAN.includes(laneOf(views, work));
  if (earlier && status !== 'blocked' && status !== 'partial') {
    const ended = readStatus(featurePaths(worktree).status)?.phase === 'done' && !sessionRunning(ctx, work);
    refuse(`${work} is still building its next slice: its report and pull request are an earlier slice's. Wait for that slice; don't close it${ended ? ': ask the director' : ''}`);
  }
  let outcome = status === 'blocked' ? 'blocked' : 'closed';
  if (pr !== null) {
    const state = await ctx.client.prState({ project: ctx.project, number: pr });
    if (state?.ok !== true) refuse(`Whether pull request #${pr} merged can't be told: ${refusal(state)}`);
    const merged = state.result?.state === 'merged';
    if (merged !== kept.merged) {
      refuse(merged
        ? `Pull request #${pr} for ${work} merged, but not through act merge: ask the director`
        : `${work}'s pr.json says pull request #${pr} merged, but the host says it hasn't: ask the director`);
    }
    // Work that reports done has its own pull request still to merge: closing now would end the work (a merge refuses
    // closed work) and leave that pull request open for good, with whatever waits on the work waiting too. It is merged
    // first (merge-ready wakes the foreman), then closed. Work that ended blocked or partial, or whose pull request the
    // host says is closed, is abandoned, not waiting on a merge, so it closes as it did.
    if (!merged && status === 'done' && state.result?.state === 'open') {
      refuse(`${work}'s pull request #${pr} is still open: merge it with act merge, then close ${work}; if it can't be merged, ask the director`);
    }
    // Quick and bug work have no plan to match.
    const current = NO_PLAN.includes(laneOf(views, work)) || kept.plan === (typeof f.plan === 'string' ? f.plan : null);
    if (merged && status === 'done' && current) outcome = 'merged';
  }
  // Work that doesn't end as merged, closed while other work depends on it, would leave that work waiting for good (its
  // finished slices are on its branch, or its pull request is closed or open): it goes to the director instead.
  const waiting = Object.keys(views.work).filter((name) => name !== work && (views.work[name]?.work?.data?.dependsOn ?? []).includes(work) && !endedBy(views.reports, name, views.work[name].work));
  if (outcome !== 'merged' && waiting.length > 0) {
    refuse(`${work} would close as ${outcome}, not merged, and ${waiting.join(', ')} depend${waiting.length === 1 ? 's' : ''} on it: don't close it: ask the director`);
  }
  const data = { work, outcome, summary, rulings: parsed.fields.rulings, ...(pr !== null ? { pr } : {}) };
  if (!same(views.reports[work]?.data, data)) await ctx.write('report', data);
  await ctx.write('feature', { ...carried(f), step: 'closed' });
  fs.rmSync(sessionFile(ctx.project, work), { force: true });
  const backs = readReportBacks(ctx.project);
  if (backs[work] !== undefined) {
    delete backs[work];
    writeJsonFile(reportBacksFile(ctx.project), backs);
  }
  ctx.say(`Recorded ${work}'s report (${outcome}, ${plural(data.rulings.length, 'ruling')}) and closed it.`);
  // Unfinished work: the director decides whether it is queued again, and in which lane (R102).
  if (status === 'partial' || status === 'blocked') ctx.say(queueAgainLine(work, status, laneOf(views, work)));
  // Its slot, and any work that depended on it, may be free now; this close's own records wake no one (R64).
  ctx.say('A slot or a dependency may be free: run wake read again.');
}

// What the report check found lacking, as kinds and counts in this program's own words. The check's lines carry the
// builder's words (a ruling's text, the work's name), and those never go into a wake or a refusal.
function gapKinds(missing) {
  const kinds = [];
  const count = (re) => missing.filter((m) => re.test(m)).length;
  if (count(/^report\.md is not there/) > 0) kinds.push('the report is not written');
  const fields = count(/^report\.md lacks the field/);
  if (fields > 0) kinds.push('required fields are missing from the report');
  if (count(/^report\.md has fields of the wrong kind/) > 0) kinds.push('some report fields are of the wrong kind');
  if (count(/^report\.md must begin/) > 0) kinds.push('the report does not begin with its fields');
  if (count(/^report\.md names the work/) > 0) kinds.push('the report names the wrong work');
  if (count(/^The report is \d+ words/) > 0) kinds.push('the report is too long');
  const rulings = count(/^A ruling is missing from the report's rulings/);
  if (rulings > 0) kinds.push(`${rulings} ${rulings === 1 ? 'ruling is' : 'rulings are'} missing from the report's rulings`);
  if (count(/^rulings\.jsonl can't be read/) > 0) kinds.push('the rulings file cannot be read');
  return kinds.length > 0 ? kinds.join('; ') : 'the report check found something lacking';
}

// Whether the work has ended with a report that exists but has gaps.
async function finished(ctx, worktree, missing) {
  if (missing.some((m) => /^report\.md is not there/.test(m))) return false;
  if (readStatus(featurePaths(worktree).status)?.phase === 'done') return true;
  const pr = readPrRecord(worktree)?.pr;
  if (pr === undefined) return false;
  try {
    const state = await ctx.client.prState({ project: ctx.project, number: pr });
    return state?.ok === true && state.result?.state === 'merged';
  } catch {
    return false;
  }
}

const REPORT_BACKS = 2;
const reportBacksFile = (project) => path.join(watcherDir(project), 'report-backs.json');
function readReportBacks(project) {
  try {
    const kept = JSON.parse(readCapped(reportBacksFile(project), 64 * 1024) ?? '{}');
    return isPlain(kept) ? kept : {};
  } catch {
    return {};
  }
}

// Wakes the feature's own session with the kinds of gap in its report, so it adds them and runs the report check
// again; the watcher then wakes the Bosun to close. A gap is sent back twice at most, and not again when it is the same
// as the last: then the refusal stands and the Bosun asks the director.
async function reportBack(ctx, work, missing) {
  const gap = gapKinds(missing);
  const kept = readReportBacks(ctx.project);
  const before = isPlain(kept[work]) ? kept[work] : { n: 0, last: null };
  if (before.n >= REPORT_BACKS || before.last === gap) {
    refuse(`${work}'s report isn't whole: ${gap}. It was sent back to its session already and is still not whole: ask the director`);
  }
  const id = `report-gap:${work}:${ctx.now().getTime()}`;
  const event = {
    type: 'build', work, id, detail: { next: `Your report leaves something out: ${gap}. Run the report check to see each line, add what it names, and run it again; the Bosun then closes the work.` },
  };
  const file = writeWake(ctx.project, { to: 'feature', work, events: [event], digest: [], dropped: 0 }, { now: ctx.now });
  try {
    await ctx.waker(await ctx.config()).wakeFeature(work, file);
  } catch (error) {
    refuse(`${work}'s report isn't whole (${gap}) and its session wasn't woken: ${oneLine(error instanceof Error ? error.message : 'unknown error', 200)}`);
  }
  writeJsonFile(reportBacksFile(ctx.project), { ...kept, [work]: { n: before.n + 1, last: gap } });
  ctx.say(`${work}'s report isn't whole: ${gap}. Sent back to its session to add it; the Bosun closes the work once it has. Nothing to do now.`);
}

// The lanes, smallest first: work queued again only ever goes up (design section 4).
const LANES_UP = Object.freeze(['quick', 'bug', 'small', 'feature']);

// The question to put to the director when work ends partial or blocked (ruling
// R102): queue it again, in the small lane or a bigger one (never a smaller
// lane than its own), or drop it. Each option says what the front desk does: it
// records the work again from the director's answer, and the foreman has
// nothing to run for it. Nothing the session wrote goes into the command.
function queueAgainLine(work, status, lane) {
  const lanes = LANES_UP.slice(Math.max(LANES_UP.indexOf(lane), LANES_UP.indexOf('small')));
  const options = [...lanes.map((l) => `--option '${l}=The front desk queues it again as ${l} work'`), "--option 'drop=The front desk drops it'"].join(' ');
  const why = status === 'partial' ? 'Its report says part is done, or it proved bigger than its lane' : 'Its report says it could not go on';
  return `It ended ${status}: ask the director whether to queue it again, and in which lane, or to drop it. `
    + `Next: act ask ${work} --what '${work} ended ${status}: queue it again, or drop it?' --why '${why}' ${options} --recommend ${lanes[0]} --level 2`;
}

// --- restart ---

// How a woken session commits and pushes. A session whose shell runs no git is given the launcher's commands here, because the
// brief it holds may be from before its agent was switched on; any other is sent to its brief, which says how for its agent.
const commitWays = (launchers) => (launchers
  ? `Your shell can't run git: commit with \`${LAUNCHER} commit\`, see the head's full hash with \`${LAUNCHER} head\`, and push with \`${LAUNCHER} push\`. Run one command per call.`
  : 'Your brief says how to commit and push.');

// The feature's brief written again as a start would write it now (renderAgain: its version, plan, approved document and
// amendments kept), so a session started before a change to the brief's words, such as its git steps or the names it
// dispatches the Crew by, reads the current ones when it is woken. Only the brief the foreman recorded is rewritten, as an
// amendment does: one the session changed is left, and said so. The hash is recorded before the file is written (R41), so a
// repeat after a stop in between records nothing more. `launchers` is whether the session runs by launcher.
async function refreshBrief(ctx, views, f, work, config, launchers) {
  const worktree = worktreeOf(ctx.project, views, work);
  const file = featurePaths(worktree).brief;
  const text = readCapped(file, BRIEF_BYTES);
  if (text === null) {
    ctx.say(`${work}'s brief can't be read, so it was not written again.`);
    return;
  }
  const recorded = recordedBriefs(stateEvents(ctx.project)).get(work);
  const found = briefHash(text);
  let next;
  try {
    next = renderAgain(text, { pluginRoot: ctx.pluginRoot, windowsBuilds: windowsBuildsOf(ctx, views, config), launchers });
  } catch (error) {
    ctx.say(`${work}'s brief can't be written again (${oneLine(error.message, 200)}), so its session reads the one it has.`);
    return;
  }
  const hash = briefHash(next);
  if (hash === found) return;
  const midway = recorded?.recorded === hash && found === recorded.before;
  if (found !== recorded?.recorded && !midway) {
    ctx.say(`${work}'s brief isn't the one recorded, so it was not written again: ask the director.`);
    return;
  }
  if (!safeFeatureFolder(worktree)) {
    ctx.say(`${work}'s feature folder isn't a real folder inside its worktree, so its brief was not written again.`);
    return;
  }
  if (recorded.recorded !== hash) await ctx.write('feature', { ...carried(f), step: f.step, ...pausedFields(f), brief: hash });
  writeWhole(file, next);
  ctx.say(`Wrote ${work}'s brief again (${short(hash)}), with its version, plan and amendments as they were.`);
}

// The foreman's own questions about `work` that offer this restart and have no answer: the stuck card and the pull request's. Once the
// work is restarted they ask about a state it has left, so each is closed with its reason and the director never meets a stale card.
async function closeStuckQuestions(ctx, views, work) {
  const restart = `act restart ${work}`;
  for (const q of Object.values(views?.questions ?? {})) {
    const data = q?.question?.data;
    const id = questionIdOf(data?.id);
    if (q.answer !== null || id === null || !id.foreman || id.work !== work || !Array.isArray(data.options) || !data.options.some((o) => o?.says === restart)) continue;
    await ctx.write('question-closed', { id: data.id, why: `${work} was restarted with act restart, so what this asked about has moved on` });
  }
}

// The foreman's own questions about a refused merge of `work` (`--about merge`) that have no answer, once pull request
// `pr` has merged. What they asked about has moved on, so each is closed with its reason: the director never meets a
// stale card, and a later slice's refused merge is asked about afresh rather than held behind it.
async function closeMergeQuestions(ctx, views, work, pr) {
  for (const q of Object.values(views?.questions ?? {})) {
    const data = q?.question?.data;
    if (q?.answer !== null || !isPlain(data) || data.about !== 'merge' || foremanNumber(data.id, work) === null) continue;
    await ctx.write('question-closed', { id: data.id, why: `Pull request #${pr} for ${work} was merged, so what this asked about has moved on` });
  }
}

// The option a stuck work's card offers: wakes the feature's own session. With a signed review that holds its pull
// request, the wake tells it to fix the blocking findings, push and dispatch the reviewer; otherwise to carry on from where it
// left off. The words are fixed here; no caller supplies any.
async function restart(ctx, work, rest) {
  flagsOf(rest, [], 'restart');
  const views = await ctx.views();
  const f = liveFeature(views, work);
  refuseDirectorsPause(work, f);
  ctx.refuseHalted(views, `${work} can't be restarted`, laneOf(views, work));
  if (helmHeld(ctx.project, work)) {
    ctx.say(`${work} is with the director at the helm. The wake waits until they hand it back.`);
    return;
  }
  const worktree = worktreeOf(ctx.project, views, work);
  const kept = readPrRecord(worktree);
  const held = kept === null || kept.merged ? null : holdingReview(views, kept.pr);
  const id = `restart:${work}:${ctx.now().getTime()}`;
  const config = await ctx.config();
  const launchers = runsByLauncher(config);
  const way = commitWays(launchers);
  await refreshBrief(ctx, views, f, work, config, launchers);
  const event = held !== null
    ? {
      type: 'findings', work, pr: kept.pr, id, detail: {
        head: held.commit,
        next: `Pull request #${kept.pr}'s review at ${held.commit} holds it with findings. Read your brief again first (.wheelhouse/feature/brief.md). ${way} Fix its BLOCKER and HIGH findings and defer its MEDIUM and LOW ones as minors (a failing test first, as your instructions say), then commit and push, then dispatch ${crewAgent('reviewer', launchers)} on the new head.`,
      },
    }
    : {
      type: 'build', work, id, detail: {
        next: `This work stopped moving. Read your brief again first (.wheelhouse/feature/brief.md). ${way} Then read where it stands (your status and plan), and carry on from where it left off.`,
      },
    };
  const file = writeWake(ctx.project, { to: 'feature', work, events: [event], digest: [], dropped: 0 }, { now: ctx.now });
  try {
    await ctx.waker(await ctx.config()).wakeFeature(work, file);
  } catch (error) {
    refuse(`The ${work} session wasn't woken: ${oneLine(error instanceof Error ? error.message : 'unknown error', 200)}`);
  }
  await closeStuckQuestions(ctx, views, work);
  ctx.say(held !== null ? `Woke ${work}'s session to fix the findings of pull request #${kept.pr}.` : `Woke ${work}'s session to carry on from where it left off.`);
}

// --- The command line ---

// How builders start on this computer now: 'desktop', 'background' or null (none chosen, which starts in the background).
async function routeHere() {
  const { builderRoute } = await import('../lib/route.js');
  return builderRoute({ home: wheelhouseHome() }).route;
}

const COMMANDS = {
  start, 'resume-offer': resumeOffer, 'builder-started': builderStarted, 'plan-ready': planReady, build, pause, resume, question, 'extra-plan': extraPlan, 'stuck-note': stuckNote, ask, amend, restore, reapprove, merge, close, restart,
};
const USAGE = `Commands: ${Object.keys(COMMANDS).join(', ')}, each followed by the work id`;

// Runs a command and resolves with its exit code. `wakerFor(config, print)`
// gives the waker that starts a session.
// The pass the helper gave this command run (WHEELHOUSE_FOREMAN_RUN), taken once and removed from the environment, so no
// session or tool this command starts inherits it.
function takeForemanPass() {
  const pass = process.env.WHEELHOUSE_FOREMAN_RUN;
  delete process.env.WHEELHOUSE_FOREMAN_RUN;
  return typeof pass === 'string' && pass !== '' ? pass : undefined;
}

export async function main(argv, {
  cwd = process.cwd(), project: given, client = helperClient(), now = () => new Date(), run = runProgram,
  wakerFor, pluginRoot = PLUGIN_ROOT, makeId = () => crypto.randomUUID(), platform = process.platform, isLocked = lockedByPath,
  out = (t) => process.stdout.write(t), err = (t) => process.stderr.write(t), foremanPass = takeForemanPass(),
  route = routeHere, findings = desktopFindings(),
} = {}) {
  try {
    const [command, work, ...rest] = argv;
    if (command === 'help' || argv.includes('--help') || argv.includes('-h')) {
      out(`${command === 'ask' || argv[1] === 'ask' ? ASK_HELP : `${USAGE}\nFor the exact form of a command: act ask --help`}\n`);
      return 0;
    }
    if (typeof command !== 'string' || !Object.hasOwn(COMMANDS, command)) refuse(USAGE);
    if (typeof work !== 'string' || !SLUG.test(work)) refuse('Give the work id: lower-case letters, digits and hyphens, at most 40');
    const project = given ?? projectHere(cwd);
    const waker = wakerFor ?? ((cfg, print) => makeWaker({ shape: 1, project, config: cfg, print }));
    const ctx = context({ project, client, now, run, wakerFor: waker, pluginRoot, makeId, out, platform, isLocked, foremanPass, route, findings });
    await COMMANDS[command](ctx, work, rest);
    return 0;
  } catch (error) {
    err(`${error instanceof ForemanError ? oneLine(error.message, 600) : `That did not work: ${oneLine(error instanceof Error ? error.message : 'unknown error', 300)}`}\n`);
    return 1;
  }
}

// Run as a command, it forwards to the host helper, which runs `main` outside the sandbox (ruling R156).
if (startedAsScript(import.meta.url)) {
  process.exitCode = await forward('act', process.argv.slice(2));
}
