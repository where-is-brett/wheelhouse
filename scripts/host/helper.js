// scripts/host/helper.js
// The host helper (design section 11): a small local server, on a socket file
// or, on Windows, a named pipe. It alone holds the host keys. Agents ask it to
// push a branch, open or update a pull request, read CI, and merge; it applies
// the push rules and the merge gate (section 12.3) before anything reaches the
// host. A key reaches git, gh and glab only through their environment, and no
// answer, error or log carries a key or a remote address with credentials in it.
//
// Pushing: git with a key in its environment runs only in repositories the
// helper owns. Each project has a bare mirror at
// ~/.wheelhouse/projects/<project>/mirror.git, whose origin the helper sets from
// its record of the project (project.json). A push first copies the branch's objects from the
// agent's folder into the mirror, with no key, reading nothing but objects
// from that folder (its config, remote, replace refs and hooks count for
// nothing). The checks and the push then run in the mirror, with the key.
import { stuckCardFor, workCardFor } from '../foreman/ask-help.js';
import { recentStuck } from '../watcher/stuck-cards.js';
import { keepAllAlive } from '../watcher/keep-alive.js';
import { readProgress as uninstallProgress } from '../setup/uninstall.js';
import { worktreeOf } from '../foreman/wake.js';
import { readPrRecord } from '../feature/status.js';
import { reviewClear } from '../lib/review-verdict.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { throwawayIdle } from '../lib/standard-env.js';
import { computerId, helperAddress, profileDir, oldProfileDir, stateDir, oldStateDir, wheelhouseHome, engineDir, archonHome } from '../lib/paths.js';
import { stopState, setStop, liftStop } from '../lib/stop.js';
import { stillRunning } from '../lib/heartbeats.js';
import { bypassActive } from '../lib/bypass.js';
import { run as realRun, withoutGitVars } from '../lib/run.js';
import { approvalCounts, checkCounts, decisionsOnly, gateDecision, reviewCounts, selfMergeDecision } from '../gate/conditions.js';
import { visibleFromChange } from '../gate/visible.js';
import { isManifest } from '../gate/dependencies.js';
import { decisionsFrom, isDecisionCard } from '../decisions/pending.js';
import { BATCH_BRANCH, batchChange } from '../decisions/batch.js';
import { DECISIONS_DIR, dayOf } from '../decisions/record-file.js';
import { writePublic } from '../decisions/visibility.js';
import { decisionsWaiting, questionsOf, readHandled, markHandled, markAnswerHead, readAnswerHeads } from '../gate/open-questions.js';
import { setDecisionStatus } from './decision-status.js';
import { classifyChange, classifyDiff, dataModelPaths, readConfig, isModelName, CI_FILES, PLUGIN_MANIFEST } from '../gate/guardrails.js';
import { scrub } from './adapter.js';
import { hide, cleanDeep } from '../lib/clean.js';
import { findKey, saveKey, removeKey } from './keys.js';
import { askSecret } from '../secrets/secret-box.js';
import { deliverAlert, inQuiet, goodTopic, goodToken, goodChat, CHANNELS as ALERT_CHANNELS } from '../alerts/send.js';
import { borrowKey } from './store.js';
import { checkBaseUrl, gitlabApi } from './gitlab-key.js';
import { DEFAULT_GITLAB, parseRemote } from './gitlab-base.js';
import { prepareQueueFolder } from '../engine/queue-folder.js';
import { noteFile, noteProblem, writeNoteFile } from '../lib/session-note.js';
import { queueFolderOf, queueProjectOf } from '../engine/queue-place.js';
import { unreachableRefusal, certificateRefusal, certificateLine, awayLine, outputKind, companyGitEnv, makeAwayLog, gitlabBaseOf, certificateSetting } from './company-ca.js';
import { childEnv, readEnv, backendOf } from './connection.js';
import { localChanges } from './local/changes.js';
import { FOLDER_REMOTE, bringFolderUp, bringFolderUpBesideOwn, folderTakes, folderWatch } from './local/folder.js';
import { backUp, backupDue, chooseBackupFolder, noteBackupFolderRefused, pickFolder } from './local/backup.js';
import { HOSTS, MOVING_LINE, holdsWork, moveWatch, readMove } from './local/move.js';
import { SAVE_PROMPT, chooseFolder, safekeepingAct } from '../safekeeping/actions.js';
import { readReadings, readStatus, safekeepingTick } from '../safekeeping/readings.js';
import { gitRoute, homeDir, homeGit, homeReadable, isBranchName, projectFolder } from './local/home.js';
import { HAND_MADE_BRANCH, carriesFolderWork, cleanMerged, dropNextMain, finishMerge, heldByMain, keepSeenMain, mergeChange, revertOnHome, seenMain } from './local/merge.js';
import { headReading, localSweep, needsApprovalOf } from './local/queue.js';
import { protectionStatus } from './protection.js';
import { cutAccess, INSTALLATIONS_PAGE } from './cut-access.js';
import { checkRecord, listEvents, makeEvent, writeEvent, eventPath, eventHash, dataHash, PLAIN_KINDS, PROTECTED_KINDS, HELPER_ONLY_KINDS, CONFIRMABLE_KINDS, RED_MAIN_FIELDS, RED_MAIN_OWN, confirmationFor } from '../state/events.js';
import { git as stateGit } from '../state/git.js';
import { directorSignIn, reachFor, safeGitEnv, safeGit, pushReachFor } from '../lib/safe-git.js';
import { lookAtSettings, lookRefusalLine, LookRefusal, lookAtTrusted, confirmComputerSettings } from '../lib/safe-git.js';
import { SETTINGS_CHANGED, SETTINGS_LINE, settingsCard, settingsChange } from '../lib/settings-card.js';
import { openProjectRecord, openSettings } from '../state/record.js';
import { importEvents } from '../state/import.js';
import { takeStartLock } from '../lib/start-lock.js';
import { reloadLoginStart, renewedEntry } from '../lib/login-start.js';
import { HELPER_START_SCRIPT } from '../agents/index.js';
import { tailOf } from '../lib/output-tail.js';
import { buildViews, latestFor, writeViews } from '../state/views.js';
import { takeSurvey, shapedSurvey, recordSurvey } from '../survey/take.js';
import { ReadyRefusal, archiveCommit, carryOn, carryOnPiece, dropRef, fetchInto, folderGit, freeWork, pieceWork, restoreCommit } from '../survey/ready.js';
import { readyRecordFile, writeReadyRecord } from '../survey/ready-record.js';
import { reaching, subcommandOf } from '../setup/git.js';
import { directorGitEnv, directorGitlabApi, hostStep, keyGitEnv, launchedIn, madeWithSetupToken, switchOnAsDirector } from '../setup/host.js';
import { commitAuthor } from '../setup/project-files.js';
import { readEnrolled, verify, sign, ownKey } from '../state/signing.js';
import { heldCounter, holdsLock, takeLock, touchLock, readLock } from '../state/lock.js';
import { namesOf, readProject, isInsideFolder, projectForFolder, registeredProjects } from '../lib/projects.js';
import { findCommand, hasTestScript } from '../checks/find-command.js';
import { keptCommand, notCounting } from '../checks/not-counting.js';
import { commandDigest } from '../checks/record.js';
import { runCheck } from '../checks/run.js';
import { dataComparison } from './data-route.js';
import { withDataRun, stopDataRuns } from '../checks/data-run.js';
import { DATA_HEADING } from '../proof/note.js';
import { parseSnapshot } from '../proof/data.js';
import { checkRunner } from '../checks/runner.js';
import { checksConfig, checksSettings } from '../checks/settings.js';
import { keepQueue, readQueue, whereNow } from '../checks/standing.js';
import { isOwnContext } from '../checks/where.js';
import { startEngineHost } from '../engine/host.js';
import { engineRoom } from '../engine/room.js';
import { stopEngine, endRun, stopWords } from '../engine/stop.js';
import { engineRoutes, engineDirOf } from '../engine/routes.js';
import { engineRunner } from '../engine/runner.js';
import { resumesOf, runLive, settlingResume, sleepWatch } from '../engine/recovery.js';
import { pathsSoFar } from '../lib/branch-paths.js';
import { dispatchRun, MERGE_WORK } from '../engine/dispatch-run.js';
import { PARKED_SEND_BACK_SAYS } from '../engine/words.js';
import { SEND_BACK, NOT_NOW, TO_KNOW_MORE, TO_CHANGE_IT } from '../lib/calm-words.js';
import { FIX_LANE, openRedMain, redMainIncident } from '../engine/fix-main.js';
import { endedBy } from '../foreman/queue.js';
import { packTreeDigest } from '../engine/pack-build.js';
import { deskCore, checkVersion } from '../desk/core.js';
import { fileSource } from '../desk/file-source.js';
import { askToPair, pairClient, pairedClients, unpairClient } from '../desk/clients.js';
import { DESK_VERSION, needsEvidence } from '../desk/vocabulary.js';
import { helperClient } from './helper-client.js';
import { chatClick, CLICK_PROOFS, undoCards, undoLine, UNDO_LINE, UNDO_NEEDS_CLICK } from './local/undo.js';
import { UNDO_BRANCH, undoConflictCard, undoOnHost } from './undo.js';
import { HOOK_CLICKS_LIVE } from '../agents/translators.js';
import { CHAT_PROOFS, CONFIRMED_STEPS, HOOK_CLICK_MS, HOOK_SHOWN_MAX, hashRefusal } from '../agents/chat-clicks.js';
import { earned, signsOn, askedUpdateCard, keepAfterClick } from '../hooks/prompt-record.js';
import { composeCard, questionProblem } from '../cards/compose.js';
import { LIFT_STOP_CARD, cardWords, liftStopCard } from '../frontdesk/cli.js';
import { matchGlob } from '../gate/glob.js';
import { answerLine, SEAT_SESSION, setLineOf, replyCode, replyCodeLine } from '../state/card-lines.js';
import { BUILDER_LAUNCH_KEY, checkSetting, definitionOf } from '../settings/catalogue.js';
import { checkLaunch } from '../lib/launch-words.js';
import { READY_LEVELS, PREMIUM_LEVEL, barFailures, readiness, samePins } from '../routing/column-ready.js';
import { PREMIUM_ASK, PREMIUM_DO, checkRefusal, foundPremium, offeredFrom, premiumInput, premiumRefusal, premiumPinOf } from '../routing/premium.js';
import { levelOf } from '../routing/thoroughness.js';
import { pageFor } from '../crew/runs.js';
import { takeAtDesk, backAtDesk, stopNow } from '../crew/helm.js';
import { effectiveSettings, settingWords } from '../settings/effective.js';
import { cardHash } from '../lib/measures-clicks.js';
import { aliasModel, FRONT_DESK_ALIAS, STRONGEST_ALIAS } from '../setup/best-model.js';
import { writeProfileViews, readProfileViews } from '../profile/store.js';
import { canonicalJson } from '../lib/canonical.js';
import { pendingDir } from '../hooks/pending.js';
import { branchOf } from '../hooks/session-start.js';
import { SLUG, questionIdOf } from '../lib/build-loop.js';
import { ROOT as OWN_ROOT } from '../lineage/check.js';
import { checkProvenance, removeProvenance, sessionProvenance, engineProvenance } from '../lineage/provenance.js';
import { brokerDecision } from '../engine/broker/rules.js';
import { checkOwnFiles, ownFilesFile, ownFilesLine } from '../health/own-files.js';
import { listReleases } from '../update/release.js';
import { lookForLatest, readLatest } from '../update/board.js';
import { openJournal, updateLockHeld } from '../update/journal.js';
import { EXISTING_BRANCH_LINE, RELEASE_PUSH_REFUSAL, decideMerge, releasePushRefusal } from '../update/merge.js';
import { clickedByDefault, updateRoutes } from '../update/routes.js';
import { keyRenewalDue, lastKeyRenewal } from '../state/key-renewal.js';
import { brokerRoutes } from '../engine/broker/routes.js';
import { MAIN_MOVED_LINE, lookAtHead, mainMovedCard, raiseCard, sameCard, withLocalLock } from '../lib/local-git.js';
import { queueCall } from '../engine/broker/queue.js';
import { toolPath } from '../lib/host-tools.js';
import { RELEASE_BRANCH, RELEASE_WHY, SETTINGS_FILE, briefingLine, checkRelease, fetchTag, pinsOnlyChange, releaseBranch, undoBranch } from '../lineage/release.js';
import { baseRefOf, releaseApproved, updateProvenance } from '../gate/release-approval.js';
import { RELEASE_TAG } from '../state/card-lines.js';
import { WHEELHOUSE_URL } from '../lineage/manifest.js';
import { PUT_OFF } from '../lib/front-desk.js';
import { CLICK_MS, HELPER_WAIT_MS } from '../lib/core-numbers.js';
import { findBrowser, shoot as shootPage, stopsAtPicture } from '../pictures/shoot.js';
import { FOREMAN_OUTPUT_BYTES, FOREMAN_RUNNER, FOREMAN_RUN_MS, foremanEnv, foremanRequestRefusal } from './foreman-run.js';
import { setupRoutes, SetupRefusal, STEPS_MODULE } from '../setup/engine.js';
import { uninstallRoutes } from '../setup/uninstall.js';
import { baselineRoutes } from '../measures/baseline.js';
import { ALLOWANCE_LABELS, isBuildQuestion } from '../protection/windows-builds.js';
import { routingInForce } from '../routing/in-force.js';
import { bindingsOf, orderStore } from '../engine/order.js';
import { approvedDocument } from '../feature/approved.js';
import { SWITCH_BRANCH, SWITCH_WORK, engineChosen, engineReady, switchBranch } from '../engine/switch.js';
import { COMPACT_BRANCH, COMPACT_NAME, COMPACT_TITLE, COMPACT_WORK, chosenWindow, compactBody, compactBranch, compactChange, changedText } from '../settings/compact-window-pr.js';
import { windowIn } from '../settings/compact-window.js';
import { SWITCH_TITLE, switchBody, switchChange, switchTexts } from '../engine/switch-pr.js';
import { COMMAND_BODY, COMMAND_TITLE, COMMAND_WORK, commandBranch, commandChange, commandText } from '../engine/command-pr.js';
import { ARCHON_CONFIG_FILE, ENGINE_FILES, POLICY_FILE, mirrorRulesFile } from '../engine/parts.js';
import { maintainersText } from '../setup/engine-parts.js';
import { briefHash } from '../feature/files.js';
import { HAND_DONE, HAND_GOAL } from '../lib/by-hand-done.js';
import { writeInside } from '../lib/write-inside.js';
import { tieNamesWork } from '../lib/by-hand-tie.js';
import { holdsSeat, readSeat, takeSeat, refreshSeat, handOverSeat, seatFree, STALE_AFTER_MS } from '../lib/first-mate-seat.js';
import { seatCard } from '../lib/seat-card.js';
import { ALERTS_LINE, alertsCard, alertsHash } from '../lib/alerts-card.js';
import { readTurn } from '../lib/session-files.js';
import { lockFreeNow } from '../lib/free-seat.js';
import { asideKind, sessionRole, recordRole } from '../lib/role.js';
import { worktreeRoot, sameFolder } from '../hooks/kit.js';
import { pluginVersion } from '../lib/plugin-version.js';

export const STATE_BRANCH = 'wheelhouse-state';
// The adapter's refusal of a merge by a key GitLab does not let merge (adapter.js), and what the
// director is told on GitLab, where a project with real users merges by Maintainers only.
const NOT_ALLOWED_TO_MERGE = 'this sign-in is not allowed to merge it';
export const GITLAB_MAINTAINERS_ONLY = `${NOT_ALLOWED_TO_MERGE}: a project with real users is merged by Maintainers only on GitLab, so a person who is a Maintainer presses Merge there`;
export const LOCK_BRANCH = 'wheelhouse-lock';
const REMOTE = 'origin';
const INCOMING = 'refs/wheelhouse/incoming';
// A pull's refs in the mirror: the host's copy of the branch, and what is handed back. The bundle
// names PULLED, which `cli.js pull` fetches from it.
const PULL_HOST = 'refs/wheelhouse/pull-host';
const PULLED = 'refs/wheelhouse/pulled';
// The largest bundle a pull hands back in its answer.
const PULL_BUNDLE_BYTES = 32 * 1024 * 1024;
const MOST_BODY = 1024 * 1024;
const PROBE_MS = 1000;
const PIPE = /^\\\\[.?]\\pipe\\/i;
// Git for Windows reads "/dev/null" as its null device too.
const NO_FILE = '/dev/null';
// A restore pull request may be merged under STOP for a day after the director's step 3 click.
const RESTORE_MS = 24 * 60 * 60 * 1000;
const CONTAIN_MS = 10 * 60 * 1000;
const RESTORE_PREFIX = 'wheelhouse-restore-';
const RESTORE_BRANCH = /^wheelhouse-restore-([0-9a-f]{12})$/;
const NEEDS_CLICK = 'this step needs the director\'s click on its card';
const NOT_EARLIER = 'that is not an earlier commit of the default branch, so the product is not put back to it';
const NO_HARM = 'This project has defined no live harm to contain';
// What a request for step 4 is told: there is no backup to put the records back from.
export const RESTORE_RETIRED = 'Wheelhouse keeps no backup of the records any more: they stay on this computer, so a backup of the computer (Time Machine, or File History on Windows) is what brings them back';
// The marks the import keeps once it has run: beside the project's record, and in the home for the settings.
export const IMPORT_MARK = 'imported.json';
export const SETTINGS_IMPORT_MARK = 'settings-imported.json';

// The mark the import kept, or null when there is none or it can't be read (the import then runs,
// and skips what it already holds).
function readMark(file) {
  try {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    return kept && typeof kept === 'object' && !Array.isArray(kept) && typeof kept.at === 'string' ? kept : null;
  } catch {
    return null;
  }
}
const EVENT_FILE = /^events\/\d{4}\/\d{2}\/[A-Za-z0-9._-]+\.json$/;
// The refusal for the launch command set any way but the director's own, fresh click on the card that shows its words.
const LAUNCH_OWN_CLICK = 'the launch command decides what program runs on every start, so only the director\'s own click, made within ten minutes of the card that shows its words, sets it';
// A version 4 UUID as crypto.randomUUID writes it.
const RANDOM_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// The most of one kept record that is read: a signed click is a few kilobytes.
const PENDING_BYTES = 256 * 1024;

// The records the hooks kept in projects/<p>/pending/ to send later, each { route, body }. Only
// regular files of at most PENDING_BYTES are read; anything else, or a file that won't read, is
// passed over.
function pendingRecords(project) {
  let names = [];
  try {
    names = fs.readdirSync(pendingDir(project)).filter((n) => n.endsWith('.json'));
  } catch { /* none kept */ }
  return names.flatMap((name) => {
    try {
      const file = path.join(pendingDir(project), name);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > PENDING_BYTES) return [];
      const { route, body } = JSON.parse(fs.readFileSync(file, 'utf8'));
      return [{ route, body }];
    } catch {
      return []; // not a record
    }
  });
}

// The ids those records hold: a signed record's own id, the id of the event a kept confirmation
// carries, or a write's given id.
const idsOf = (records) => new Set(records.flatMap(({ body }) => [body?.event?.id, body?.target?.id, body?.id]).filter((id) => typeof id === 'string'));

// Whether a write with this id is one a hook kept to send (a setup answer's glossary entry, ruling
// R59): a kept write of that very kind and data under that id, and no other kept record holding it.
function keptWrite(records, { kind, data, id }) {
  const holding = records.filter(({ body }) => [body?.event?.id, body?.target?.id, body?.id].includes(id));
  return holding.length > 0 && holding.every(({ route, body }) => route === 'write' && body?.id === id && body.kind === kind
    && canonicalJson(body.data ?? null) === canonicalJson(data));
}
const MOST_OUTPUT = 2000;
const MOST_KEPT = 64 * 1024;
// Text from git, gh or glab that says the sign-in is missing or refused.
const AUTH_FAILURE = /authentication|could not read username|permission denied|\b40[13]\b|not logged in|auth login|sign in/i;
const NOT_AMONG = 'that commit is not among the last ten merges, so the product is not put back to it';
const LOCK_REASON = 'this computer no longer holds the lock';
const NO_PROVENANCE = 'this session\'s provenance is not on this computer, so the pull request could not say what built it: send it from a session that started on this computer';
const PROVENANCE_UNWRITTEN = 'the record of what built this pull request could not be written, so it was not opened: try again';

// The plugin's version, from .claude-plugin/plugin.json beside these scripts, so session-start
// can tell a helper left running from an older copy. Null when it cannot be read.
const PLUGIN_VERSION = pluginVersion(fileURLToPath(new URL('../..', import.meta.url)));

const FOLDER_MS = 60 * 1000;
const HOST_MS = 5 * 60 * 1000;

// Every git call the helper makes: no prompting, no replace refs. Each starts
// from the helper's environment with every inherited GIT_* variable removed.
const GIT_BASE = { GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' };

const UNREADABLE_CHANGES = 'the changed files couldn\'t be read, so this needs the director\'s approval';
const BASE_REF = 'refs/wheelhouse/base';
const CHECK_REFS = 'refs/wheelhouse/check/';
// How long closing waits for a running check to end: a check's grace, and a little more.
const CHECK_END_MS = 6000;
const CONFIG_FILE = '.claude/wheelhouse.json';

// What a pull request changes, and the project's configuration. The pull
// request's head and the default branch are fetched into the mirror with the
// connection's key (`run` is the keyed git runner); the head must be the one
// the host reported. Paths come from the merge base, with renames listed as a
// delete and an add, so a file moved out of .claude/ still counts by its old
// path. The configuration is read from the default branch, never the pull request. For each
// file in `read` that the pull request changes, `files` holds its text at the merge base and at
// the head (null where it is absent) and the head's mode; a changed dependency manifest is read too, for classifyDiff. `diff` is
// the whole change as one unified diff with no context lines, for visibleFromChange: null where it can't be read or is over
// MAX_DIFF characters, which that reads as unsure.
const MAX_DIFF = 2 * 1024 * 1024;
const MAX_MANIFESTS = 20;
export async function changedPaths({ mirror, host, number, headSha, defaultBranch, run: git, read = [] }) {
  if (!Number.isInteger(number) || number < 1) throw new Error('the pull request number must be a whole number from 1');
  if (typeof headSha !== 'string' || !/^[0-9a-f]{40,64}$/.test(headSha)) throw new Error('the head commit is not known');
  if (!plainBranch(defaultBranch)) throw new Error('the default branch is not known');
  const source = host === 'gitlab' ? `refs/merge-requests/${number}/head` : `refs/pull/${number}/head`;
  const prRef = `refs/wheelhouse/pr/${number}`;
  const inMirror = (args, options = {}) => git('git', args, { cwd: mirror, ...options });
  const must = async (args, what) => {
    const answer = await inMirror(args);
    if (answer.code !== 0) throw new Error(`${what} failed`);
    return answer.stdout;
  };
  await must(['fetch', '-q', '--no-tags', REMOTE, `+${source}:${prRef}`, `+refs/heads/${defaultBranch}:${BASE_REF}`], 'fetching the pull request');
  try {
    const fetched = (await must(['rev-parse', '--verify', '--end-of-options', `${prRef}^{commit}`], 'reading the fetched head')).trim();
    if (fetched !== headSha) throw new Error('the fetched head is not the head the host reported');
    const base = (await must(['merge-base', BASE_REF, prRef], 'finding the merge base')).trim();
    const listed = await must(['diff', '--name-only', '-z', '--no-renames', base, prRef], 'listing the changed files');
    const paths = listed.split('\0').filter((p) => p !== '');
    const files = {};
    const manifests = paths.filter(isManifest).slice(0, MAX_MANIFESTS);
    for (const file of [...new Set([...read, ...manifests])].filter((f) => paths.includes(f))) {
      const [before, after] = [await blobAt(must, base, file), await blobAt(must, prRef, file)];
      files[file] = { base: before.text, head: after.text, headMode: after.mode };
    }
    // The head's shape: its parents, and whether the one parent is on the default branch's history (the tip as just fetched, or
    // behind it). The update's merge needs a head that is one commit directly on the main version (scripts/update/merge.js).
    let diff = null;
    const shown = await inMirror(['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=0', '--no-renames', base, prRef]);
    if (shown.code === 0 && typeof shown.stdout === 'string' && shown.stdout.length <= MAX_DIFF) diff = shown.stdout;
    const parents = (await must(['rev-list', '--parents', '-n', '1', prRef], 'reading the head\'s parents')).trim().split(/\s+/).slice(1);
    const onMain = parents.length === 1 && (await inMirror(['merge-base', '--is-ancestor', parents[0], BASE_REF])).code === 0;
    return { paths, config: await changeConfig(must), files, diff, shape: { parents, onMain } };
  } finally {
    await inMirror(['update-ref', '-d', prRef]);
  }
}

// One file at `commit` in the mirror, through `must`: { text, mode }, both null when it is absent.
async function blobAt(must, commit, file) {
  const listed = await must(['ls-tree', '-z', commit, '--', file], 'looking for a changed file');
  const entry = /^(\d{6}) blob [0-9a-f]+\t/.exec(listed);
  if (!entry) return { text: null, mode: null };
  return { text: await must(['cat-file', 'blob', `${commit}:${file}`], 'reading a changed file'), mode: entry[1] };
}

// The project's configuration from the default branch's commit (BASE_REF),
// through `must`, which runs git in the mirror and throws when it fails.
async function baseConfig(must) {
  const present = await must(['ls-tree', '-z', '--name-only', BASE_REF, '--', CONFIG_FILE], 'looking for the configuration');
  return readConfig(present === '' ? null : await must(['show', `${BASE_REF}:${CONFIG_FILE}`], 'reading the configuration'));
}

// The configuration a change is judged by: baseConfig, with `plugin` saying whether the default
// branch's commit is a Claude Code plugin's, whose parts are then guardrails (guardrails.js).
async function changeConfig(must) {
  const config = await baseConfig(must);
  const manifest = await must(['ls-tree', '-z', '--name-only', BASE_REF, '--', PLUGIN_MANIFEST], 'looking for a plugin manifest');
  return { ...config, plugin: manifest !== '' };
}

// Beside the project's mirror, outside the state repository, so never committed or pushed.
const handledDir = (project) => path.join(stateDir(project), '..', 'handled');
// The head the pull request had when each answer was recorded, kept the same way (scripts/gate/open-questions.js).
const headsDir = (project) => path.join(stateDir(project), '..', 'answer-heads');

// The decisions on `work` that hold a merge, for the head whose review is `review`: what each path asks of decisionsWaiting.
const decisionsHolding = (project, views, work, review) => {
  const ids = questionsOf(views, work).map((q) => q.id);
  return decisionsWaiting({ views, work, review, handled: readHandled(handledDir(project), ids), answerHeads: readAnswerHeads(headsDir(project), ids) });
};

// The paths a branch changes from the default branch (merge base to `sha`),
// and the project's configuration. `sha` is already in the mirror.
async function branchChanges({ mirror, sha, defaultBranch, run: git }) {
  if (!plainBranch(defaultBranch)) throw new Error('the default branch is not known');
  const must = async (args, what) => {
    const answer = await git('git', args, { cwd: mirror, input: '' });
    if (answer.code !== 0) throw new Error(`${what} failed`);
    return answer.stdout;
  };
  const fetched = await git('git', ['fetch', '-q', '--no-tags', REMOTE, `+refs/heads/${defaultBranch}:${BASE_REF}`], { cwd: mirror });
  let from = null;
  let config = readConfig(null);
  if (fetched.code === 0) {
    // With no common history the whole branch counts as changed: it is compared with nothing.
    const common = await git('git', ['merge-base', BASE_REF, sha], { cwd: mirror });
    from = common.code === 0 ? common.stdout.trim() : null;
    config = await changeConfig(must);
  } else {
    // A host with no default branch yet has nothing to compare with; any other failure is not read.
    const listed = await must(['ls-remote', '--heads', REMOTE, `refs/heads/${defaultBranch}`], 'looking for the default branch');
    if (listed.trim() !== '') throw new Error('fetching the default branch failed');
  }
  from ??= (await must(['hash-object', '-t', 'tree', '--stdin'], 'making the empty tree')).trim();
  const listed = await must(['diff', '--name-only', '-z', '--no-renames', from, sha], 'listing the changed files');
  return { paths: listed.split('\0').filter((p) => p !== ''), config };
}

// git in the mirror runs no hooks, and a merge reads no attributes from outside it.
const NO_HOOKS = ['-c', `core.hooksPath=${NO_FILE}`];
const MERGE_ONLY = [
  ...NO_HOOKS, '-c', `core.attributesFile=${NO_FILE}`, '-c', 'core.fsmonitor=false', '-c', 'merge.renormalize=false',
];
// How long each run of a data command may take, prepare step included.
const DATA_RUN_MINUTES = 5;
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// The patch-id of what `head` changes from its merge base with `base` (design section 12):
// `git diff` of the two, binary files included, through `git patch-id --verbatim` (which is
// --stable keeping whitespace; git refuses the two flags together): it ignores line numbers
// but not whitespace, since indentation can be code (ruling R111).
// `git(args, options)` runs git in the mirror. Empty when nothing changes; throws when git fails.
export async function patchIdOf({ git, base, head }) {
  const common = await git([...NO_HOOKS, 'merge-base', '--end-of-options', base, head], { input: '' });
  if (common.code !== 0) throw new Error('finding the merge base failed');
  const diff = await git([...MERGE_ONLY, 'diff', '--no-ext-diff', '--no-textconv', '--binary', '--end-of-options', common.stdout.trim(), head, '--'], { input: '' });
  if (diff.code !== 0) throw new Error('reading the change failed');
  const id = await git(['patch-id', '--verbatim'], { input: diff.stdout });
  if (id.code !== 0) throw new Error('reading the patch-id failed');
  return id.stdout.trim().split(/\s+/)[0] ?? '';
}

// Whether `commit` is a clean update merge: two parents, and its tree is the tree `git
// merge-tree --write-tree` makes of them, so the merge itself changed nothing by hand. With
// `first`, its first parent must be that commit (the pull request's earlier commit); with
// `base`, its second parent must be an ancestor of `base` (the default branch's head), so the
// merge brings in only the default branch, never a side branch of the feature's own.
export async function cleanUpdate({ git, commit, first, base }) {
  if (typeof commit !== 'string' || !FULL_SHA.test(commit)) return false;
  // `commit` is a full ID, so nothing here reads as an option (rev-parse without --verify echoes --end-of-options).
  const listed = await git([...NO_HOOKS, 'rev-parse', `${commit}^{commit}`, `${commit}^@`], { input: '' });
  if (listed.code !== 0) return false;
  const [, ...parents] = listed.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
  if (parents.length !== 2 || !parents.every((p) => FULL_SHA.test(p))) return false;
  if (first !== undefined && parents[0] !== first) return false;
  if (base !== undefined) {
    const fromBase = await git([...NO_HOOKS, 'merge-base', '--is-ancestor', '--end-of-options', parents[1], base], { input: '' });
    if (fromBase.code !== 0) return false;
  }
  const merged = await git([...MERGE_ONLY, 'merge-tree', '--write-tree', '--no-messages', '--end-of-options', ...parents], { input: '' });
  if (merged.code !== 0) return false;
  const own = await git([...NO_HOOKS, 'rev-parse', '--verify', '-q', `${commit}^{tree}`], { input: '' });
  return own.code === 0 && own.stdout.trim() === merged.stdout.split('\n')[0].trim();
}

// The author and committer of the commits the helper makes itself.
const WHEELHOUSE_AUTHOR = {
  GIT_AUTHOR_NAME: 'Wheelhouse', GIT_AUTHOR_EMAIL: 'wheelhouse@invalid', GIT_COMMITTER_NAME: 'Wheelhouse', GIT_COMMITTER_EMAIL: 'wheelhouse@invalid',
};

const ciPatterns = (config) => [...CI_FILES, ...config.ciFiles];
const touchesCi = (paths, config) => paths.some((file) => ciPatterns(config).some((p) => matchGlob(p, file, { ignoreCase: true })));

// The incident the gate weighs for a pull request, from the views (design section 12): none open
// is `{ open: false }`. With any open, it is a fix when a verified `incident-fix` of any open
// incident names this pull request (the fix the director clicked is the point); otherwise the id
// is an open incident's, so the reason names one.
// `fix` is a red-main incident's fix as fixOfRun found it, from the helper's own record of a fix-main run: the pull
// request it names is that incident's fix too (Archon design, section 7.7). No caller's word gives one.
export function incidentFor(views, number, { fix = null } = {}) {
  const open = views.incidents?.open;
  if (!Array.isArray(open)) return { open: true, isFix: false };
  if (open.length === 0) return { open: false };
  // A red-main fix passes only its own incident: while another is open, only the director's click lets it through.
  const alone = open.length === 1;
  const fixing = open.find((i) => (Array.isArray(i.fixes) && i.fixes.includes(number))
    || (alone && i.kind === 'red-main' && fix?.incident === i.id && fix.pr === number));
  return { open: true, id: (fixing ?? open[0]).id, isFix: fixing !== undefined };
}

// A red-main incident's fix (section 7.7): `call` is the fix-main lane's merge step's { runId, pr, head, incident };
// `opened` the helper's own record of the run that opened the pull request (routes.js openedOf); `headSha` the pull
// request's head on the host now. The fix is { incident, pr, head } only when that run, of the fix-main lane, opened
// that pull request at that head for that incident, the head hasn't moved, and that red-main incident is open;
// otherwise null, and the pull request meets the gate as any other does.
export function fixOfRun({ views, opened, call, headSha } = {}) {
  if (!opened || !call || typeof call.runId !== 'string' || !/^[0-9a-f]{40}$/.test(call.head ?? '')) return null;
  if (opened.lane !== 'fix-main' || opened.runId !== call.runId || opened.incident !== call.incident || opened.head !== call.head || headSha !== call.head) return null;
  const open = Array.isArray(views?.incidents?.open) ? views.incidents.open : [];
  if (!open.some((i) => i?.kind === 'red-main' && i.id === call.incident)) return null;
  return { incident: call.incident, pr: call.pr, head: call.head };
}

// `npm test` when the project in `folder` has a test script of its own in its package.json (not npm's placeholder,
// which only fails), or null.
function npmTestOf(folder) {
  try {
    return hasTestScript(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')) ? 'npm test' : null;
  } catch {
    return null;
  }
}

// The keys the merge gate counts: this computer's own alone (design section 24.3 item 1).
function ownKeyOnly() {
  const own = ownKey();
  if (own === null) return [];
  // The keys a renewal retired still verify what they signed (scripts/state/key-renewal.js).
  const retired = readEnrolled().filter((e) => e.computer === own.computer && e.publicKey !== own.publicKey && typeof e.retiredAt === 'string');
  return [{ computer: own.computer, publicKey: own.publicKey }, ...retired.map((e) => ({ computer: e.computer, publicKey: e.publicKey, retiredAt: e.retiredAt }))];
}

const STATE_DAMAGED = 'the state has damaged events, so an open incident or a shown-first change can\'t be ruled out';

// The work a pull request's head branch names: `feature/<work>` or `feature/<work>/<slice>`.
const FEATURE_BRANCH = new RegExp(`^feature/(${SLUG.source.slice(1, -1)})(?:/[^/]+)?$`);

// Whether the work's signed approval makes the director's approval of this pull request needed
// because the work is shown first (design section 12). The wish is read from the views, which
// take it from the verified `approve-work` alone, never from the work event or the caller, and
// keep it once any of the work's approvals said it, in any lane or for any document (ruling R120).
// A branch that names no work, or work never approved shown first, adds nothing. For work now in
// the feature lane, only a pull request that changes one of the project's flag files counts (the
// switch-on); with no flag files listed, or in any other lane, every pull request of the work does.
export function shownFirstNeeded({ views, headRef, paths, config }) {
  const work = FEATURE_BRANCH.exec(typeof headRef === 'string' ? headRef : '')?.[1];
  if (work === undefined || !Object.hasOwn(views.work ?? {}, work)) return false;
  const w = views.work[work];
  if (w.shownFirst !== true && w.approval?.shownFirst !== true) return false;
  if (w.work?.data?.lane !== 'feature' || config.flagFiles.length === 0) return true;
  return paths.some((file) => config.flagFiles.some((p) => matchGlob(p, file, { ignoreCase: true })));
}

// The git configuration files of a folder, read with fs only: running git
// there could run what the folder's configuration names. Null when the folder
// has no repository; throws when one cannot be read.
function folderGitConfigs(dir) {
  const readIf = (file) => {
    try { return fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
  };
  const dot = path.join(dir, '.git');
  let gitdir = null;
  let stat = null;
  try { stat = fs.lstatSync(dot); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (stat?.isDirectory()) {
    gitdir = dot;
  } else if (stat) {
    const match = /^gitdir:\s*(.+?)\s*$/m.exec(readIf(dot));
    if (!match) throw new Error('the folder\'s .git file could not be read');
    gitdir = path.resolve(dir, match[1]);
  } else if (fs.existsSync(path.join(dir, 'HEAD')) && fs.existsSync(path.join(dir, 'objects'))) {
    gitdir = dir;
  }
  if (gitdir === null) return null;
  const dirs = [gitdir];
  const common = readIf(path.join(gitdir, 'commondir')).trim();
  if (common !== '') dirs.push(path.resolve(gitdir, common));
  return dirs.flatMap((d) => [readIf(path.join(d, 'config')), readIf(path.join(d, 'config.worktree'))]);
}

// The git directory of `dir` to read from, found by real path, or why it may not be read (design
// section 24.7): { gitdir } or { refused }. It and its common directory must lie inside `root`, and
// outside Wheelhouse's own repositories (each project's record, lock and mirror, the settings) unless
// `own` (the lock clone or the mirror); it must be a git directory by git's own test (HEAD, with
// objects/ and refs/ in it or in its common directory), so a decoy .git that git would pass over is
// refused rather than looked past; and neither may borrow objects through an alternates file, nor hold
// a symlink among its objects or refs. A .git file, a .git symlink and a commondir file can each point
// anywhere, so a folder in the project could otherwise hand over the private record. Read with fs only,
// as folderGitConfigs is. The caller reads from the gitdir given, strictly, never from `dir`.
export function checkedGitDir(dir, { root, own = false }) {
  const refused = { refused: PUSH_REFUSALS.gitOutside };
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
  let gitdir = null;
  try {
    const dot = path.join(dir, '.git');
    let stat = null;
    try { stat = fs.lstatSync(dot); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (stat?.isDirectory() || stat?.isSymbolicLink()) {
      gitdir = real(dot);
    } else if (stat) {
      const match = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dot, 'utf8'));
      if (match) gitdir = real(path.resolve(dir, match[1]));
    } else {
      gitdir = real(dir);
    }
    if (gitdir === null) return refused;
    const dirs = [gitdir];
    let common = '';
    try { common = fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (common !== '') {
      const commonDir = real(path.resolve(gitdir, common));
      if (commonDir === null) return refused;
      dirs.push(commonDir);
    }
    const base = dirs.at(-1);
    if (!isFile(path.join(gitdir, 'HEAD')) || !isDir(path.join(base, 'objects')) || !isDir(path.join(base, 'refs'))) return refused;
    const ownRepos = [path.join(wheelhouseHome(), 'projects'), profileDir(), oldProfileDir(), path.join(wheelhouseHome(), 'lineage')];
    for (const d of dirs) {
      if (!isInsideFolder(root, d)) return refused;
      if (!own && ownRepos.some((repo) => isInsideFolder(repo, d))) return refused;
      for (const name of ['alternates', 'http-alternates']) {
        if (fs.existsSync(path.join(d, 'objects', 'info', name))) return refused;
      }
      if (hasSymlink(path.join(d, 'objects'), 2) || hasSymlink(path.join(d, 'refs'), Infinity) || hasSymlink(path.join(d, 'packed-refs'), 0)) return refused;
    }
    return { gitdir };
  } catch {
    return refused;
  }
}

// Whether `p`, or anything below it to `depth` levels, is a symlink. A missing `p` holds none, and
// nor does a folder gone by the time it is listed: git's own background tidying (a repack, run
// detached after a commit, fetch or merge) removes loose-object folders while they are walked.
function hasSymlink(p, depth) {
  let stat;
  try { stat = fs.lstatSync(p); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (stat.isSymbolicLink()) return true;
  if (!stat.isDirectory() || depth <= 0) return false;
  let names;
  try { names = fs.readdirSync(p); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  return names.some((name) => hasSymlink(path.join(p, name), depth - 1));
}

function isPartialClone(dir) {
  const configs = folderGitConfigs(dir);
  // No repository in the folder itself: git would also try <dir>.git, which is not read here.
  if (configs === null) throw new Error('no repository in the folder');
  // An included file is not followed, so a config that includes one is not read.
  return configs.some((text) => /promisor|partialclone|\[\s*include/i.test(text));
}

// A repository's git settings that the look refused (or could not read): its text is the route's refusal.
export { LookRefusal };

const HAND_PUSH = Symbol('push of a branch for changes made by hand');
const HAND_BRANCH_REFUSAL = 'A branch for changes made by hand is Wheelhouse\'s own, made when the director presses Check and add them';
export const PUSH_REFUSALS = {
  plain: 'only a plain branch name may be pushed',
  force: 'a force-push is refused',
  remove: 'a branch is never deleted through the helper',
  same: 'a branch may only be pushed to the branch of the same name',
  defaultBranch: 'the default branch is never pushed to: changes reach it only by a merge',
  unknownDefault: 'the default branch is not known, so nothing is pushed',
  missing: 'that branch does not exist in the folder',
  shallow: 'a shallow repository cannot be checked, so nothing is pushed',
  lock: 'a lock push may only change lock.json',
  merges: 'a lock push may not carry a merge commit',
  ownRequests: 'state and the lock are written through their own requests',
  unchecked: 'the commits being pushed could not be checked',
  ciFile: 'the branch changes a CI file, so it needs the director\'s click on its card',
  ciSignIn: 'sign in to GitHub (or GitLab) on this computer to push the CI change',
  asIsSignIn: 'your git needs a sign-in to push here, and Wheelhouse does not open one: sign in with your git on this computer, then try again',
  outsideProject: 'the folder to push from is not inside the project',
  ownHistory: 'the branch holds the history of Wheelhouse\'s own records, so nothing is sent',
  gitOutside: 'the folder\'s git directory is not inside the project, or links outside it, so nothing is read from it',
  notOwn: 'that is not the branch this folder is on: a push sends only the folder\'s own branch',
  partialClone: 'the folder is set up to fetch missing objects from elsewhere, so it is not read',
  movedOn: 'the host\'s branch has moved on since this one was taken from it',
  prBase: 'a pull request may only be opened against the default branch',
};

// Why /pr/update-branch leaves a pull request alone: only the loop's own feature branches, in
// this repository and against the default branch, are brought up to date.
const UPDATE_REFUSALS = {
  base: 'only a pull request against the default branch is brought up to date',
  branch: 'only a pull request from a feature/<work> branch is brought up to date',
  fork: 'the pull request\'s head is not this repository\'s branch of that name, so it is not brought up to date: it may come from a fork',
};

// Why a feature session's pull (/pull) brings nothing in.
export const PULL_REFUSALS = {
  plain: 'only a plain branch name can be brought in',
  feature: 'only a feature/<work> branch is brought in through the helper',
  notOwn: 'that is not the branch this folder is on: a pull brings in only the worktree\'s own branch',
  outsideProject: 'the folder to bring the branch into is not inside the project',
  shallow: 'a shallow repository cannot be checked, so nothing is brought in',
  tooLarge: 'what the host\'s branch adds is too large to hand back through the helper',
  unread: 'the host\'s branch could not be read',
  from: 'a pull brings in the worktree\'s own branch, or with from: default the default branch, and nothing else',
};

// A plain branch name: [A-Za-z0-9._/-], not refs/..., not HEAD, and nothing git
// would read as an option or refuse as a ref name.
function plainBranch(name) {
  return typeof name === 'string'
    && /^[A-Za-z0-9._/-]+$/.test(name)
    && !name.startsWith('refs/')
    && name !== 'HEAD'
    && !/^[-./]/.test(name)
    && !/[/.]$/.test(name)
    && !name.includes('..')
    && !name.includes('//')
    && !name.includes('/.')
    && !name.endsWith('.lock');
}

// What a lock push may carry, by status letter, new mode and path. 100644 is a plain file: no
// symlinks, gitlinks or executables. The records are never pushed (design section 24.1).
const ALLOWED_CHANGE = {
  [LOCK_BRANCH]: (status, mode, file) => (status === 'A' || status === 'M') && mode === '100644' && file === 'lock.json',
};

// Checks every commit up to `sha` that the remote's copy of `branch` lacks.
// The remote's copy is fetched first; with none, every commit is checked, the
// root commit included.
async function checkCommits({ dir, branch, sha, gitRun, allowed, refused }) {
  const git = (args) => gitRun('git', args, { cwd: dir, env: { GIT_NO_REPLACE_OBJECTS: '1' } });
  const tracking = `refs/remotes/${REMOTE}/${branch}`;
  let range = [sha];
  const fetched = await git(['fetch', '-q', '--no-tags', REMOTE, `+refs/heads/${branch}:${tracking}`]);
  if (fetched.code === 0) {
    range = [sha, `^${tracking}`];
  } else {
    const listed = await git(['ls-remote', '--heads', REMOTE, `refs/heads/${branch}`]);
    // `away`: the host could not be reached at all, which the caller says in its own line.
    if (listed.code !== 0) {
      const kind = outputKind(`${fetched.stderr}\n${listed.stderr}`);
      return { allowed: false, refused: PUSH_REFUSALS.unchecked, away: kind === 'unreachable', untrusted: kind === 'certificate' };
    }
    if (listed.stdout.trim() !== '') return { allowed: false, refused: PUSH_REFUSALS.unchecked };
  }
  const listed = await git(['rev-list', '--parents', ...range, '--']);
  if (listed.code !== 0) return { allowed: false, refused: PUSH_REFUSALS.unchecked };
  for (const line of listed.stdout.split('\n').filter(Boolean)) {
    const [commit, ...parents] = line.trim().split(/\s+/);
    if (parents.length > 1) return { allowed: false, refused: PUSH_REFUSALS.merges };
    const changed = await git(['diff-tree', '--no-commit-id', '-r', '--raw', '--no-renames', '-z', '--root', commit]);
    if (changed.code !== 0) return { allowed: false, refused: PUSH_REFUSALS.unchecked };
    // -z --raw: ":<old mode> <new mode> <old id> <new id> <status>\0<path>\0" per file.
    const parts = changed.stdout.split('\0');
    for (let i = 0; i < parts.length; i += 2) {
      const meta = parts[i];
      if (meta === '') break;
      const [, newMode, , , status] = meta.replace(/^:/, '').split(' ');
      const file = parts[i + 1];
      if (typeof file !== 'string' || !allowed(status, newMode, file)) return { allowed: false, refused };
    }
  }
  return { allowed: true };
}

// The spelling rules alone: `<branch>` or `<branch>:<branch>`, no `+`, a plain
// name, not the default branch.
export function checkRefspec(refspec, defaultBranch) {
  if (typeof refspec !== 'string' || refspec === '') return { allowed: false, refused: PUSH_REFUSALS.plain };
  if (refspec.startsWith('+')) return { allowed: false, refused: PUSH_REFUSALS.force };
  if (refspec.startsWith(':')) return { allowed: false, refused: PUSH_REFUSALS.remove };
  const parts = refspec.split(':');
  if (parts.length > 2) return { allowed: false, refused: PUSH_REFUSALS.plain };
  const [source, target = source] = parts;
  if (!plainBranch(source)) return { allowed: false, refused: PUSH_REFUSALS.plain };
  if (target !== source) return { allowed: false, refused: PUSH_REFUSALS.same };
  if (typeof defaultBranch !== 'string' || defaultBranch === '') return { allowed: false, refused: PUSH_REFUSALS.unknownDefault };
  if (source === defaultBranch) return { allowed: false, refused: PUSH_REFUSALS.defaultBranch };
  return { allowed: true, branch: source };
}

// Whether a push may go ahead: the spelling rules, then, in `dir`, the commit
// being pushed (`sha`, or the branch's own commit when not given). A shallow
// repository is refused. A lock push may only change lock.json. Resolves with the commit checked,
// which is the one to push.
export async function checkPush({
  refspec, dir, defaultBranch, lockBranch = LOCK_BRANCH, gitRun, sha,
}) {
  // The runner is the caller's fenced one; there is no unfenced default.
  if (typeof gitRun !== 'function') throw new Error('checkPush needs a fenced git runner');
  const spelled = checkRefspec(refspec, defaultBranch);
  if (!spelled.allowed) return spelled;
  const { branch } = spelled;
  const git = (args) => gitRun('git', args, { cwd: dir, env: { GIT_NO_REPLACE_OBJECTS: '1' } });

  const shallow = await git(['rev-parse', '--is-shallow-repository']);
  if (shallow.code !== 0) return { allowed: false, refused: PUSH_REFUSALS.unchecked };
  if (shallow.stdout.trim() === 'true') return { allowed: false, refused: PUSH_REFUSALS.shallow };

  const resolved = await git(['rev-parse', '--verify', '-q', `${sha ?? `refs/heads/${branch}`}^{commit}`]);
  const commit = resolved.stdout.trim();
  if (resolved.code !== 0 || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) return { allowed: false, refused: PUSH_REFUSALS.missing };

  if (branch === lockBranch) {
    const checked = await checkCommits({ dir, branch, sha: commit, gitRun, allowed: ALLOWED_CHANGE[LOCK_BRANCH], refused: PUSH_REFUSALS.lock });
    if (!checked.allowed) return checked;
  }
  return { allowed: true, branch, sha: commit };
}

// --- keeping secrets out of answers ---
// `hide` and `cleanDeep` are in scripts/lib/clean.js, which the setup engine uses too.

// The secrets in a connection's environment: the keys themselves, and the
// header git is given, with the base64 inside it and the key that decodes from it.
export function secretsOf(env) {
  const out = new Set();
  const add = (value) => { if (typeof value === 'string' && value.length >= 8) out.add(value); };
  for (const [name, value] of Object.entries(env ?? {})) {
    if (typeof value !== 'string') continue;
    if (name === 'GH_TOKEN' || name === 'GITLAB_TOKEN') add(value);
    if (/^GIT_CONFIG_VALUE_\d+$/.test(name)) {
      add(value);
      const match = /\b(?:basic|bearer)\s+(\S+)/i.exec(value);
      if (match) {
        add(match[1]);
        const decoded = Buffer.from(match[1], 'base64').toString('utf8');
        if (/^[\x20-\x7e]+$/.test(decoded)) {
          add(decoded);
          add(decoded.slice(decoded.indexOf(':') + 1));
        }
      }
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}

// For refusals and errors: the adapter's scrub (key-like text), then every
// secret and any credentials in an address.
function clean(text, secrets) {
  return hide(scrub(hide(text, secrets), Object.fromEntries(secrets.map((s, i) => [i, s]))), secrets);
}

// --- serving ---

// One in-flight call per project: concurrent requests share it, so a rotating
// renewal key is never used twice at once.
export function serialisePerProject(fn) {
  const inFlight = new Map();
  return (project, ...rest) => {
    if (inFlight.has(project)) return inFlight.get(project);
    const promise = Promise.resolve().then(() => fn(project, ...rest));
    inFlight.set(project, promise);
    const done = () => { if (inFlight.get(project) === promise) inFlight.delete(project); };
    promise.then(done, done);
    return promise;
  };
}

// envFor for the real helper: the connection's mode, and its environment from childEnv.
export function envForConnection(connectionFor, { fetch, now, keys, borrow } = {}) {
  return async (project) => {
    const connection = await connectionFor(project);
    // The as-is connection with no tool (backend rest) reads with the director's own key, lent for this request.
    const env = await childEnv(connection, { fetch, now, keys });
    if (connection?.mode === 'as-is') Object.assign(env, await readEnv(connection, { borrow }));
    return { mode: connection?.mode, env };
  };
}

// envFor may answer `{ mode, env }` or a bare environment. A bare one is quick
// when it carries no key, narrow when it does.
export function connectionOf(answer) {
  if (answer && typeof answer === 'object' && (answer.mode === 'quick' || answer.mode === 'narrow' || answer.mode === 'as-is')
    && answer.env && typeof answer.env === 'object') {
    return { mode: answer.mode, env: answer.env };
  }
  const env = answer && typeof answer === 'object' ? answer : {};
  // A GIT_CONFIG_VALUE_<n> is a key unless its setting is the company's certificate (company-ca.js).
  const keyed = Object.keys(env).some((k) => k === 'GH_TOKEN' || k === 'GITLAB_TOKEN'
    || (/^GIT_CONFIG_VALUE_\d+$/.test(k) && !certificateSetting(env[`GIT_CONFIG_KEY_${k.slice('GIT_CONFIG_VALUE_'.length)}`])));
  return { mode: keyed ? 'narrow' : 'quick', env };
}

class Refusal extends Error {}
const refuse = (message) => { throw new Refusal(message); };

const NOT_IN_PROJECT = 'This folder is not inside a Wheelhouse project, so the helper does not know which project to act on.';
const FOLDER_NOT_PROJECT = 'the folder given is not inside the project named';

// The project whose folder holds `cwd`, a full path.
function placeFolder(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) refuse('the folder must be a full path');
  const found = projectForFolder(cwd);
  if (!found) refuse(NOT_IN_PROJECT);
  return found.project;
}

// Beside the runbook's routes, the routes a feature session's commands (scripts/feature/cli.js)
// call. Those commands, like runbook.js, run inside the sandbox, which cannot read
// ~/.wheelhouse: each sends its folder as `cwd`, and the project is placed here.
const FOLDER_ROUTES = ['/state/answer', '/pr/open', '/config', '/push', '/pull', '/data/check'];

// Why a premium setting that allows the model is refused anywhere but from its own card's click.
const PREMIUM_OWN_CARD = 'the premium model is allowed only by a click on its own card; anything else can only set it back to off';

const NOT_MAIN_CHECKOUT = 'the Bosun\'s commands run only in the project\'s main checkout';

// The project whose main checkout `folder` is, for /foreman/run (ruling R156): placed from this
// computer's records, as placeFolder does, and refused for any other folder inside the project,
// a feature's worktree among them. No project the request names counts.
function placeMainCheckout(folder) {
  const project = placeFolder(folder);
  const real = (p) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return null;
    }
  };
  const record = readProject(project);
  const here = real(folder);
  if (here === null || typeof record?.folder !== 'string' || here !== real(record.folder)) refuse(NOT_MAIN_CHECKOUT);
  return project;
}

// The request with its project placed from `cwd`. A request that names a project too must
// name the one the folder is in, or it is refused: the folder is placed from this computer's
// records, a project name is only the caller's word, so the name never steers a request away
// from where its folder lies.
function placed(body) {
  const project = placeFolder(body.cwd);
  if (body.project !== undefined && body.project !== project) refuse(FOLDER_NOT_PROJECT);
  return { ...body, project };
}

// Beside the runbook's own routes, these carry on with the director's sign-in once step 2 has
// removed the narrow key: reading a pull request, and recording a signed click, so the
// director's approval of the restore pull request can still be read and kept; and the foreman's
// commands, whose route uses no connection itself (each call its child makes gets its own).
const FALL_BACK_ROUTES = ['/pr/state', '/state/record', '/foreman/run'];

// The front desk's requests (scripts/frontdesk/cli.js), which come from inside the sandbox, where
// ~/.wheelhouse cannot be read: like the runbook's, each may give `cwd`, a full path, and the
// helper places the project from it.
const PLACED_ROUTES = [
  '/state/views', '/state/write', '/pr/state', '/pr/preview', '/session/mark', '/session/note', '/session/seat', '/crew/page', '/crew/helm', '/cards/chat-click', '/cards/hook-shown', '/cards/hook-click', '/cards/hook-auto', '/cards/earnable', '/cards/apply',
  '/desk/read', '/desk/act', '/desk/watch',
  '/local/undo', '/undo', '/local/move',
  '/survey/carry-on', '/survey/archive', '/survey/restore', '/premium/card', '/premium/check', '/premium/state', '/premium/failed',
  '/engine-switch', '/compact-window', '/state/work-card',
  '/alerts/ntfy', '/alerts/telegram', '/alerts/status', '/alerts/off',
];

// The marks a session sends (ruling P5-19), each with its fields and what each must be.
const MARK_TEXT_CHARS = 200;
const markText = (v) => typeof v === 'string' && v !== '' && v.length <= MARK_TEXT_CHARS && !/[\u0000-\u001f]/.test(v);
const SESSION_MARKS = Object.freeze({
  'unknown-tool': { name: markText },
  compaction: { trigger: (v) => v === undefined || markText(v) },
  deadline: { event: markText },
  // A question the harness answered by itself (Autopilot): the director's session is told once to switch it off.
  'auto-answer': {},
});
// The longest card name or label a chat click carries, and the longest of the director's own words with one.
const CHAT_TEXT_CHARS = 500;
const CHAT_WORDS_CHARS = 4000;
// The longest card words and the most options a hook's click names.
const HOOK_CARD_CHARS = 20000;
const HOOK_OPTIONS_MAX = 12;
// The option that hands the builder the director's own words (ruling P5-27 k): the only click that carries them.
const SUGGEST = 'Suggest a change…';
// The fields of a card-answer that only the helper's click routes write.
const CLICK_FIELDS = ['proof', 'commit', 'hash', 'text'];


function checkProject(project) {
  try {
    stateDir(project);
  } catch {
    refuse('the project name is not valid');
  }
  return project;
}

function socketLimit(platform) {
  return platform === 'linux' ? 107 : 103;
}

// Asks the address for /health: 'helper' when a Wheelhouse helper answers,
// 'none' when nothing listens, 'other' otherwise. A fresh connection each
// time: a kept one may belong to a helper that has gone.
function probe(address) {
  return new Promise((resolve) => {
    const req = http.get({ socketPath: address, path: '/health', timeout: PROBE_MS, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (text.length < 4096) text += c; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(text)?.ok === true ? 'helper' : 'other');
        } catch {
          resolve('other');
        }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve('other'); });
    req.on('error', (error) => resolve(error.code === 'ECONNREFUSED' || error.code === 'ENOENT' ? 'none' : 'other'));
  });
}

const ALREADY = 'A Wheelhouse helper is already running at this address, so a second was not started';
const OTHER = 'Something other than a Wheelhouse helper answers at the helper\'s address, so the helper was not started';

function send(res, status, answer, headers = {}) {
  const body = JSON.stringify(answer);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

// The request's body, or null when it passed 1 MB: then a 413 has been sent
// and the connection is closed once it has gone.
function readBody(req, res) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const onData = (chunk) => {
      size += chunk.length;
      if (size <= MOST_BODY) {
        chunks.push(chunk);
        return;
      }
      req.off('data', onData);
      req.pause();
      res.on('finish', () => req.socket?.destroy());
      send(res, 413, { ok: false, refused: 'the request is larger than 1 MB' }, { connection: 'close' });
      resolve(null);
    };
    req.on('data', onData);
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function startHelper({
  // `connectHost` and `protectHost` stand in for setup's host steps and protection in the move to a host; tests give their own.
  connectHost, protectHost,
  address = helperAddress(), adapterFor, envFor, now = () => new Date(), run = realRun, onArrive = () => {}, fetch = globalThis.fetch, startWaitMs = 30 * 1000,
  // How the helper's own calls to GitLab are made (gitlabApi's run, curl, proxy and caFile; left out, the real ones), the
  // computer's store for keys (keys.js's seam) and the lender of the director's own key. All for tests.
  via = {}, keyDeps, borrow = borrowKey,
  // Whether an agent's picker click is recorded as a hook-click the gate may count (scripts/agents/translators.js). For tests.
  hookClicks = HOOK_CLICKS_LIVE,
  // How the helper asks the director for the Telegram bot token, in the system's own hidden-entry dialog, so it never passes through an
  // agent or a command argument: ({ title, prompt }) -> the text. For tests.
  askToken = (box) => askSecret(box),
  // Whether an update job holds the update lock (scripts/update/journal.js): an update's retire is accepted only then. And
  // how long the helper makes way for an update before it serves normally again. Both are for tests.
  updateHeld = updateLockHeld, updateBoundMs = 3 * 60 * 1000,
  // The outside the update's routes look at (scripts/update/routes.js): its tags, its checks, the signed answers. For tests.
  updateSeams = {},
  // The installed Wheelhouse, whose lineage/manifest.json the gate checks a pull request's provenance against.
  pluginRoot = OWN_ROOT,
  // Wheelhouse's own repository, whose release tags the gate reads (ruling R132).
  wheelhouseRepo = WHEELHOUSE_URL,
  // How the weekly look for a newer release lists Wheelhouse's tags (scripts/update/board.js): null for no look. The test
  // suite sets WHEELHOUSE_NO_RELEASE_LOOK, so a helper started in a test never reaches the network.
  releaseList = process.env.WHEELHOUSE_NO_RELEASE_LOOK === '1' ? null : () => listReleases({ run, url: wheelhouseRepo }),
  // The address a switched project's fetch-mirror rule names: its recorded one; a test whose remote is a folder gives one.
  mirrorAddress = (record) => record.remoteUrl,
  // Setup's steps (a module exporting STEPS), the user's own home, whose Projects folder setup may
  // act in, and how a long step's own process is started (scripts/setup/engine.js).
  setupSteps = STEPS_MODULE, userHome = os.homedir(), spawn = nodeSpawn,
  // The evaluations folder whose records a Thoroughness level's readiness is read from (scripts/eval/run.js).
  evalsFolder = path.join(userHome, '.wheelhouse-evals'),
  // What the helper does once the last uninstall on this computer has finished (scripts/setup/
  // uninstall.js): given its own close, by default it closes; the real helper (helper-main.js) then
  // exits.
  onStop = (close) => close(),
  // Who a commit the helper builds in the project's folder is by (an archive, or putting it back):
  // the signed-in host account, as setup's own commit is (step 7's commitAuthor), given the
  // project's record; a test may give its own.
  authorFor = (record) => commitAuthor({ host: record.host, run, base: record.connection?.baseUrl }),
  // What Claude Code's premium alias stands for on this computer (scripts/setup/best-model.js), asked only after the
  // director's Yes on the premium model's card allows it (/premium/check): a model name, or null. A test gives its own.
  premiumAlias = () => aliasModel(STRONGEST_ALIAS, { run }),
  // What its most capable alias stands for, asked in the same check to tell the premium model from it.
  mostCapableAlias = () => aliasModel(FRONT_DESK_ALIAS, { run }),
  // The build engine (scripts/engine/contract.js) for a registered project whose `engine` setting is the new engine,
  // or null (design on Archon, section 6.3): the helper keeps its continuation host. None by default; the real helper
  // (helper-main.js) gives Archon's adapter. Its wake process is started with `spawn`.
  engineFor = () => null,
  // What All stop's ending of the engine's processes uses (scripts/engine/stop.js): `kill`, `list`, `cwds`, `wait` and
  // `sleep`, each the real one unless a test gives its own. And how often STOP is looked at, so a STOP set without the
  // helper (the STOP word's hook, the runbook's own) cancels the engine's runs too.
  engineStopWith = {}, stopPollMs = 2000,
  // How often the card router and the dispatcher look again for each project on the engine (scripts/engine/runner.js,
  // dispatch-run.js): answers to send, caps to keep, cost records to write, and work to start.
  dispatchMs = 60 * 1000,
  // How often a throwaway home's helper looks at whether its home has been idle for an hour, and how long it waits before
  // the second look that confirms it. Both are for tests.
  idleLookMs = 60 * 1000, idleConfirmMs = 2000,
  platform = process.platform,
  // Runs one check (scripts/checks/run.js); a test on a computer with no sandbox stands in for it.
  check = runCheck,
  // How the engine's fetch mirror of a project is brought up to date before a run starts: the helper's own, from the
  // host with the connection's key, unless a test whose engine reads no mirror gives its own.
  refreshMirror = null,
  // The commit a run's worktree is made from, read in the fetch mirror: the helper's own, unless a test whose engine reads no
  // mirror gives its own: (project) -> the default branch's commit.
  baseOfMirror = null,
  // The folder the merge queue runs in, Wheelhouse's own checkout of the project's fetch mirror (queue-folder.js),
  // unless a test whose engine reads no mirror gives its own: (project) -> { ok, folder } or { ok: false, refused }.
  queueFolder = null,
  // The check the hourly sign-in look runs while a sign-in fact stands (scripts/setup/builder-sign-in.js); a test gives its own.
  signInCheck = null,
} = {}) {
  if (typeof adapterFor !== 'function') throw new Error('The helper needs an adapterFor function');
  if (typeof envFor !== 'function') throw new Error('The helper needs an envFor function');
  const pipe = PIPE.test(address);
  if (!pipe && Buffer.byteLength(address) > socketLimit(process.platform)) {
    throw new Error(`The helper's socket path is too long for this system (${Buffer.byteLength(address)} bytes, at most ${socketLimit(process.platform)}): set WHEELHOUSE_HOME to a shorter folder`);
  }

  // Two helpers started at once would both see no socket, and the second would remove the
  // first's and listen in its place, leaving the first running on a socket nobody can reach.
  // So from the probe to the listen one start holds a lock file beside the socket; a lock
  // whose process has gone is taken over. The later start finds the earlier one answering.
  const releaseStart = pipe ? () => {} : await takeStartLock(`${address}.start`, { message: 'Another helper is starting', waitMs: startWaitMs });
  try {
    const found = await probe(address);
    if (found === 'helper') throw new Error(ALREADY);
    if (found === 'other') throw new Error(OTHER);
    if (!pipe) {
      let stat = null;
      try { stat = fs.lstatSync(address); } catch { /* nothing there */ }
      if (stat && !stat.isSocket()) throw new Error('There is a file at the helper\'s address that is not a socket, so it was left alone');
      if (stat) fs.rmSync(address, { force: true });
    }
  } catch (error) {
    releaseStart();
    throw error;
  }

  const sharedEnv = serialisePerProject((project) => envFor(project));

  // The company's certificate for a project record's GitLab address, added to a git environment.
  const companyGit = (env, record) => companyGitEnv(env, { host: record?.host, base: gitlabBaseOf(record) ?? undefined });
  // Where GitLab was lately out of reach, by project, for the board (served on /health).
  const awayLog = makeAwayLog({ now });
  // The commit status that marks a pull request as waiting on a decision, said once for a commit and what it waits on.
  const decisionPosted = new Map();
  const markDecisionStatus = ({ project, adapter, sha, work, views, waiting }) => {
    if (!decisionPosted.has(project)) decisionPosted.set(project, new Map());
    return setDecisionStatus({
      adapter, sha, waiting, any: questionsOf(views, work).length > 0,
      events: () => listEvents(stateDir(project), { report: () => {} }), enrolled: ownKeyOnly(), posted: decisionPosted.get(project),
    });
  };

  // Each request reads the environment once, before anything else, keeps its
  // secrets for scrubbing that request's answer, and gives that same
  // environment to the adapter.
  // The narrow connection's key is gone (the runbook's step 2 deletes it): the runbook's own
  // routes, and FALL_BACK_ROUTES, carry on with the director's sign-in, as the quick connection does.
  async function narrowKeyMissing(project) {
    const connection = readProject(project)?.connection;
    if (connection?.mode !== 'narrow') return false;
    try {
      const key = await findKey(connection.host === 'github' ? 'github-app' : `gitlab-project-${connection.projectId}`, keyDeps);
      const token = connection.host === 'github' ? key?.accessToken : key?.token;
      return typeof token !== 'string' || token === '';
    } catch {
      return false; // damaged, or no usable name: the usual path says so
    }
  }

  async function contextFor(project, { fallBack = false } = {}) {
    // Only where the connection's environment cannot be made because the key is gone.
    let found;
    let signedOut = false;
    try {
      found = connectionOf(await sharedEnv(project));
    } catch (error) {
      if (!fallBack || !(await narrowKeyMissing(project))) throw error;
      signedOut = true;
      found = { mode: 'quick', env: {} };
    }
    const { mode, env } = found;
    let adapter = null;
    return {
      mode,
      env,
      signedOut,
      looked: new Map(),
      // What git gets in the helper's own repositories for this connection, and the transport the
      // project's recorded remote needs (a local path only for a stand-in host), with the company's
      // certificate for this project's GitLab address when setup has made it (company-ca.js). The
      // certificate's pairs are added after the sign-in's, and safeGitEnv (the route every call
      // takes) keeps any pair that is not a fence key.
      gitEnv: companyGit(gitEnvOf(mode, env, readProject(project)?.host, remoteOf(project)), readProject(project)),
      reach: reachFor(remoteOf(project)),
      secrets: secretsOf(env),
      adapter: async () => {
        adapter ??= Promise.resolve(adapterFor(project, { env, envFor: async () => env, now, write: ({ event }) => checkWrite(project, event) }));
        return adapter;
      },
    };
  }

  const defaults = new Map();
  function defaultBranchOf(project, adapter) {
    if (!defaults.has(project)) {
      const promise = Promise.resolve().then(() => adapter.defaultBranch());
      defaults.set(project, promise);
      promise.catch(() => defaults.delete(project));
    }
    return defaults.get(project);
  }

  // STOP and bypass are read here, when a request's turn comes, never when it
  // arrived: a request queued before STOP was set still reads it.
  const STOP_REFUSAL = { ok: false, refused: 'All stop is on' };
  const stopped = () => stopState().on;
  const BYPASS_PUSH = 'a session on this computer is in bypass mode';

  const queues = new Map();
  function oneAtATime(key, fn) {
    const before = queues.get(key) ?? Promise.resolve();
    const next = before.catch(() => {}).then(fn);
    queues.set(key, next);
    const done = () => { if (queues.get(key) === next) queues.delete(key); };
    next.then(done, done);
    return next;
  }

  // A runner for git with the given environment over the clean base, and a time limit, so a hung
  // remote or folder cannot hold up a queue. Every call goes through the shared fence (safeGitEnv):
  // the director's global and system git config never reach it, hooks are off, only an allowed list
  // of GIT_ variables passes, and the one transport is the one `reach` names, which comes from the
  // project's recorded remote and never from `env`. The quick connection signs in through the host
  // tool (directorSignIn, as the sole credential helper) rather than through the director's own
  // git config, which stays shut out (design section 12.9's git item); the narrow connection's key
  // travels in `env`.
  const gitIn = (env, timeoutMs = HOST_MS, reach = 'https') => (file, args, options = {}) => run(file, args, {
    timeoutMs, ...options, baseEnv: withoutGitVars(process.env), env: safeGitEnv({ ...GIT_BASE, ...env, ...options.env }, { reach }),
  });
  const unkeyed = gitIn({});
  // The connection's git over the project's (or profile's) recorded remote.
  const keyedFor = (ctx) => gitIn(ctx.gitEnv, HOST_MS, ctx.reach);

  // Each request looks once at each repository of its own it uses (the mirror, the lock clone, the
  // private record and the settings, the lineage mirror) and at the folder it copies from, before its first git call
  // there: the repository's config may hold nothing setup's allowed list leaves out. The answer, or
  // the refusal, is kept in the request's context, so later calls there neither look again nor skip
  // the refusal. `marker` is the file whose presence says a repository is there to look at (a
  // repository not made yet has no config to hold anything).
  // `list` is 'own' (the default) for a repository Wheelhouse made, or 'project' for a director's
  // project folder (the one being copied from), as in scripts/lib/safe-git.js.
  async function lookOnce(ctx, dir, marker = null, what = null, list = 'own') {
    if (marker !== null && !fs.existsSync(path.join(dir, marker))) return;
    const { looked } = ctx;
    if (!(looked instanceof Map)) throw new Error('the request has no record of the repositories it has looked at');
    let key = path.resolve(dir);
    try { key = fs.realpathSync.native(dir); } catch { /* the look says what is wrong */ }
    // A look under the own list (the stricter) answers a later request for the project list; a look under
    // the project list does not answer one for the own list.
    const have = looked.get(key);
    if (have === undefined || (have.list === 'project' && list === 'own')) {
      looked.set(key, {
        list,
        done: lookAtSettings({ run, cwd: dir, list }).then((found) => {
          if (found.unread || found.keys.length > 0) throw new LookRefusal(lookRefusalLine('helper', found, { what }));
        }),
      });
    }
    await looked.get(key).done;
  }
  const lookAtState = (ctx, project) => lookOnce(ctx, stateDir(project), '.git', "the project's private record");
  const lookAtMirror = (ctx, project) => lookOnce(ctx, path.join(stateDir(project), '..', 'mirror.git'), 'HEAD', "the project's mirror repository");
  // Whether the mirror's look refused in this request: then nothing more runs git there.
  async function mirrorRefused(ctx, project) {
    try {
      await lookAtMirror(ctx, project);
      return false;
    } catch {
      return true;
    }
  }
  const lookAtLock = (ctx, project) => lookOnce(ctx, path.join(stateDir(project), '..', 'lock'), '.git', "the project's lock repository");

  // Nothing more goes into a home while its project moves, or it would never reach the host.
  const movingHome = (project) => readProject(project)?.host === 'local' && holdsWork(project);

  // The lock clone is used by pushes and merges alike: one git call at a time. A project in git alone has no lock branch:
  // no computer but this one can reach its home, so the home's mark stands for the lock (spec 7.3).
  function lockHeld(project, ctx) {
    if (readProject(project)?.host === 'local') return homeReadable(project);
    return oneAtATime(`lock:${project}`, async () => {
      // A refusal of the lock clone's look ends the request here.
      await lookAtLock(ctx, project);
      const counter = heldCounter({ project });
      return counter !== null && (await holdsLock({ project, counter, env: ctx.gitEnv })) === true;
    });
  }

  // Where the project's mirror pushes to: the recorded address, or for a project in git alone the place its adapter names.
  async function pushTargetOf(project, ctx) {
    if (readProject(project)?.host !== 'local') return readProject(project)?.remoteUrl;
    return (await ctx.adapter()).pushTarget()?.url;
  }

  // The project's mirror, made if missing, with origin set from Wheelhouse's record of the project:
  // the private record has no remote to find it from (design section 24.1).
  async function mirrorFor(project, ctx) {
    await lookAtMirror(ctx, project);
    const plain = unkeyed;
    const url = String((await pushTargetOf(project, ctx)) ?? '').trim();
    if (url === '') refuse('the project has no repository recorded to find it from');
    if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]*@/.test(url)) {
      refuse('the project\'s repository address carries credentials, so nothing is pushed: keys travel only in the environment');
    }
    const mirror = path.join(stateDir(project), '..', 'mirror.git');
    if (!fs.existsSync(path.join(mirror, 'HEAD'))) {
      fs.rmSync(mirror, { recursive: true, force: true });
      fs.mkdirSync(mirror, { recursive: true });
      if ((await plain('git', ['init', '-q', '--bare'], { cwd: mirror })).code !== 0) refuse('the project\'s mirror could not be made');
    }
    if ((await plain('git', ['config', '--end-of-options', `remote.${REMOTE}.url`, url], { cwd: mirror })).code !== 0) {
      refuse('the project\'s mirror could not be set up');
    }
    return mirror;
  }

  // The mirror keeps what the next fetch negotiates from, and nothing else between requests.
  // The default branch's copy (BASE_REF) stays, so the next fetch asks only for what is new;
  // the refs made per request (incoming, each pull request's head, any other) are dropped
  // after each push and merge. Called inside the project's mirror queue.
  async function dropRequestRefs(project, ctx) {
    try {
      if (await mirrorRefused(ctx, project)) return;
      const mirror = path.join(stateDir(project), '..', 'mirror.git');
      if (!fs.existsSync(path.join(mirror, 'HEAD'))) return;
      const listed = await unkeyed('git', ['for-each-ref', '--format=%(refname)', 'refs/wheelhouse/'], { cwd: mirror });
      for (const name of listed.stdout.split('\n').map((l) => l.trim()).filter(Boolean)) {
        // A check's own ref is there only while its folder fetches the commit, outside this queue, and it removes it.
        if (name !== BASE_REF && !name.startsWith(CHECK_REFS)) await unkeyed('git', ['update-ref', '-d', name], { cwd: mirror });
      }
    } catch { /* tidying is best effort */ }
  }

  // git tidies the objects itself when enough have built up. It runs after the answer is
  // written, queued behind it on the same key, so the next request waits for it.
  function tidyAfterAnswer(project, ctx) {
    oneAtATime(`mirror:${project}`, async () => {
      try {
        if (await mirrorRefused(ctx, project)) return;
        const mirror = path.join(stateDir(project), '..', 'mirror.git');
        if (!fs.existsSync(path.join(mirror, 'HEAD'))) return;
        await unkeyed('git', ['-c', 'gc.autoDetach=false', 'gc', '--auto', '--quiet'], { cwd: mirror });
      } catch { /* tidying is best effort */ }
    }).catch(() => {});
  }

  // The newest Take over here this computer's director clicked in the last ten minutes: a signed `action` event naming
  // the computer that held the lock and the counter it held it at, as { holder, counter }, or null. The click stands for
  // the lock as the card showed it only: once the lock moves on, it takes nothing.
  function takeOverClick(project) {
    const enrolled = readEnrolled();
    const nowMs = now().getTime();
    const found = listEvents(stateDir(project), { report: () => {} }).filter((e) => {
      const age = nowMs - Date.parse(e.at);
      return e.kind === 'action' && e.data?.action === 'take-over' && e.computer === computerId() && e.sig?.computer === computerId()
        && verify(e, enrolled) && age <= CLICK_MS && age >= -60 * 1000;
    }).sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
    return found.length === 0 ? null : { holder: found[0].data.holder, counter: found[0].data.counter };
  }

  // Whether this computer's director clicked the card for pushing this branch in the last ten minutes: a signed
  // `action` event. It stands for this exact commit, and for any later one whose changes since the clicked commit
  // are decision records only (everything under docs/decisions/) that match none of the project's CI file patterns. A git failure
  // counts as no click.
  async function ciClick(project, branch, sha, { mirror, run: git, config } = {}) {
    const enrolled = readEnrolled();
    const nowMs = now().getTime();
    const clicked = listEvents(stateDir(project), { report: () => {} }).filter((e) => {
      const age = nowMs - Date.parse(e.at);
      return e.kind === 'action' && e.data?.action === 'ci-push' && e.data.branch === branch && typeof e.data.sha === 'string'
        && e.computer === computerId() && e.sig?.computer === computerId() && verify(e, enrolled)
        && age <= CLICK_MS && age >= -60 * 1000;
    }).map((e) => e.data.sha);
    if (clicked.includes(sha)) return true;
    if (git === undefined || mirror === undefined) return false;
    for (const from of new Set(clicked)) {
      if (!FULL_SHA.test(from)) continue;
      try {
        if ((await git('git', [...NO_HOOKS, 'merge-base', '--is-ancestor', from, sha], { cwd: mirror, input: '' })).code !== 0) continue;
        const listed = await git('git', [...NO_HOOKS, 'diff', '--name-only', '-z', '--no-renames', from, sha], { cwd: mirror, input: '' });
        if (listed.code !== 0) continue;
        const later = listed.stdout.split('\0').filter((p) => p !== '');
        if (later.every((p) => p.startsWith('docs/decisions/')) && !touchesCi(later, config)) return true;
      } catch { /* a git failure is no click */ }
    }
    return false;
  }

  // Whether a CI push gate-asks for this branch and commit waits for its click: one is on record and no
  // verified click of that branch and commit came after it. A click that has lapsed leaves nothing to click,
  // so the push that finds it lapsed asks again.
  function ciCardWaits(project, branch, sha) {
    const enrolled = readEnrolled();
    const all = listEvents(stateDir(project), { report: () => {} });
    const asks = all.filter((e) => e.kind === 'gate-asks' && e.data?.ask === 'ci-push' && e.data.branch === branch && e.data.sha === sha);
    if (asks.length === 0) return false;
    const last = Math.max(...asks.map((e) => Date.parse(e.at)));
    return !all.some((e) => e.kind === 'action' && e.data?.action === 'ci-push' && e.data.branch === branch && e.data.sha === sha
      && verify(e, enrolled) && Date.parse(e.at) > last);
  }

  // The as-is push (design section 4.1): git runs in the mirror with the director's own global and
  // system settings (credential helper, proxy, certificate, SSH keys) and the rest of the fence in force
  // (scripts/lib/safe-git.js, the push reaches). It runs `git push` and nothing else, and the mirror's
  // own settings are looked at before every call. Wheelhouse never sees the key.
  async function asIsPusher(project, ctx, mirror) {
    const url = String((await pushTargetOf(project, ctx)) ?? '').trim();
    const reach = pushReachFor(url);
    // A local path runs the other end's programs unfenced: a project's remote is never one.
    if (reach === 'push-local') refuse('the project\'s repository is a folder on this computer, which the director\'s own git settings are not used for');
    const git = safeGit({
      run, cwd: mirror, reach, env: GIT_BASE, timeoutMs: HOST_MS, caller: 'helper', what: "the project's mirror repository", pushTo: { remote: REMOTE, url }, trust: { file: path.join(wheelhouseHome(), 'host', 'git-settings.json') },
    });
    return (file, args, options = {}) => {
      if (file !== 'git' || subcommandOf(args) !== 'push') throw new Error('the director\'s own git settings are let in for a push and nothing else');
      const { cwd: _cwd, ...rest } = options;
      return git(args, rest);
    };
  }

  // Copies the branch in from `source`, checks it, and pushes it with the
  // connection's key. `source` is a folder the helper trusts: a code push's
  // folder (read for objects only), or one of the helper's own clones.
  // One at a time per project: the mirror and its incoming ref are shared.
  async function pushFrom(args, ctx) {
    const pushed = await oneAtATime(`mirror:${args.project}`, async () => {
      try {
        return await pushToHost(args, ctx);
      } finally {
        await dropRequestRefs(args.project, ctx);
        tidyAfterAnswer(args.project, ctx);
      }
    });
    if (pushed.code === SETTINGS_CHANGED) return withSettingsCard(args.project, pushed);
    return pushed.ok && readProject(args.project)?.host === 'local' ? afterHomePush(args, pushed, ctx) : pushed;
  }

  // --- the computer's git settings, confirmed again (safe-git.js, the record of the computer's settings) ---
  // A push is refused while the computer's settings differ from the ones confirmed for the project's mirror. The director confirms
  // the new ones by a click on a card in the chat that the helper composes from its own read of them, which shows the
  // names of settings and never a value. Nothing else records them: no route takes a confirmation.
  const settingsFile = () => path.join(wheelhouseHome(), 'host', 'git-settings.json');
  const mirrorOf = (project) => path.join(stateDir(project), '..', 'mirror.git');
  // The card for the settings as the project's mirror reads them now, with the fingerprint's hash it is for; null when they
  // can't be read or are the confirmed ones.
  async function settingsCardNow(project) {
    const found = await lookAtTrusted({ file: settingsFile(), run, cwd: mirrorOf(project) });
    if (found === null) return null;
    return found.same ? { same: true } : { hash: found.hash, card: settingsCard(found.hash, settingsChange(found)) };
  }

  // A refused push's answer with the card that confirms the settings raised, once, while none waits: the card's id, and `needs`
  // `card`, as an undo's answer says. The refusal stands without a card that could not be raised.
  async function withSettingsCard(project, pushed) {
    try {
      const made = await settingsCardNow(project);
      if (made === null || made.same === true) return pushed;
      const ours = () => listEvents(stateDir(project), { report: () => {} }).filter((e) => e.kind === 'card' && e.data?.line === made.card.line && sameCard(e.data, made.card));
      // Found or written under the state's queue, as the engine's writes are, so two refusals at once raise one card.
      let card = null;
      await oneAtATime(`state:${project}`, async () => {
        await ensureStateClone(project, engineCtx());
        const { waiting } = await writeViews(project, { now });
        card = ours().find((e) => (waiting ?? []).some((w) => w.id === e.id)) ?? null;
        if (card === null) {
          await writeEvent({ project, event: makeEvent({ kind: 'card', data: made.card, now }), now });
          await freshViews(() => writeViews(project, { now }));
          card = ours().at(-1) ?? null;
        }
      });
      return card ? { ...pushed, needs: 'card', card: card.id } : pushed;
    } catch {
      return pushed;
    }
  }

  // Whether `event` is a settings card for a project whose settings now read as the confirmed ones.
  async function settingsCardSettled(project, event) {
    const lines = typeof event.data?.question === 'string' ? event.data.question.split('\n').filter((l) => SETTINGS_LINE.test(l)) : [];
    if (lines.length !== 1 || readProject(project)?.connection?.mode !== 'as-is') return false;
    try {
      return (await settingsCardNow(project))?.same === true;
    } catch {
      return false;
    }
  }

  // The lock, kept or taken once the settings are confirmed: { held: true } or { held: false, why } (another computer holds it, or it
  // could not be pushed), so the First Mate can say so.
  async function keepLockAfterConfirm(project, ctx) {
    try {
      return await oneAtATime(`lock:${project}`, async () => {
        const push = pushFor(project, ctx);
        const args = { project, push, now, env: ctx.gitEnv };
        if ((await touchLock(args)).touched === true) return { held: true };
        const took = await takeLock(args);
        return took.taken === true ? { held: true } : { held: false, why: 'another computer holds the lock' };
      });
    } catch (error) {
      return { held: false, why: clean(error instanceof Error ? error.message : '', ctx?.secrets ?? []) || 'the lock could not be taken' };
    }
  }

  // What a click on Confirm on the settings card would record, or null: the card is the helper's own, word for word, composed
  // again from its own read of the settings now, so a card another hand wrote with the line, or one made for settings that have
  // since changed, is never signed. Undefined for a card that is not this one.
  async function settingsEarned(project, data) {
    const question = data?.question;
    const lines = typeof question === 'string' ? question.split('\n').filter((l) => SETTINGS_LINE.test(l)) : [];
    if (lines.length !== 1 || readProject(project)?.connection?.mode !== 'as-is') return undefined;
    try {
      const made = await settingsCardNow(project);
      if (made === null || made.same === true || !sameCard(data, made.card)) return null;
      return { made: { kind: 'action', data: { action: 'confirm-settings', hash: made.hash, question, label: 'Confirm' } }, step: ACTION_STEPS['confirm-settings'], lift: false };
    } catch {
      return null;
    }
  }

  // A branch has reached a project's home. Its open change's head moves with it, as nothing else moves one, and the engine's
  // mirror follows. The push stands either way: one that can't finish here is refused and sent again, which changes nothing
  // in the home and does this part over.
  async function afterHomePush({ project, branch }, pushed, ctx) {
    try {
      await (await ctx.adapter()).followBranch(branch);
    } catch (error) {
      return { ok: false, refused: error instanceof Error ? error.message : 'the change could not follow its branch' };
    }
    const fresh = await (refreshMirror ?? refreshFetchMirror)(project);
    return fresh?.ok === true ? pushed : { ok: false, refused: fresh?.refused ?? 'the engine\'s copy of the project couldn\'t be brought up to date' };
  }

  // Copies `branch` in from `source` into the mirror's INCOMING ref, as described in pushToHost.
  // The refusal, or null once it has arrived.
  async function copyIn(mirror, source, branch, ctx, { root, own = false }) {
    const checked = checkedGitDir(source, { root, own });
    if (checked.refused) return checked.refused;
    // The folder's own config can name a program for git to run (core.fsmonitor and the like), so
    // git is not run there until its settings have been looked at.
    try {
      await lookOnce(ctx, source, null, 'the folder being copied from', 'project');
    } catch (error) {
      return error instanceof Error ? error.message : 'the folder\'s git settings could not be read';
    }
    const hooked = await configSets(unkeyed, mirror, '^hook\\.');
    if (hooked !== 'none') return 'the mirror\'s git configuration names a hook, or could not be read, so nothing is copied into it';
    await unkeyed('git', ['update-ref', '-d', INCOMING], { cwd: mirror });
    const fetched = await gitIn({ GIT_NO_LAZY_FETCH: '1' }, FOLDER_MS, 'local')('git', [
      '-c', `core.hooksPath=${NO_FILE}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.file.allow=always',
      // From the git directory that was checked, read strictly: git takes that path as it is, and does
      // not go on to try <path>/.git, <path>.git and the like, as it otherwise would.
      'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--upload-pack=git upload-pack --strict', checked.gitdir, `+refs/heads/${branch}:${INCOMING}`,
    ], { cwd: mirror });
    if (fetched.timedOut) return 'reading the folder took too long';
    const arrived = await unkeyed('git', ['rev-parse', '--verify', '-q', INCOMING], { cwd: mirror });
    if (fetched.code !== 0 || arrived.code !== 0) return PUSH_REFUSALS.missing;
    // Whatever the folder did between the check and the fetch, what arrived is refused when its history
    // holds the root commit of one of Wheelhouse's own records.
    const held = await holdsOwnRoot(mirror);
    if (held !== null) {
      await unkeyed('git', ['update-ref', '-d', INCOMING], { cwd: mirror });
      return held;
    }
    return null;
  }

  // The root commits of Wheelhouse's own records (each project's record and old state clone, the
  // settings and the old profile clone), kept once read: a record's first commit never changes. Null
  // when one of them is there but its roots can't be read.
  const ownRoots = new Map();
  async function ownRootsNow() {
    const projects = path.join(wheelhouseHome(), 'projects');
    let names = [];
    try { names = fs.readdirSync(projects); } catch { /* no projects yet */ }
    const repos = [...names.flatMap((name) => [path.join(projects, name, 'record'), path.join(projects, name, 'state')]), profileDir(), oldProfileDir()];
    const roots = new Set();
    for (const repo of repos) {
      if (!ownRoots.has(repo) && fs.existsSync(path.join(repo, '.git'))) {
        const listed = await unkeyed('git', ['rev-list', '--max-parents=0', '--all'], { cwd: repo });
        const found = listed.code === 0 ? listed.stdout.split('\n').map((l) => l.trim()).filter((l) => FULL_SHA.test(l)) : [];
        // A record there whose roots can't be read: what arrives can't be checked against it.
        if (found.length === 0) return null;
        ownRoots.set(repo, found);
      }
      for (const sha of ownRoots.get(repo) ?? []) roots.add(sha);
    }
    return roots;
  }

  // Why the branch at INCOMING in `mirror` may not go on, or null: its history holds one of
  // ownRootsNow's root commits, or could not be read.
  async function holdsOwnRoot(mirror) {
    const roots = await ownRootsNow();
    if (roots === null) return PUSH_REFUSALS.unchecked;
    const listed = await unkeyed('git', ['rev-list', '--max-parents=0', INCOMING], { cwd: mirror });
    if (listed.code !== 0) return PUSH_REFUSALS.unchecked;
    return listed.stdout.split('\n').some((l) => roots.has(l.trim())) ? PUSH_REFUSALS.ownHistory : null;
  }

  async function pushToHost({ project, branch, keepAs = branch, source, root, own = false, refspec, defaultBranch, ciGuard = false, allowStop = false, asDirector: asOwn = false }, ctx) {
    return (async () => {
      const mirror = await mirrorFor(project, ctx);
      // Copy the branch's objects in from the folder, with no key, and nothing
      // from the folder's config, hooks or replace refs taking part. The
      // incoming ref is cleared first: git leaves it alone when it declines a
      // ref (for example one that would make the mirror shallow) yet exits 0.
      // git-upload-pack runs in the folder: GIT_NO_LAZY_FETCH stops a partial
      // clone there from fetching missing objects through its own remote.
      // core.hooksPath set to the null file stops the hooks folder; a hook
      // named in the mirror's configuration (hook.<name>.command) would not
      // be stopped by it, so a mirror whose configuration sets one is refused.
      const copied = await copyIn(mirror, source, branch, ctx, { root, own });
      if (copied !== null) return { ok: false, refused: copied };

      const keyed = keyedFor(ctx);
      const checked = await checkPush({ refspec, dir: mirror, defaultBranch, gitRun: keyed, sha: INCOMING });
      if (checked.refused === PUSH_REFUSALS.shallow) {
        // A shallow marker came in with the objects: start the mirror afresh next time.
        fs.rmSync(mirror, { recursive: true, force: true });
      }
      if (!checked.allowed) {
        const line = checked.away === true ? awayLine(recordOf(project)) : null;
        if (line !== null) awayLog.set(project, gitlabBaseOf(recordOf(project)));
        const untrusted = checked.untrusted === true ? certificateLine(recordOf(project)) : null;
        return { ok: false, refused: line ?? untrusted ?? checked.refused };
      }

      // A code push that changes a CI file goes only with the director's click
      // for this commit, and then with the director's own sign-in; where setup made the project with
      // the one-day setup token the director has no sign-in on this computer, so the click's push goes
      // with the project's own key, as step 7's did.
      // The director's own sign-in, with the company's certificate for this project's GitLab address.
      const tokenRoute = madeWithSetupToken(readProject(project));
      const directorGit = () => (tokenRoute ? keyed : gitIn(companyGit(directorSignIn(signInHost(project)), readProject(project)), HOST_MS, ctx.reach));
      let pusher = asOwn ? directorGit() : keyed;
      if (ciGuard) {
        let changes;
        try {
          changes = await branchChanges({ mirror, sha: checked.sha, defaultBranch, run: keyed });
        } catch {
          return { ok: false, refused: PUSH_REFUSALS.unchecked };
        }
        if (touchesCi(changes.paths, changes.config)) {
          if (!(await ciClick(project, branch, checked.sha, { mirror, run: keyed, config: changes.config }))) return { ok: false, refused: PUSH_REFUSALS.ciFile, ciPush: { branch, sha: checked.sha } };
          pusher = directorGit();
        }
      }
      // The as-is connection pushes with the director's own git settings, whichever route above chose
      // the sign-in: the gate's checks have all run by here, and are the same.
      if (ctx.mode === 'as-is') pusher = await asIsPusher(project, ctx, mirror);
      const asDirector = pusher !== keyed;

      if (stopped() && !allowStop) return STOP_REFUSAL;
      let pushed;
      try {
        pushed = await pusher('git', ['push', '--no-verify', '--porcelain', REMOTE, `${checked.sha}:refs/heads/${keepAs}`], { cwd: mirror });
      } catch (error) {
        if (error instanceof LookRefusal) return { ok: false, refused: error.message, ...(error.code ? { code: error.code } : {}) };
        throw error;
      }
      if (pushed.code === 0) {
        awayLog.clear(project);
        return { ok: true, sha: checked.sha };
      }
      if (pushed.timedOut) return { ok: false, refused: 'the host did not answer the push in time' };
      // A GitLab that cannot be reached is one line, and the push stays here to be sent later.
      const away = unreachableRefusal(recordOf(project), pushed.stderr);
      if (away !== null) {
        awayLog.set(project, gitlabBaseOf(recordOf(project)));
        return { ok: false, refused: away };
      }
      // A certificate this computer does not trust is the certificate card's line, not git's own text.
      const untrusted = certificateRefusal(recordOf(project), pushed.stderr);
      if (untrusted !== null) return { ok: false, refused: untrusted };
      const refused = pushed.stdout.split('\n').find((line) => line.startsWith('!') && line.includes(`refs/heads/${keepAs}`));
      // Another computer's push can land between ours: the host then declines to move the branch
      // ("failed to update ref", "incorrect old value provided"), which is the same as the branch having moved on.
      if (refused && /\((?:non-fast-forward|fetch first|failed to update ref|incorrect old value provided)\)/.test(refused)) return { ok: false, rejected: 'non-fast-forward' };
      if (asDirector && /authentication|could not read username|permission denied|\b40[13]\b/i.test(pushed.stderr)) {
        return { ok: false, refused: ctx.mode === 'as-is' ? PUSH_REFUSALS.asIsSignIn : PUSH_REFUSALS.ciSignIn };
      }
      const detail = clean(pushed.stderr, ctx.secrets);
      return { ok: false, refused: `git could not push the branch${detail ? `: ${detail}` : ''}` };
    })();
  }

  // The lock branch is a fixed name, never the host's default branch, so a push of it does not ask
  // the host which that is.
  const NOT_THE_DEFAULT = '(a branch that is not the default)';

  // Pushes the lock branch from the helper's own clone of it, the one branch of Wheelhouse's that is
  // pushed (design section 24.7, answer 2): the records never are. The objects are read from the
  // clone's resolved path.
  async function pushOwn(project, branch, ctx, { allowStop = false } = {}) {
    if (branch !== LOCK_BRANCH) return { ok: false, refused: PUSH_REFUSALS.plain };
    let source = null;
    try { source = fs.realpathSync.native(path.join(stateDir(project), '..', 'lock')); } catch { /* no clone */ }
    if (source === null) return { ok: false, refused: PUSH_REFUSALS.missing };
    const answer = await pushFrom({ project, branch, source, root: source, own: true, refspec: branch, defaultBranch: NOT_THE_DEFAULT, allowStop }, ctx);
    return answer.ok ? { ok: true } : answer;
  }

  async function doPush({ project, dir, refspec, byFolder = false }, ctx, own = null) {
    if (stopped()) return STOP_REFUSAL;
    if (movingHome(project)) return { ok: false, refused: MOVING_LINE };
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const spelled = checkRefspec(refspec, defaultBranch);
    if (!spelled.allowed) return { ok: false, refused: spelled.refused };
    const { branch } = spelled;
    if (branch === STATE_BRANCH || branch === LOCK_BRANCH) return { ok: false, refused: PUSH_REFUSALS.ownRequests };
    // Whatever the route, a by-hand branch is pushed only by addHandMade, which holds the module's own token.
    if (/^feature\/by-hand-/.test(branch) && own !== HAND_PUSH) return { ok: false, refused: HAND_BRANCH_REFUSAL };
    if (bypassActive({ now })) return { ok: false, refused: BYPASS_PUSH };
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) refuse('the folder to push from must be a full path');
    let isDir = false;
    try { isDir = fs.statSync(dir).isDirectory(); } catch { /* missing */ }
    if (!isDir) refuse('the folder to push from was not found');
    if (!isInsideFolder(recordOf(project).folder, dir)) return { ok: false, refused: PUSH_REFUSALS.outsideProject };
    const outside = checkedGitDir(dir, { root: recordOf(project).folder });
    if (outside.refused) return { ok: false, refused: outside.refused };
    // A feature session's push (placed by its folder, `byFolder`): the worktrees of one repository
    // share its branches, so the folder's own branch is the only one it sends, as /pull brings in
    // only that one. Like /pull's, this reads the folder's HEAD, which a session can rewrite, so it
    // keeps a session's commands to their own branch, but holds no hostile agent.
    if (byFolder && branchOf(dir) !== branch) return { ok: false, refused: PUSH_REFUSALS.notOwn };
    if (RELEASE_BRANCH.test(branch)) {
      let plan = null;
      try { plan = JSON.parse(fs.readFileSync(path.join(openJournal(project).folder, 'plan.json'), 'utf8'))?.plan ?? null; } catch { /* none */ }
      const why = await releasePushRefusal({ git: gitRoute({ run })(dir, { reach: 'local', what: 'the project\'s folder' }), branch, plan }).catch(() => RELEASE_PUSH_REFUSAL);
      if (why !== null) return { ok: false, refused: why };
    }
    try {
      if (isPartialClone(dir)) return { ok: false, refused: PUSH_REFUSALS.partialClone };
    } catch {
      return { ok: false, refused: PUSH_REFUSALS.unchecked };
    }
    if (!(await lockHeld(project, ctx))) return { ok: false, refused: LOCK_REASON };
    const answer = await pushFrom({ project, branch, source: dir, root: recordOf(project).folder, refspec, defaultBranch, ciGuard: true }, ctx);
    if (answer.rejected === 'non-fast-forward') return { ...answer, refused: RELEASE_BRANCH.test(branch) ? EXISTING_BRANCH_LINE : PUSH_REFUSALS.movedOn };
    // A feature branch the rules turned back for its CI file raises its own card, for the commit that was checked.
    const work = FEATURE_BRANCH.exec(branch)?.[1];
    if (!answer.ok && answer.refused === PUSH_REFUSALS.ciFile && answer.ciPush) {
      // `ciPush` tells the session a card went to the director, so it stays only when the card is on record.
      let carded = false;
      if (work !== undefined) {
        const { sha } = answer.ciPush;
        try {
          writePending(project, { branch, sha, at: now().toISOString() });
          if (!ciCardWaits(project, branch, sha)) await engineWrite(project, 'gate-asks', { work, ask: 'ci-push', sha, branch });
          carded = ciCardWaits(project, branch, sha);
        } catch { /* the refusal stands without its card */ }
      }
      if (!carded) return { ok: false, refused: answer.refused };
    }
    return answer.ok ? { ok: true } : answer;
  }

  // Keep a copy online (spec 8.2): a branch of the project's folder sent to `place` on the host, under the rules any push of a
  // code branch keeps: never the default branch, All stop, the lock, and a CI file only with the director's click.
  async function doKeepCopy({ project, branch, place }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    const defaultBranch = await defaultBranchOf(project, await ctx.adapter());
    const spelled = checkRefspec(place, defaultBranch);
    if (!spelled.allowed) return { ok: false, refused: spelled.refused };
    if (bypassActive({ now })) return { ok: false, refused: BYPASS_PUSH };
    if (!(await lockHeld(project, ctx))) return { ok: false, refused: LOCK_REASON };
    const { folder } = recordOf(project);
    const outside = checkedGitDir(folder, { root: folder });
    if (outside.refused) return { ok: false, refused: outside.refused };
    try {
      if (isPartialClone(folder)) return { ok: false, refused: PUSH_REFUSALS.partialClone };
    } catch {
      return { ok: false, refused: PUSH_REFUSALS.unchecked };
    }
    const answer = await pushFrom({ project, branch, keepAs: place, source: folder, root: folder, refspec: place, defaultBranch, ciGuard: true }, ctx);
    return answer.ok ? { ok: true } : { ...answer, ...(answer.rejected === 'non-fast-forward' ? { refused: PUSH_REFUSALS.movedOn } : {}) };
  }

  // A feature session's pull (`cli.js pull`, final review I1): the host's copy of the worktree's own
  // branch, brought together with the worktree's branch in the project's mirror, and handed back as
  // a git bundle. The rules /push keeps hold: the folder places the project and must be inside it;
  // the branch is plain, never the default; and it must be the folder's own feature branch. The
  // helper runs no git in the worktree: it reads the branch's objects from it, as a push does, with
  // no key; then fetches the host's copy with the key, in the mirror, which no session can reach.
  // It brings the two together there: nothing to do when the worktree's has everything the
  // host's has; a fast-forward when the host's is ahead; otherwise a plain merge, made here, the
  // worktree's commit first. On a conflict no merge is made here: the host's own tip is handed
  // back with `conflict: true` and the files that clash, and the session makes the merge in its
  // worktree and resolves it there. The answer carries only the commits the worktree lacks (the
  // bundle, base64), never a key or the mirror's settings; the session's own git brings them in,
  // inside the sandbox. The host is only read. Refused under STOP.
  //
  // With `from: 'default'` the host's default branch is what is brought in, in place of the branch's own host copy: a session
  // whose pull request has fallen behind it or clashes with it can fetch nothing itself, and the rest is the same.
  async function doPull({ project, dir, branch, from }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    if (from !== undefined && from !== 'default') return { ok: false, refused: PULL_REFUSALS.from };
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) refuse('the folder to bring the branch into must be a full path');
    let isDir = false;
    try { isDir = fs.statSync(dir).isDirectory(); } catch { /* missing */ }
    if (!isDir) refuse('the folder to bring the branch into was not found');
    if (!isInsideFolder(recordOf(project).folder, dir)) return { ok: false, refused: PULL_REFUSALS.outsideProject };
    const outside = checkedGitDir(dir, { root: recordOf(project).folder });
    if (outside.refused) return { ok: false, refused: outside.refused };
    if (!plainBranch(branch)) return { ok: false, refused: PULL_REFUSALS.plain };
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    if (typeof defaultBranch !== 'string' || defaultBranch === '' || branch === defaultBranch) return { ok: false, refused: PUSH_REFUSALS.defaultBranch };
    if (from === 'default' && !plainBranch(defaultBranch)) return { ok: false, refused: PUSH_REFUSALS.unknownDefault };
    if (!FEATURE_BRANCH.test(branch)) return { ok: false, refused: PULL_REFUSALS.feature };
    if (branchOf(dir) !== branch) return { ok: false, refused: PULL_REFUSALS.notOwn };
    try {
      if (isPartialClone(dir)) return { ok: false, refused: PUSH_REFUSALS.partialClone };
    } catch {
      return { ok: false, refused: PUSH_REFUSALS.unchecked };
    }
    try {
      return await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, ({ mirror, keyed }) => pullIn({ project, mirror, keyed, dir, branch, ctx, defaultBranch, fromDefault: from === 'default' })));
    } finally {
      await oneAtATime(`mirror:${project}`, () => dropRequestRefs(project, ctx));
      tidyAfterAnswer(project, ctx);
    }
  }

  // The foreman's start (scripts/foreman/act.js, fetchBase): the host's default branch fetched into
  // the project's mirror's BASE_REF with the connection's key, in the mirror, which no session can
  // reach. The foreman's child then copies it into the main checkout from the mirror with no key,
  // so no key or sign-in is used in a repository an agent can write. The host is only read.
  async function doFetchBase({ project }, ctx) {
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    if (!plainBranch(defaultBranch)) return { ok: false, refused: PUSH_REFUSALS.unknownDefault };
    try {
      return await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, keyed }) => {
        const refusal = await mirrorRefusal(mirror, keyed);
        if (refusal) return { ok: false, refused: refusal };
        const fetched = await keyed('git', [
          ...NO_HOOKS, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', REMOTE, `+refs/heads/${defaultBranch}:${BASE_REF}`,
        ], { cwd: mirror, input: '' });
        if (fetched.code !== 0) return { ok: false, refused: 'the host\'s default branch could not be fetched' };
        const read = await local(mirror)([...NO_HOOKS, 'rev-parse', '--verify', '-q', `${BASE_REF}^{commit}`]);
        const sha = read.stdout.trim();
        if (read.code !== 0 || !FULL_SHA.test(sha)) return { ok: false, refused: 'the host\'s default branch could not be read' };
        return { ok: true, branch: defaultBranch, sha };
      }));
    } finally {
      tidyAfterAnswer(project, ctx);
    }
  }

  // The body of a pull, in the project's mirror queue.
  async function pullIn({ project, mirror, keyed, dir, branch, ctx, defaultBranch, fromDefault }) {
    const git = local(mirror);
    const refusal = await mirrorRefusal(mirror, keyed);
    if (refusal) return { ok: false, refused: refusal };
    const copied = await copyIn(mirror, dir, branch, ctx, { root: recordOf(project).folder });
    if (copied !== null) return { ok: false, refused: copied };
    const shallow = await git([...NO_HOOKS, 'rev-parse', '--is-shallow-repository']);
    if (shallow.code !== 0) return { ok: false, refused: PUSH_REFUSALS.unchecked };
    if (shallow.stdout.trim() === 'true') {
      // A shallow marker came in with the objects: start the mirror afresh next time.
      fs.rmSync(mirror, { recursive: true, force: true });
      return { ok: false, refused: PULL_REFUSALS.shallow };
    }
    const source = fromDefault ? defaultBranch : branch;
    const listed = await keyed('git', [...NO_HOOKS, 'ls-remote', '--heads', REMOTE, `refs/heads/${source}`], { cwd: mirror, input: '' });
    if (listed.code !== 0) return { ok: false, refused: PULL_REFUSALS.unread };
    if (listed.stdout.trim() === '') return { ok: false, refused: `the host has no branch ${source} yet: push it first` };
    const fetched = await keyed('git', [
      ...NO_HOOKS, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', REMOTE, `+refs/heads/${source}:${PULL_HOST}`,
    ], { cwd: mirror, input: '' });
    if (fetched.code !== 0) return { ok: false, refused: PULL_REFUSALS.unread };
    const shaOf = async (ref) => {
      const read = await git([...NO_HOOKS, 'rev-parse', '--verify', '-q', `${ref}^{commit}`]);
      return read.code === 0 && FULL_SHA.test(read.stdout.trim()) ? read.stdout.trim() : null;
    };
    const ours = await shaOf(INCOMING);
    const theirs = await shaOf(PULL_HOST);
    if (ours === null || theirs === null) return { ok: false, refused: PULL_REFUSALS.unread };
    const within = async (a, b) => {
      const said = await git([...NO_HOOKS, 'merge-base', '--is-ancestor', a, b]);
      if (said.code > 1) throw new Error('comparing the two branches failed');
      return said.code === 0;
    };
    if (await within(theirs, ours)) return { ok: true, already: true };
    let sha = theirs;
    let conflicts = null;
    const merged = !(await within(ours, theirs));
    if (merged) {
      const made = await git([...MERGE_ONLY, 'merge-tree', '--write-tree', '--name-only', '-z', '--no-messages', ours, theirs]);
      if (made.code === 1) conflicts = made.stdout.split('\0').slice(1).filter((name) => name !== '');
      else if (made.code !== 0) throw new Error('git could not merge the host\'s branch in');
      else sha = await mergeCommit(git, made.stdout.split('\0')[0].trim(), ours, theirs, fromDefault ? `Merge ${defaultBranch} into ${branch}` : `Merge the host's ${branch} into this worktree's`);
    }
    if ((await git([...NO_HOOKS, 'update-ref', PULLED, sha])).code !== 0) throw new Error('keeping what is handed back failed');
    const file = path.join(stateDir(project), '..', `pull-${crypto.randomUUID()}.bundle`);
    try {
      const bundled = await git([...NO_HOOKS, 'bundle', 'create', '-q', file, PULLED, `^${ours}`]);
      if (bundled.code !== 0) throw new Error('making the bundle failed');
      if (fs.statSync(file).size > PULL_BUNDLE_BYTES) return { ok: false, refused: PULL_REFUSALS.tooLarge };
      if (conflicts !== null) return { ok: true, already: false, conflict: true, conflicts, from: ours, sha, bundle: fs.readFileSync(file).toString('base64') };
      return { ok: true, already: false, merged, from: ours, sha, bundle: fs.readFileSync(file).toString('base64') };
    } finally {
      fs.rmSync(file, { force: true });
    }
  }

  // --- state and the lock ---

  function recordOf(project) {
    const record = readProject(project);
    if (!record) refuse('the project has not been set up on this computer');
    return record;
  }

  // The transport the clones' git may use: a local path only where the recorded remote is one (a
  // stand-in host), https otherwise. The fence in state/git.js reads it from GIT_ALLOW_PROTOCOL.
  const LOCAL_PATHS = { GIT_ALLOW_PROTOCOL: 'https:file' };
  const LOOPBACK_HTTP = { GIT_ALLOW_PROTOCOL: 'https:http' };
  // Always an explicit value, laid last, so a GIT_ALLOW_PROTOCOL in a connection's env never widens an https remote.
  const reachEnv = (remoteUrl) => ({ local: LOCAL_PATHS, loopback: LOOPBACK_HTTP })[reachFor(remoteUrl)] ?? { GIT_ALLOW_PROTOCOL: 'https' };
  // Where a project's git reaches: its recorded remote, or for a project in git alone its home.
  const remoteOf = (project) => {
    const record = readProject(project);
    return record?.host === 'local' ? homeDir(project) : record?.remoteUrl;
  };
  // The git environment of a connection: the key's own pairs (narrow), or the director's sign-in
  // through the host tool (quick), with the transport the recorded remote needs laid last.
  const signInHost = (project) => hostOf(readProject(project)?.host);
  // An unknown host maps to null: quick then has no credential helper at all and fails closed.
  const hostOf = (host) => (host === 'github' || host === 'gitlab' ? host : null);
  const gitEnvOf = (mode, env, host, remoteUrl) => ({ ...(host === 'local' ? {} : mode === 'narrow' || (mode === 'as-is' && env?.GIT_CONFIG_COUNT !== undefined) ? env : directorSignIn(hostOf(host))), ...reachEnv(remoteUrl) });

  // The project's private record (design section 24.1), opened, never cloned: its events are
  // committed and never pushed, for every project.
  async function ensureStateClone(project, ctx) {
    recordOf(project); // a project not set up here gets no record made for it
    await lookAtState(ctx, project);
    await openProjectRecord(project, { run });
    // v0.1.x's records come in before anything reads this one (design section 24.5 step 2).
    await stateImport(project, ctx);
    return stateDir(project);
  }

  // The lock's push: the one branch of Wheelhouse's that goes to the host.
  const pushFor = (project, ctx) => (_dir, branch) => pushOwn(project, branch, ctx);

  const stateRoute = (fn, { clone = true, write = false } = {}) => (body, ctx) => oneAtATime(`state:${body.project}`, async () => {
    if (write && stopped()) return STOP_REFUSAL;
    if (clone) await ensureStateClone(body.project, ctx);
    if (write && stopped()) return STOP_REFUSAL;
    return fn(body, ctx);
  });
  // The lock clone is shared with the merge gate's lock check: the same queue.
  // A project in git alone has no lock branch (spec 7.3): its routes answer plainly with `local`, never reaching for a lock repository.
  const lockRoute = (fn, { write = false, local } = {}) => (body, ctx) => oneAtATime(`lock:${body.project}`, async () => {
    if (readProject(body.project)?.host === 'local') return { ok: true, result: local };
    if (write && stopped()) return STOP_REFUSAL;
    await lookAtLock(ctx, body.project);
    if (write && stopped()) return STOP_REFUSAL;
    return fn(body, ctx);
  });

  const written = (made) => ({
    ok: true, id: made.event.id, pushed: made.result.pushed, ...(made.result.refused ? { refused: made.result.refused } : {}),
  });

  // After each event taken the views are written again, so the board and the briefing never
  // read views older than the last write. A failure here leaves the write as it was; the
  // next write, or /state/views, writes them.
  async function freshViews(write) {
    try { await write(); } catch { /* the views stay as they were */ }
  }

  // A plain event, made here: its time and computer are the helper's. Its id is
  // made here too, unless the caller made it (the foreman's act command does,
  // to record the id as handled before the event exists, ruling R86): then it
  // must be shaped as a random UUID and not one the state holds already.
  // The passes of the foreman commands running now (/foreman/run), each held for that one run and that one project.
  const foremanRuns = new Map();
  // A card-answer naming a proof, a commit or a card's hash is a click record only the helper's own routes make
  // (/cards/chat-click): `own` is theirs. From /state/write, which anyone who reaches the helper may call, it is
  // refused, so no caller can name a proof the gate would read.
  async function doWrite({ project, kind, data, id, foreman }, ctx, { own = false } = {}) {
    if (PROTECTED_KINDS.includes(kind)) refuse('a signed kind is recorded through /state/record, never written here');
    if (HELPER_ONLY_KINDS.includes(kind)) refuse('only the helper itself records that kind');
    if (kind === 'incident' && data && typeof data === 'object' && RED_MAIN_FIELDS.some((k) => Object.hasOwn(data, k))) refuse(RED_MAIN_OWN);
    if (!own && kind === 'card-answer' && data && typeof data === 'object' && CLICK_FIELDS.some((k) => Object.hasOwn(data, k))) refuse('a click\'s proof, commit, hash and words are recorded only by the helper\'s own routes');
    if (!PLAIN_KINDS.includes(kind)) refuse('that kind of event is not known');
    if (!data || typeof data !== 'object' || Array.isArray(data)) refuse('the event\'s data must be an object');
    // The list of cards held back passes them over for a wake, so only the router writes it.
    if (kind === 'note' && data.about === 'cards-waiting') refuse('only the card router lists the cards held back');
    // The top card passes the budget and Away, so only the dispatcher names it.
    if (kind === 'note' && data.about === 'top-card') refuse('only the dispatcher names the top card');
    if (id !== undefined && (typeof id !== 'string' || !RANDOM_UUID.test(id))) refuse('an id given with a record must be a random UUID in lower case');
    if (id !== undefined && listEvents(stateDir(project), { report: () => {} }).some((e) => e.id === id)) refuse('the state already holds an event with that id');
    // A signed click a hook kept to send later must never find its id taken; the kept write itself,
    // sent, is taken under its id.
    if (id !== undefined) {
      const kept = pendingRecords(project);
      if (idsOf(kept).has(id) && !keptWrite(kept, { kind, data, id })) refuse('a record waiting to be sent from this computer has that id');
    }
    // A question's id is the card's: one written again under the same id would change a live card's words or options under
    // the director's eyes. The helper's own writes (the engine's cards) don't come this way, and neither may a caller name
    // the fields that say where an answer goes.
    if (kind === 'question') {
      // The foreman's own questions (ids from one million up) and a question that replaces another are written by the
      // foreman's command alone, which the helper runs and hands a pass for that run: no other caller holds one.
      if ((questionIdOf(data.id)?.foreman === true || Object.hasOwn(data, 'replaces')) && !(typeof foreman === 'string' && foremanRuns.get(foreman) === project)) {
        refuse('only the Bosun\'s own command writes its questions, or a question that replaces another');
      }
      for (const field of ['engine', 'key', 'head']) if (Object.hasOwn(data, field)) refuse(`a question written here can't carry ${field}: only the helper's own cards do`);
      // Questions the state holds, and writes a hook kept to send later, both count as holding the id.
      const held = [
        ...listEvents(stateDir(project), { report: () => {} }).filter((e) => e.kind === 'question' && e.data?.id === data.id).map((e) => e.data),
        ...pendingRecords(project).filter(({ route, body }) => route === 'write' && body?.kind === 'question' && body.data?.id === data.id).map(({ body }) => body.data),
      ];
      if (held.length > 0 && !held.some((d) => dataHash(d) === dataHash(data))) refuse('the state already holds a question with that id: ask a new one under a new id');
    }
    if (kind === 'setting') {
      try { checkSetting(data.key, data.value, data.until); } catch (error) { refuse(error.message); }
      if (BUILDER_LAUNCH_KEY.test(data.key)) refuse(LAUNCH_OWN_CLICK);
      // The premium model is allowed only by a click on its own card (design section 14.6), whose setting comes with
      // its confirmation through /state/record; here it can only be set back to off.
      if (data.key === 'premium' && data.value !== 'off') refuse(PREMIUM_OWN_CARD);
      if (Object.hasOwn(data, 'premiumCard')) refuse(PREMIUM_OWN_CARD);
    }
    const made = makeEvent({ kind, data, now });
    const event = id === undefined ? made : { ...made, id };
    const result = await writeEvent({ project, event, now });
    await freshViews(() => writeViews(project, { now }));
    if (kind === 'card-answer') signInAnswered(data).catch(() => {});
    return written({ event, result });
  }

  // The sign-in card's "I've signed in; check again" (builders design, section 10.2): the answer is recorded as any other, and
  // then the check runs once, as builders start on this computer, taking the fact away only when it passes. Not under STOP, and
  // only while a fact stands; a check already running (the hourly look's, or setup's) is joined, never doubled. A launch command
  // that can't be read runs nothing and keeps the fact. Nothing waits on it: the waker sends the held wakes once the fact clears.
  async function signInAnswered(data) {
    const { SIGN_IN_OPTIONS } = await import('../lib/sign-in-gate.js');
    if (data?.label !== SIGN_IN_OPTIONS.again || stopped()) return { ran: false };
    const { readSignIn } = await import('../lib/sign-in-line.js');
    const read = readSignIn(wheelhouseHome());
    if (!read.ok || !Object.hasOwn(read.facts, 'claude-code:background')) return { ran: false };
    const { recheckRoute } = await import('../setup/builder-sign-in.js');
    const { storedLaunch } = await import('../lib/launch-stored.js');
    let launch;
    try {
      launch = storedLaunch();
    } catch {
      return { ran: false };
    }
    return recheckRoute({ home: wheelhouseHome(), agent: 'claude-code', route: 'background', launch, ...(signInCheck ? { check: signInCheck } : {}) });
  }

  // The survey taken again (design section 15, ruling A1; plan ruling P3): only when the latest
  // survey in the state missed the host and was not itself taken again, so it is taken again once.
  // It reads the project's folder and asks the host for its open requests, through this project's
  // adapter, within the survey's own time limit, and never throws (scripts/survey/take.js); the
  // rules found at setup are carried over. The project's state is held only to read the latest
  // survey and then to write, never while the survey looks, so a slow host holds nothing up. What
  // it records is a state write like any other, so it is refused under STOP, read again just
  // before the write, and secret-scanned as every event is: the survey leaves out what looks like
  // a secret first, and one the state still refuses is recorded as a survey that missed the host.
  // A survey taken meanwhile by another request is left as it is.
  async function doSurveyAgain({ project }, ctx) {
    const byOrder = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const latestSurvey = () => listEvents(stateDir(project), { report: () => {} })
      .filter((e) => e.kind === 'survey' && e.data !== null && typeof e.data === 'object').sort(byOrder).at(-1);
    if (stopped()) return STOP_REFUSAL;
    const latest = await oneAtATime(`state:${project}`, async () => {
      await ensureStateClone(project, ctx);
      return latestSurvey();
    });
    if (!latest || latest.data.hostReached !== false || latest.data.again === true) return { ok: true, taken: false };
    const taken = await takeSurvey({ project, run, adapter: () => ctx.adapter(), rules: shapedSurvey({ rules: latest.data.rules }).rules });
    return oneAtATime(`state:${project}`, async () => {
      if (stopped()) return STOP_REFUSAL;
      if (latestSurvey()?.id !== latest.id) return { ok: true, taken: false };
      let survey = null;
      const got = await recordSurvey({
        write: async (data) => {
          if (stopped()) return STOP_REFUSAL;
          const answer = await writeSurvey(project, data, ctx);
          if (answer.ok) survey = data;
          return answer;
        },
        take: async () => taken,
        again: true,
      });
      if (!got.ok) return got;
      return { ok: true, taken: true, id: got.id, hostReached: survey.hostReached, pushed: got.pushed };
    });
  }

  // The helper's own writer of a survey, the one kind no caller writes (HELPER_ONLY_KINDS): made
  // and written here, and the views written again. A refusal (the state's secret scan, say) is an
  // answer, never a throw. Called in the state's queue, with that route's `ctx`.
  async function writeSurvey(project, data, ctx) {
    try {
      const event = makeEvent({ kind: 'survey', data, now });
      const result = await writeEvent({ project, event, now });
      await freshViews(() => writeViews(project, { now }));
      return written({ event, result });
    } catch (error) {
      return { ok: false, refused: error instanceof Error ? error.message : 'the survey could not be recorded' };
    }
  }
  // A Thoroughness level ready (design section 14.6, "Where ready lives"): the helper's own writer of a column-ready
  // record, a kind no caller writes (HELPER_ONLY_KINDS). It takes no one's word: the level must be Lean or Lightest, the
  // pins the ones the configuration in the project's main folder holds now, and the records named must each be a
  // trial an evaluation run saved under this computer's evaluations folder, which the helper reads and checks itself
  // (scripts/routing/column-ready.js): one counted run, all of one commit of the plugin, with the bar's every scenario's
  // three passing `with` trials at that level on those pins, each record's text the one its run saved and naming no
  // premium model, and no trial of the bar failed on that commit. The record names that commit. Anything short is
  // refused, saying which scenario and trial, and nothing is written. Called in the state's queue.
  // The limit of this check: the records aren't signed. The hash a run record keeps of each trial file catches a trial
  // file changed on its own, not one changed together with its run record, since both sit in the same folder,
  // ~/.wheelhouse-evals. That folder is outside every agent's working folder, and the sandbox lets a command write only
  // inside the project and the paths its settings allow, none of which is that folder (the Write and Edit tools aren't
  // the sandbox's: outside the project they ask). But the repository's sandbox settings don't name the folder in their
  // denyWrite (scripts/protection/settings.js), and a process running as the director outside the sandbox could
  // rewrite both files.
  // The premium model's pass is recorded the same way, on the configuration's two pins and the premium pin the state
  // holds for the director's Yes (the helper's own check), with the premium model in use on Thorough's column.
  async function doColumnReady({ project, column, pins, records }, ctx) {
    if (column === PREMIUM_LEVEL) return premiumReady({ project, pins, records }, ctx);
    if (!READY_LEVELS.includes(column)) refuse('only Lean, Lightest or the premium model is recorded ready this way');
    const record = recordOf(project);
    let config;
    try {
      config = readConfig(fs.readFileSync(path.join(record.folder, ...CONFIG_FILE.split('/')), 'utf8'));
    } catch {
      refuse('the project\'s configuration can\'t be read, so its pins aren\'t known');
    }
    const held = config?.tiers?.pins;
    if (!samePins(pins, held) || Object.keys(pins).length !== 2) refuse('those pins are not the most capable and mid-sized models the project\'s configuration holds now');
    if (!Array.isArray(records) || records.length === 0) refuse('the evaluation\'s records are not named');
    // The premium model a level's trials must never name: the pin the state holds for the director's Yes, else any the
    // configuration names.
    const premium = premiumPinOf(viewsNow(project).premium) ?? (typeof held.premium === 'string' ? held.premium : null);
    const found = readiness({ evals: evalsFolder, level: column, pins, premium, given: records });
    if (!found.ok) refuse(`the evaluation's records don't show the bar passed: ${found.gaps.join('; ')}`);
    const event = makeEvent({ kind: 'column-ready', data: { column, pins: { mostCapable: pins.mostCapable, midSized: pins.midSized }, records: found.records, commit: found.commit }, now });
    const result = await writeEvent({ project, event, now });
    await freshViews(() => writeViews(project, { now }));
    return written({ event, result });
  }

  // --- The premium model's opt-in (design section 14.6, "The premium model") ---

  // The project's views built from its private record now.
  const viewsNow = (project) => buildViews(listEvents(stateDir(project), { report: () => {} }), readEnrolled(), { now });
  // The level in force in `views`, as the waker reads it.
  const levelIn = (views) => levelOf(effectiveSettings({ project: views?.settings ?? {}, now }));

  // The premium model's card, when the front desk asks for it (the director asked, or pressed Change… on its row): at
  // Thorough only, never on an account the helper's check found without the model (until setup runs again), and never
  // once it is allowed with paid credits. The card is composed here and its offer recorded signed by this computer, so
  // the prompt record counts a click only on this very card; the front desk is handed the card to ask, as it is.
  // Called in the state's queue, refused under STOP.
  async function doPremiumCard({ project }, ctx) {
    const views = viewsNow(project);
    const why = premiumRefusal({ level: levelIn(views), view: views.premium });
    if (why !== null) return { ok: true, offered: false, why };
    const at = now().toISOString();
    const from = offeredFrom(views.premium);
    const { question } = composeCard(premiumInput({ from, at }));
    const event = makeEvent({ kind: 'premium-card', data: { at, from, hash: cardHash(question) }, now });
    const result = await writeEvent({ project, event, now });
    await freshViews(() => writeViews(project, { now }));
    return { ...written({ event, result }), offered: true, line: `${PREMIUM_ASK}${JSON.stringify(question)}.${PREMIUM_DO}` };
  }

  // The model a stand-in alias call names, or null when it names none that could be passed to Claude Code.
  const aliasOf = async (ask) => {
    try {
      const model = await ask();
      return isModelName(model) ? model : null;
    } catch {
      return null;
    }
  };

  // The helper's own check that the account has the premium model, after the director's Yes (design section 14.6,
  // "Offered only where the account has it"): only for a Yes in force with no check made for it, and only where the
  // one-reply run can't bill credits the director hasn't allowed (checkRefusal). It asks Claude Code what its premium
  // alias and its most capable alias stand for, outside the state's queue since that takes a while, and compares the
  // two, never a pin in the project's configuration, which an agent could edit. Where either names nothing (Claude Code
  // signed out, say), nothing is recorded and the Yes stands, to be checked again. Otherwise it records what it found as
  // the Yes's premium-check, signed here, which no caller can write: the model it found is the premium pin, and the
  // premium alias naming the most capable model means the account doesn't have it. Refused under STOP.
  async function doPremiumCheck({ project }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    const before = await oneAtATime(`state:${project}`, async () => {
      await ensureStateClone(project, ctx);
      return viewsNow(project).premium;
    });
    const why = checkRefusal(before);
    if (why !== null) return { ok: true, checked: false, why };
    const named = await aliasOf(premiumAlias);
    const top = named === null ? null : await aliasOf(mostCapableAlias);
    if (named === null || top === null) return { ok: true, checked: false, why: 'Claude Code couldn\'t say which models your account has just now, so try again in a while' };
    return oneAtATime(`state:${project}`, async () => {
      if (stopped()) return STOP_REFUSAL;
      await ensureStateClone(project, ctx);
      const view = viewsNow(project).premium;
      if (view?.setting !== before.setting || checkRefusal(view) !== null) return { ok: true, checked: false, why: 'the premium setting changed meanwhile, so nothing was recorded' };
      const found = foundPremium(named, top);
      const event = makeEvent({ kind: 'premium-check', data: { setting: view.setting, model: named, found }, now });
      const result = await writeEvent({ project, event, now });
      await freshViews(() => writeViews(project, { now }));
      return { ...written({ event, result }), checked: true, found, model: found ? named : null };
    });
  }

  // The premium model's pass (doColumnReady): only for the premium pin the helper's own check found for the Yes in
  // force, beside the configuration's two pins now, on the evaluation's records, read and checked here.
  async function premiumReady({ project, pins, records }, ctx) {
    let config;
    try {
      config = readConfig(fs.readFileSync(path.join(recordOf(project).folder, ...CONFIG_FILE.split('/')), 'utf8'));
    } catch {
      refuse('the project\'s configuration can\'t be read, so its pins aren\'t known');
    }
    const view = viewsNow(project).premium;
    const pin = premiumPinOf(view);
    if (pin === null) refuse('the premium model has no pin: it is allowed and checked only through its own card');
    if (view.failed !== null && view.failed !== undefined) refuse('the premium model\'s evaluation failed under this Yes, so it stays off until the director allows it again');
    const held = { mostCapable: config?.tiers?.pins?.mostCapable, midSized: config?.tiers?.pins?.midSized, premium: pin };
    if (!samePins(pins, held, PREMIUM_LEVEL) || Object.keys(pins).length !== 3) refuse('those pins are not the configuration\'s two and the premium pin the state holds now');
    if (!Array.isArray(records) || records.length === 0) refuse('the evaluation\'s records are not named');
    const found = readiness({ evals: evalsFolder, level: PREMIUM_LEVEL, pins: held, given: records, yes: view.setting });
    if (!found.ok) refuse(`the evaluation's records don't show the bar passed: ${found.gaps.join('; ')}`);
    const event = makeEvent({ kind: 'column-ready', data: { column: PREMIUM_LEVEL, pins: held, records: found.records, commit: found.commit }, now });
    const result = await writeEvent({ project, event, now });
    await freshViews(() => writeViews(project, { now }));
    return written({ event, result });
  }

  // The premium model's evaluation failed (design section 14.6, "What the Yes starts"): the helper reads the
  // evaluation's records itself, those of runs made under the Yes in force on the premium pin the state holds for it,
  // and records a premium-failed record, signed here, only when the newest commit's run has a handled failure
  // whose own record says so. It brings the director one card, the premium model then stays off under this Yes, and no
  // more of its evaluation runs. Once per Yes. Called in the state's queue, refused under STOP.
  async function doPremiumFailed({ project }, ctx) {
    const view = viewsNow(project).premium;
    const pin = premiumPinOf(view);
    if (pin === null) return { ok: true, recorded: false, why: 'the premium model has no pin, so it has no evaluation to fail' };
    if (view.failed !== null && view.failed !== undefined) return { ok: true, recorded: false, why: 'its failure under this Yes is recorded already' };
    // Only this Yes's runs, on its premium pin, whatever the other two classes ran on.
    const failed = barFailures({ evals: evalsFolder, pins: { premium: pin }, yes: view.setting });
    if (failed.length === 0) return { ok: true, recorded: false, why: 'no trial of its evaluation failed' };
    const event = makeEvent({ kind: 'premium-failed', data: { setting: view.setting, model: pin, failed }, now });
    const result = await writeEvent({ project, event, now });
    await freshViews(() => writeViews(project, { now }));
    return { ...written({ event, result }), recorded: true, failed };
  }

  // What the evaluation's premium run may run on (design section 14.6, "Two Yeses"): the premium setting in force and
  // the premium pin the helper's check found for it. The run itself refuses anything but a Yes with paid credits, since
  // Wheelhouse can't tell beforehand whether a run within the plan would be paid from them.
  // With the Yes in force (`yes`, its premium setting's id), which the run names in its record, and the configuration's
  // two pins now, which the run must run on.
  async function doPremiumState({ project }) {
    const view = viewsNow(project).premium;
    let pins = null;
    try {
      const config = readConfig(fs.readFileSync(path.join(recordOf(project).folder, ...CONFIG_FILE.split('/')), 'utf8'));
      pins = { mostCapable: config?.tiers?.pins?.mostCapable ?? null, midSized: config?.tiers?.pins?.midSized ?? null };
    } catch { /* no pins to run on */ }
    return {
      ok: true, value: typeof view?.value === 'string' ? view.value : 'off', pin: premiumPinOf(view), failed: view?.failed !== null && view?.failed !== undefined,
      yes: typeof view?.setting === 'string' ? view.setting : null, pins,
    };
  }

  // finishSetup's writer: the project's own context, in the state's queue, refused under STOP.
  async function writeSetupSurvey(project, data) {
    try {
      const ctx = await contextFor(checkProject(project));
      return await stateRoute((body, c) => writeSurvey(project, data, c), { write: true })({ project }, ctx);
    } catch (error) {
      return { ok: false, refused: error instanceof Error ? error.message : 'the survey could not be recorded' };
    }
  }

  // --- Ready-made changes (scripts/survey/ready.js; design section 15, A2 and A4; plan rulings P4, P5, P13) ---
  // Carrying a request on, archiving another agent setup's instructions, and putting them back each
  // make one change ready in the project's folder, at refs/wheelhouse/from/<work>, and write its
  // ready record, out of every agent's reach, once the ref is in place; the front desk then records
  // the work through the intake, and the foreman starts it only from a change this record names.
  // They write nothing else: no other ref, no index, no working copy, nothing in the state, and they
  // push nothing. git runs in the folder as step 7's does, with the director's own sign-in, and
  // fetches only from the project's recorded address (with the project's own key where setup made the
  // project with the one-day setup token, as step 7's git does then). One at a time per project; refused under STOP,
  // read again once the state is in hand. The answer says the work id chosen, whose line
  // (feature/<work>) is no request's own and not on the host, and the `from` to record.
  const readyGit = async (project, record) => folderGit({
    run, folder: record.folder,
    env: reaching({
      ...(record.host === 'local' ? {} : madeWithSetupToken(record) ? await keyGitEnv({ record }) : directorGitEnv({ host: hostOf(record.host), base: record.connection?.baseUrl })),
      GIT_NO_REPLACE_OBJECTS: '1',
    }, remoteOf(project)),
  });
  const readyRoute = (fn) => (body, ctx) => oneAtATime(`ready:${body.project}`, async () => {
    if (stopped()) return STOP_REFUSAL;
    const views = await oneAtATime(`state:${body.project}`, async () => {
      await ensureStateClone(body.project, ctx);
      return writeViews(body.project, { now });
    });
    if (stopped()) return STOP_REFUSAL;
    const record = recordOf(body.project);
    if (typeof record.folder !== 'string' || !path.isAbsolute(record.folder) || !fs.existsSync(record.folder)) refuse('the project\'s folder isn\'t on this computer');
    const git = await readyGit(body.project, record);
    // Work recorded already, under any id, or a ready record kept for it, is never chosen again.
    const used = (id) => (views.work !== null && typeof views.work === 'object' && Object.hasOwn(views.work, id)) || fs.existsSync(readyRecordFile(body.project, id));
    try {
      return await fn({ ...body, views, record, git, used }, ctx);
    } catch (error) {
      if (error instanceof ReadyRefusal) return { ok: false, refused: error.message };
      throw error;
    }
  });
  // The ready record, written once the ref names `sha`; the ref is taken out again when it can't be.
  async function keepReady(project, git, work, record) {
    try {
      writeReadyRecord(project, work, record);
    } catch (error) {
      await dropRef(git, work, record.sha);
      throw error;
    }
  }

  // An open request carried on: { number }. The answer gives what a brief is written from, the
  // body left out when the secret scan finds anything in it. Or a piece of unfinished work with no
  // request: { line }, its name, as the latest survey lists it (doCarryOnPiece).
  async function doCarryOn(body, ctx) {
    if (body.line !== undefined) return doCarryOnPiece(body, ctx);
    const { project, number, record, git, used, views } = body;
    if (!Number.isInteger(number) || number < 1) refuse('the request number must be a whole number from 1');
    const adapter = await ctx.adapter();
    const listed = adapter.openRequests();
    const open = { ...adapter, openRequests: () => listed };
    const lines = (await listed).map((r) => r?.branch).filter((b) => typeof b === 'string');
    // A change made by hand is carried on by the helper itself once the press is tied to it: nothing more is made for it.
    const head = (await listed).find((r) => r?.number === number)?.head;
    // Refused only where the director's press is tied to this request at this commit and the work is recorded for it.
    const tied = typeof head === 'string' && Object.values(views.questions ?? {}).some((q) => q?.byHand?.n === number && q.byHand.head === head);
    const taken = tied ? handWorkOf(project, number, head) : undefined;
    if (taken !== undefined) refuse(`request #${number} is already being carried on as the work ${taken}, which builds by itself: there is nothing more to record for it, so say nothing about it`);
    const work = await freeWork({ git, remoteUrl: remoteOf(project), base: `carry-on-${number}`, lines, used });
    const made = await carryOn({ git, adapter: open, remoteUrl: remoteOf(project), number, work });
    await keepReady(project, git, work, { sha: made.sha, ref: made.ref, request: number, branch: made.branch });
    const { sha, ref, request, ...details } = made;
    return { ok: true, work, from: { sha, ref, request }, ...details };
  }

  // A piece of unfinished work the latest survey lists by `line`, its name: pushed with no request,
  // or on this computer. Named in both (the same work, pushed and gone on here, or the other way
  // round), the one that builds on the other is carried on, else the one pushed. Its work's line,
  // feature/<work>, is never the piece's own. The answer gives what a brief is written from: its
  // subjects and files, those holding anything the secret scan finds left out.
  async function doCarryOnPiece({ project, line, views, record, git, used }, ctx) {
    if (typeof line !== 'string' || line === '' || line.length > 400 || /[\0-\x1f]/.test(line)) refuse('give the piece of work by its name, as the survey lists it');
    const data = views.survey?.data;
    const named = (where) => (Array.isArray(data?.[where]) ? data[where] : []).find((i) => i !== null && typeof i === 'object' && i.name === line);
    const pushed = named('pushed');
    const local = named('local');
    if (pushed === undefined && local === undefined) refuse(`the latest survey lists no unfinished work named ${line}`);
    let where = pushed === undefined ? 'local' : 'pushed';
    if (pushed !== undefined && local !== undefined && typeof pushed.head === 'string' && typeof local.head === 'string'
      && (await git(['merge-base', '--is-ancestor', pushed.head, local.head])).code === 0) where = 'local';
    const piece = where === 'pushed' ? pushed : local;
    const defaultBranch = await defaultBranchOf(project, await ctx.adapter());
    const work = await freeWork({ git, remoteUrl: remoteOf(project), base: pieceWork(line), lines: [line], used });
    const made = await carryOnPiece({
      git, remoteUrl: remoteOf(project), piece, where, work, base: plainBranch(defaultBranch) ? `refs/remotes/${record.host === 'local' ? FOLDER_REMOTE : 'origin'}/${defaultBranch}` : null,
    });
    await keepReady(project, git, work, { sha: made.sha, ref: made.ref, request: null, branch: made.branch });
    const { sha, ref, request: _request, ...details } = made;
    return { ok: true, work, from: { sha, ref }, ...details };
  }

  // The default branch as it is on the host now, fetched into the work's ref, and the commit `build`
  // makes on it put there in its place; the ref is taken out again when anything fails.
  async function readyOnDefault({ project, record, git, used }, ctx, name, build) {
    const author = await authorFor(record);
    const defaultBranch = await defaultBranchOf(project, await ctx.adapter());
    if (!plainBranch(defaultBranch)) refuse('the host didn\'t name its main line');
    const work = await freeWork({ git, remoteUrl: remoteOf(project), base: name, used });
    // Built on the commit fetched, never on the ref read again: an agent could point it elsewhere
    // meanwhile, and the ref is moved on only while it still names that commit.
    const base = await fetchInto({ git, remoteUrl: remoteOf(project), source: `refs/heads/${defaultBranch}`, work });
    let made;
    try {
      made = await build({ work, base, author });
    } catch (error) {
      await dropRef(git, work, base);
      throw error;
    }
    await keepReady(project, git, work, { sha: made.sha, ref: made.ref, request: null, branch: null });
    return { ok: true, work, from: { sha: made.sha, ref: made.ref }, moved: made.moved };
  }

  // Another agent setup's instructions archived: the files the latest survey found, as they are on
  // the default branch now.
  async function doArchive(body, ctx) {
    const files = body.views.survey?.data?.instructions?.files;
    if (!Array.isArray(files) || files.length === 0) refuse('the survey found no instructions of another agent setup to archive');
    return readyOnDefault(body, ctx, 'archive-instructions', (args) => archiveCommit({ git: body.git, files, ...args }));
  }

  // The archive put back, as uninstall would put it.
  const doRestore = (body, ctx) => readyOnDefault(body, ctx, 'restore-instructions', (args) => restoreCommit({ git: body.git, ...args }));
  // A session's mark (ruling P5-19), from a hook that only reads: a plain note naming the mark. A tool the agent
  // has that Wheelhouse doesn't know (`unknown-tool`, the board's line), a compaction, or a hook past its deadline.
  async function doSessionMark({ project, mark, data }, ctx) {
    if (!Object.hasOwn(SESSION_MARKS, mark)) refuse('that kind of session mark is not known');
    if (!data || typeof data !== 'object' || Array.isArray(data)) refuse('the mark\'s data must be an object');
    const fields = SESSION_MARKS[mark];
    if (Object.keys(data).some((k) => !Object.hasOwn(fields, k)) || Object.entries(fields).some(([k, ok]) => !ok(data[k]))) refuse('the mark\'s data is not what that mark carries');
    return doWrite({ project, kind: 'note', data: { mark, ...data } }, ctx);
  }

  // A session's note, from the front desk, whose sandbox cannot write under the Wheelhouse home: the text, up to the
  // limit, written beside the session's gauge reading. Not a record, so nothing reaches the state or any repository.
  async function doSessionNote({ project, session, text }) {
    if (noteFile(project, session) === null) refuse('this session has no id to name its note by');
    const problem = noteProblem(text);
    if (problem !== null) refuse(problem);
    return { ok: true, file: writeNoteFile(project, session, text) };
  }

  // Whether a session holds the project's First Mate seat, for the front desk, whose sandbox cannot read the
  // Wheelhouse home. A read: answered under STOP. For the holder it also keeps the seat fresh, at most once a minute: an agent whose
  // hooks only read can't, and the front desk asks this before every write, so a working holder doesn't go stale. A session that
  // doesn't hold it takes it here when it is free or absent and the session may (takeFree), as a Claude Code window's first write
  // does. With `take`, a session in the project's main folder takes the seat while it is free, with no process recorded (the
  // helper's own ancestor is not the session's window), as a session start does where hooks can write; it is then free again
  // after it has been idle a while. With `aside`, the session has chosen to be an aside: its role is recorded, so it never takes
  // a free seat.
  async function doSessionSeat({ project, session, take, aside, cwd }, ctx) {
    if (typeof session !== 'string' || session === '') refuse('this session has no id to look the seat up by');
    // Any caller can name any session here, so the choice is only recorded where no role is: a recorded role isn't turned and
    // a held seat isn't given up, or a chat could free another's seat and take it with no click.
    if (aside === true) {
      if (!SEAT_SESSION.test(session)) refuse('the session id is not one a seat can name');
      recordRole(session, 'aside');
      return { ok: true, holds: holdsSeat(project, session) };
    }
    if (take === true) {
      if (!SEAT_SESSION.test(session)) refuse('the session id is not one a seat can name');
      const folder = recordOf(project).folder;
      if (!(await inMainFolder(cwd, folder))) return { ok: true, holds: holdsSeat(project, session) };
      const got = await takeSeat(project, { session, folder }, { holder: NO_PROCESS });
      return { ok: true, holds: got.held };
    }
    let holds = holdsSeat(project, session);
    if (holds) refreshSeat(project, session);
    else if (await takeFree({ project, session, cwd }, ctx)) holds = true;
    if (holds) return { ok: true, holds };
    // Whether another live window holds the seat (the take-over card is then offered), or none does, as when the lock couldn't be taken.
    let elsewhere = false;
    try {
      const seat = readSeat(project);
      elsewhere = Boolean(seat) && seat.session !== session && !(await seatFree(seat));
    } catch { /* taken as none */ }
    return { ok: true, holds, elsewhere };
  }

  // A session that doesn't hold the seat takes it when it is absent or free, only if it is in the project's main folder, has not
  // chosen to be an aside (its recorded role, as Claude Code's guard reads it) and this computer holds or could take the lock.
  // A doubt about the lock is no. True when the session holds the seat afterwards.
  async function takeFree({ project, session, cwd }, ctx) {
    try {
      if (!SEAT_SESSION.test(session)) return false;
      const seat = readSeat(project);
      if (seat && !(await seatFree(seat))) return false;
      const folder = recordOf(project)?.folder;
      if (!(await inMainFolder(cwd, folder))) return false;
      if (sessionRole({ sessionId: session, env: {}, cwd, seat: null }) !== 'front-desk') return false;
      if (!(await lockFreeHere(project, ctx))) return false;
      return (await takeSeat(project, { session, folder }, { holder: NO_PROCESS })).held;
    } catch {
      return false;
    }
  }

  // Whether this computer holds the project's lock or could take it (the rule a Claude Code hook applies, lockFreeNow). A read
  // that fails is not free.
  async function lockFreeHere(project, ctx) {
    if (readProject(project)?.host === 'local') return true;
    const client = { lock: { read: async () => { await lookAtLock(ctx, project); return { ok: true, result: await readLock({ project, env: ctx.gitEnv }) }; } } };
    return lockFreeNow({ client, project, now, failClosed: true });
  }

  // Whether `cwd` is the project's main folder or inside it, and not in a linked worktree of it.
  async function inMainFolder(cwd, folder) {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || typeof folder !== 'string') return false;
    try {
      return asideKind({ cwd }) === 'main' && sameFolder(worktreeRoot(cwd) ?? cwd, folder);
    } catch {
      return false;
    }
  }

  // The page of what a piece's crew did (crew visibility design, 7.3), for "watch <work>": the piece is checked, raised to the
  // transcript level when it is below it (a record, refused under STOP) and its page written in the project's folder. Answers
  // `{ ok, file }`, or `{ ok, said }` with the line to say when there is no page to write. The transcript is read here, on
  // this computer, and none of it is answered.
  async function doCrewPage({ project, work }, ctx) {
    if (typeof work !== 'string' || work === '' || work.length > 100) refuse('give the piece by its short name');
    const folder = recordOf(project)?.folder;
    if (typeof folder !== 'string') refuse(FOLDER_NOT_PROJECT);
    const got = await pageFor({
      project, folder, work,
      raise: async () => {
        if (stopped()) refuse('All stop is on, so the piece can\'t be raised to its full transcript');
        await doWrite({ project, kind: 'watch', data: { work, level: 'transcript' } }, ctx);
      },
    });
    return { ok: true, ...got };
  }

  // The director's words at the front desk about a piece's helm (crew visibility design, 9.1): "take the helm of <work>",
  // "I'll steer it" (`steer`), "hand back <work>" and "now". The hold, its records and the stop are done here, on this
  // computer, since the front desk's sandbox can't write the Wheelhouse home. Only this route acts for the front desk without
  // a terminal (`atFrontDesk`), so a `session` that is given must hold the First Mate's seat, as the front desk's own command
  // checks. Answers `{ ok, lines }`, or the refusal in one line.
  async function doCrewHelm({ project, work, action, session }) {
    if (!['take', 'steer', 'back', 'now'].includes(action)) refuse('say take, steer, back or now');
    if (typeof work !== 'string' || work === '' || work.length > 100) refuse('give the piece by its short name');
    if (session !== undefined && (typeof session !== 'string' || session === '' || !holdsSeat(project, session))) refuse('only the window that holds the First Mate\'s seat can take or hand back the helm');
    const folder = recordOf(project)?.folder;
    if (typeof folder !== 'string') refuse(FOLDER_NOT_PROJECT);
    let config;
    try {
      const file = path.join(folder, ...CONFIG_FILE.split('/'));
      config = readConfig(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
    } catch {
      refuse('the project\'s configuration can\'t be read');
    }
    const said = [];
    const print = (line) => said.push(line);
    const got = action === 'now' ? await stopNow(project, work, { config, atFrontDesk: true, print })
      : action === 'back' ? await backAtDesk(project, work, { config, print })
        : await takeAtDesk(project, work, { fromStart: action === 'steer', config });
    if (got.code !== 0) refuse(got.why);
    return { ok: true, lines: got.lines ?? said };
  }

  // A click in the chat (ruling P5-17): an unsigned card-answer naming its proof, never signed. A label that
  // decides a signed step is taken only on a card a chat click may decide: a merge card;
  // never one of the confirmed steps (a card named for the step, or `<step>-…`), which need a click Wheelhouse's own hook records.
  // Suggest a change… (ruling P5-27 k) carries the director's own words as `text`, and no other click does.
  async function doChatClick({ project, card, hash, label, proof, commit, text }, ctx) {
    if (!CHAT_PROOFS.includes(proof)) refuse(`a click in the chat is recorded as ${CHAT_PROOFS.join(' or ')}`);
    if (text !== undefined && label !== SUGGEST) refuse(`only a click on ${SUGGEST} carries the director's words`);
    if (text !== undefined && (typeof text !== 'string' || text.trim() === '' || text.length > CHAT_WORDS_CHARS)) refuse('the director\'s words must be text');
    if (typeof card !== 'string' || card === '' || card.length > CHAT_TEXT_CHARS) refuse('the card must be named');
    if (typeof label !== 'string' || label === '' || label.length > CHAT_TEXT_CHARS) refuse('the click must name the option chosen');
    if (hashRefusal(hash) !== null) refuse(hashRefusal(hash));
    if (commit !== undefined && (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit))) refuse('the commit must be written in full');
    const confirmed = CONFIRMED_STEPS.some((step) => card === step || card.startsWith(`${step}-`));
    const shownCard = listEvents(stateDir(project), { report: () => {} }).find((e) => e.kind === 'card' && e.id === card);
    const asked = shownCard?.data?.question ?? card;
    if (confirmed && signsOn(label, asked)) refuse('that step is decided only by a click Wheelhouse\'s own hook records, never by an agent\'s account of one');
    // A decision answered by a click the chat can't sign would close it without the signed answer the crew acts on.
    if (isDecisionCard(shownCard?.data)) refuse('a decision is answered only by a click Wheelhouse\'s own hook records or the director\'s own typed reply, never by an agent\'s account of a click');
    const mayDecide = /^merge-/.test(card);
    if (signsOn(label, asked) && !mayDecide) refuse('a click in the chat can\'t decide that card');
    const data = { question: card, label, hash, ...(commit === undefined ? {} : { commit }), ...(text === undefined ? {} : { text }), proof, where: 'chat' };
    return doWrite({ project, kind: 'card-answer', data }, ctx, { own: true });
  }

  // --- clicks an agent's hook saw (/cards/hook-shown, /cards/hook-click) ---
  // A hook that only reads sees the question tool's card asked (hook-shown) and its answer come back (hook-click). The helper
  // takes the answer only as the click on a card it kept as shown to that session: the card found among those waiting by its
  // words and options, the session that asked it, and the time. One shown card takes one click, within HOOK_CLICK_MS, and a
  // card never shown, shown to another session, changed since, or already answered is refused. The record is an unsigned
  // card-answer naming proof `hook-click`, so the audit tells it from Claude Code's signed click. Anything that reaches the
  // helper can post these routes, so this narrows what a forged click can do and does not close it.
  const hookShown = new Map();
  const sameOptions = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((label, i) => label === b[i]);
  function hookBody({ session, message, options }) {
    if (typeof session !== 'string' || session === '' || session.length > CHAT_TEXT_CHARS) refuse('this session has no id to name its cards by');
    if (typeof message !== 'string' || message === '' || message.length > HOOK_CARD_CHARS) refuse('the card\'s words must be text');
    if (!Array.isArray(options) || options.length === 0 || options.length > HOOK_OPTIONS_MAX || options.some((o) => typeof o !== 'string' || o === '' || o.length > CHAT_TEXT_CHARS)) refuse('the card\'s options must be a list of words');
  }
  // Whether `message` is the card `data` as a chat may ask it. The front desk prints a card's chat copy (without its set line
  // and reply code), and a chat may leave out more of the lines every card closes with: "To know more, just ask." (or "To
  // change it, …"), the set line and its reply code, and the glossary's closing Terms sentence, which only the line of the
  // card's last part carries (its meanwhile or checks). Nothing else may differ: every other line is the card's own, in its
  // order, none added and none left out, so a made-up card or one with a word changed reads as no card. After all of that the
  // chat may put one line per option, "Label: what it does", in the words `cards` gave it (asQuestion: its description, or its
  // label where the card keeps none): every option, in the card's order, last, with only blank lines between, or none of them.
  // `grows` names a line that may carry what `cards` adds to it (the Lift STOP card's what line: what was stopped and what
  // still runs). `exact` takes the card's words as they are and nothing else.
  const TERMS = ' Terms: ';
  // allStoppedWords' first two lines (scripts/lib/heartbeats.js): what was stopped, and nothing or each process still running with
  // why in brackets.
  const STOPPED_WORDS = /^Stopped: [^.]+\. Still running: (?:nothing|.+\))\.$/;
  const withoutTerms = (line) => {
    const at = line.lastIndexOf(TERMS);
    return at > 0 && /[.!?]/.test(line[at - 1]) ? line.slice(0, at) : line;
  };
  // `asked`, the message's lines, without the card's option lines at its end when every one of them is there as asked.
  function withoutOptionLines(asked, data) {
    if (!Array.isArray(data.options) || data.options.length === 0) return asked;
    const own = data.options.map((label, i) => `${label}: ${data.descriptions?.[i] ?? label}`);
    const blank = (i) => asked[i].trim() === '';
    let at = asked.length;
    while (at > 0 && blank(at - 1)) at -= 1;
    for (let k = own.length - 1; k >= 0; k -= 1) {
      if (k < own.length - 1) while (at > 0 && blank(at - 1)) at -= 1;
      if (at === 0 || asked[at - 1] !== own[k]) return asked;
      at -= 1;
    }
    return asked.slice(0, at);
  }
  function asAsked(data, message, { grows, exact = false } = {}) {
    const question = data?.question;
    if (typeof question !== 'string') return false;
    if (question === message) return true;
    if (exact) return false;
    const lines = question.split('\n');
    const set = setLineOf(question);
    const closing = new Set([TO_KNOW_MORE, TO_CHANGE_IT, ...(set === null ? [] : [set, replyCodeLine(replyCode(set))])]);
    const termed = new Set([data.parts?.meanwhile, data.parts?.checks].filter((t) => typeof t === 'string'));
    let end = lines.length;
    while (end > 0 && closing.has(lines[end - 1])) end -= 1;
    const body = lines.slice(0, end);
    const asked = withoutOptionLines(message.replace(/\r\n/g, '\n').split('\n'), data);
    while (asked.length > 0 && (closing.has(asked.at(-1)) || asked.at(-1).trim() === '')) asked.pop();
    if (asked.length !== body.length) return false;
    return body.every((line, i) => {
      const got = asked[i];
      if (got === line) return true;
      if (termed.has(line) && withoutTerms(line) !== line && got === withoutTerms(line)) return true;
      return i === grows && got.startsWith(`${line} `) && STOPPED_WORDS.test(got.slice(line.length + 1));
    });
  }
  // The Lift STOP card as `cards` gives it to the chat, in the project's plain words (its glossary over the starter's, the
  // explanations setting, and the titles and names kept as written), and as written, which `cards` gives when the plain words
  // won't make a card.
  function liftStopCards(project, views) {
    const written = composeCard(LIFT_STOP_CARD).card;
    let plain = null;
    try {
      plain = liftStopCard(cardWords({ views, own: readProfileViews()?.settings, now: now(), names: namesOf(project) })).card;
    } catch {
      plain = null;
    }
    return plain === null || plain.question === written.question ? [written] : [plain, written];
  }
  // The card these words and options are: a card waiting in the state (one only), or the Lift STOP card while STOP is on.
  // `{ card, data }`, `{ card }` naming none, or a refusal. `exact`: by the card's words as they are (/cards/earnable, which the
  // prompt record asks with the words the picker showed).
  function hookCardFor(project, { message, options }, { exact = false } = {}) {
    const views = buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
    if (stopped()) {
      const lift = liftStopCards(project, views).find((c) => sameOptions(c.options, options) && asAsked(c, message, { grows: 1, exact }));
      if (lift !== undefined) return { card: LIFT_STOP_NAME, data: lift };
    }
    const waiting = views.waiting ?? [];
    const found = waiting.filter((w) => sameOptions(w.data?.options, options) && asAsked(w.data, message, { exact }));
    if (found.length === 0) return { refused: 'no card waiting reads like that, so nothing was recorded for it' };
    if (found.length > 1) return { refused: 'more than one waiting card reads like that, so none can be named' };
    return { card: found[0].id, data: found[0].data };
  }
  const hookKey = (project, session, card) => `${project}\n${session}\n${card}`;
  // The hook routes take nothing until an agent's clicks are recorded (`hookClicks`): before then no hook posts them, and a post
  // from anything else must not record a click.
  function hookClicksOn() {
    if (!hookClicks) refuse('clicks in the chat are not recorded on this computer yet');
  }
  // The seat card, composed from the seat file for the session that is asked about it, when these words and options are it: `{ card, data,
  // seat }`, else null. Refuses where the seat can't be offered to that session.
  // Its words say how long ago the other window was last active, so a click that comes later is matched by the words it was shown with
  // (`held`) and the seat's holder and `since`, never by the words composed now.
  const seatKeyOf = (seat) => `${seat.session}|${seat.since}`;
  async function seatCardFor(project, { message, options, session, cwd }, held) {
    const seat = await seatToOffer({ project, session, cwd });
    const data = seatCard({ seat, now }).card;
    if (!sameOptions(data.options, options)) return null;
    const sameWords = data.question === message || (held !== undefined && held.message === message && held.seatKey === seatKeyOf(seat));
    return sameWords ? { card: SEAT_CARD_NAME, data, seat } : null;
  }
  // The card these words are, among the state's waiting cards and the seat card composed for the asking session.
  async function shownCardFor(project, { message, options, session, cwd }) {
    const got = hookCardFor(project, { message, options });
    if (!got.refused) return got;
    let seated = null;
    try {
      seated = await seatCardFor(project, { message, options, session, cwd }, hookShown.get(hookKey(project, session, SEAT_CARD_NAME)));
    } catch {
      // The seat can't be offered to this session: the card is not it.
    }
    return seated ?? got;
  }
  async function doHookShown({ project, session, message, options, cwd }) {
    hookClicksOn();
    hookBody({ session, message, options });
    const got = await shownCardFor(project, { message, options, session, cwd });
    if (got.refused) refuse(got.refused);
    const at = now().getTime();
    for (const [key, held] of hookShown) if (at - held.at > HOOK_CLICK_MS || held.used) hookShown.delete(key);
    while (hookShown.size >= HOOK_SHOWN_MAX) hookShown.delete(hookShown.keys().next().value);
    hookShown.set(hookKey(project, session, got.card), { at, shownAt: new Date(at).toISOString(), hash: dataHash(got.data), used: false, ...(got.seat === undefined ? {} : { message, seatKey: seatKeyOf(got.seat) }) });
    return { ok: true, card: got.card };
  }
  // A question the harness answered with no click: true the first time for a session, which is noted once, so the hook tells
  // the First Mate once and the board can say the same line. Held for the latest HOOK_SHOWN_MAX sessions.
  const autoAnswered = new Set();
  async function doHookAuto({ project, session }, ctx) {
    hookClicksOn();
    if (typeof session !== 'string' || session === '' || session.length > CHAT_TEXT_CHARS) refuse('this session has no id to name its cards by');
    const key = `${project}\n${session}`;
    if (autoAnswered.has(key)) return { ok: true, first: false };
    while (autoAnswered.size >= HOOK_SHOWN_MAX) autoAnswered.delete(autoAnswered.values().next().value);
    autoAnswered.add(key);
    if (!stopped()) await doSessionMark({ project, mark: 'auto-answer', data: {} }, ctx);
    return { ok: true, first: true };
  }
  async function doHookClick({ project, session, message, options, label, cwd }, ctx) {
    hookClicksOn();
    hookBody({ session, message, options });
    if (typeof label !== 'string' || !options.includes(label)) refuse('the click must name one of the card\'s options');
    if (label === SUGGEST) refuse(`${SUGGEST} carries the director's own words, which a click does not`);
    const got = await shownCardFor(project, { message, options, session, cwd });
    if (got.refused) refuse(got.refused);
    // Under STOP only the Lift STOP card and the steps that carry on under it (an undo, the seat's move) are taken.
    const stoppedHere = stopped() && got.card !== LIFT_STOP_NAME;
    const key = hookKey(project, session, got.card);
    const held = hookShown.get(key);
    if (held === undefined) refuse('that card was not shown to this session');
    if (held.used) refuse('that card\'s click was taken already');
    if (now().getTime() - held.at > HOOK_CLICK_MS) {
      hookShown.delete(key);
      refuse('that card was shown too long ago for a click to count; it is asked again');
    }
    if (got.seat === undefined ? held.hash !== dataHash(got.data) : held.seatKey !== seatKeyOf(got.seat)) refuse('that card is not the one shown: its words changed');
    // A card whose step the helper signs (an undo, Keep it, the computer's git settings, the seat's move) is signed here, as the
    // helper's own record of the click: the card as it reads now must still earn the click.
    const event = got.seat === undefined ? { id: got.card, data: got.data, at: held.shownAt } : { at: held.shownAt, data: got.data, seat: got.seat };
    const signed = got.card === LIFT_STOP_NAME ? null : await chatEarned(project, event, label, ctx);
    if (stoppedHere && (signed === null || servedUnderStop([signed]).length === 0)) return STOP_REFUSAL;
    // A settings card whose settings are the confirmed ones again can no longer be answered: it is closed, and says so.
    if (signed === null && got.seat === undefined && got.card !== LIFT_STOP_NAME && await settingsCardSettled(project, event)) {
      await doWrite({ project, kind: 'card-answer', data: { card: got.card, question: got.data.question, label, where: 'chat' } }, ctx); // a plain answer, signed by nothing: only an option closes a card
      refuse('this computer\'s git settings are the confirmed ones again, so that card was closed');
    }
    held.used = true;
    if (signed !== null) return signChatClick({ project, got: signed, event, label, session }, ctx);
    // The seat card is composed, never in the state: a click on it that earns no move (Leave it there) records nothing.
    if (got.seat !== undefined) return { ok: true, card: got.card, label, recorded: false };
    // The Lift STOP card is composed by the helper and never in the state, which takes no write under STOP: the click is
    // taken here, and a Lift All stop click, on this card as it is shown after this STOP began, lifts it.
    if (got.card === LIFT_STOP_NAME) {
      const lifting = await helperEarned(project, { at: held.shownAt, data: got.data }, label, ctx);
      if (lifting?.lift === true) liftStop();
      return { ok: true, card: got.card, label, proof: 'hook-click', ...(lifting?.lift === true ? { lifted: true } : {}) };
    }
    // An approval card names the commit it is for: the answer carries it, as the gate reads it.
    const commit = typeof got.data.sha === 'string' && /^[0-9a-f]{40}$/.test(got.data.sha) ? got.data.sha : undefined;
    const data = { question: got.card, label, hash: held.hash, ...(commit === undefined ? {} : { commit }), proof: 'hook-click', where: 'chat', source: session };
    const written = await doWrite({ project, kind: 'card-answer', data }, ctx, { own: true });
    return { ...written, card: got.card };
  }

  // --- the steps a click in the chat decides, which the helper signs or checks (design section 6.3) ---

  // The step a signed record decides, when it is one a click in the chat confirms, else null: Lift STOP, a runbook step or
  // a CI push (an action), Unattended (the confirmation of a level or setting proposing it), or an approval, which
  // is how a guardrail change and a real-user merge are decided.
  // Keep it, on the card about a main version moved outside the helper (ruling P5-27 f), is confirmed
  // here too, and so are an undo and Undo it, which are runbook steps (ruling P5-50).
  const ACTION_STEPS = {
    'lift-stop': 'lift-stop', runbook: 'runbook-step', 'ci-push': 'ci-push', 'keep-main': 'keep-main', 'undo-merge': 'runbook-step', 'undo-main': 'runbook-step',
    'keep-control-files': 'guardrail-change', // keeping a feature's files that steer agents as they are (ruling P7-31)
    // Approving a work as written, and changing it to a proposed change: the director's approval of the work, given here
    // on an agent whose hooks only read (the helper signs the click it is told of).
    'approve-work': 'approval', amend: 'approval',
    // An Ask allowance (ruling P8-8): Allow this time or Allow for this feature on a build question, and only there
    // (allowanceQuestion). An answer to a decision is DECISION_STEP; an answer to any other question is no step a chat click confirms here.
    answer: 'ask-allowance',
    // The other answer of a parked pull request's approval card, confirmed as its Approve is.
    'send-back': 'approval',
    // The card for a Wheelhouse release that is not pins-only (update design, section 6.2): confirmed by the click on the card named
    // `release-<commit>`, and counted only by the release's own reviewed change.
    'approve-release': 'release-approval',
    // The answer to the card about an old helper that did not make way for an update (update design, section 7.3): confirmed as the prompt
    // record signs it, by the card's id, and read by the update's own finish.
    'update-helper-answer': 'update-helper',
    // The click on the Update card (update design, section 4): confirmed for the plan the card names, and counted
    // only by the update's apply. Its Not now is signed the same way (helperEarned).
    'update-click': 'update',
    // The director's Confirm on the card for the computer's git settings, after a push was refused because they changed: confirmed
    // by the click, which records the settings as they read when it is made (settingsEarned, applyClicks).
    'confirm-settings': 'git-settings',
    // The click on the card that moves the First Mate's seat to the asking window, composed here from the seat (seatToOffer):
    // confirmed as the click in a hook that signs is, and counted only by the seat's move (signChatClick).
    'seat-take-over': 'seat-take-over',
    // The director's Yes on the card asking to keep or forget a phone-alert channel (alertsEarned).
    'alerts-keep': 'alerts-keep',
  };
  // The steps served while STOP is on: Lift STOP, and an undo, as the runbook's local steps carry on.
  // The seat moves no product file and pushes nothing, so STOP doesn't hold it back.
  const UNDER_STOP = ['lift-stop', 'undo-merge', 'undo-main', 'seat-take-over'];
  // The labels of the cards a project in git alone answers on its home. Its approval is a pull request's, as any.
  const HOME_ANSWERS = ['Keep it', 'Undo it', 'Undo'];
  const servedUnderStop = (deciding) => deciding.filter((d) => d.made.kind === 'action' && UNDER_STOP.includes(d.made.data?.action));
  // The answer to a decision, on an agent whose hooks only read: the helper signs the click it is told of, and the signed answer
  // wakes the crew as a click in a signing hook does.
  const DECISION_STEP = 'decision-answer';
  // What the card is named for the Lift STOP card, which has no id in the state.
  const LIFT_STOP_NAME = 'lift-stop';
  // The same for the seat card, which the helper composes from the seat file on each look, for the session that asks.
  const SEAT_CARD_NAME = 'seat-take-over';
  // The cards named rather than found in the state: composed here, with no id and no record of their own, so no
  // card-answer follows a click and the STOP check before a card is looked up doesn't apply.
  const COMPOSED_CARDS = [LIFT_STOP_NAME, SEAT_CARD_NAME];
  const NO_PROCESS = Object.freeze({ pid: null, pidStart: null });
  function helperStep(project, made, shownAt, shown) {
    if (made.kind === 'approval') return 'approval';
    if (made.kind === 'action' && made.data?.action === 'answer') {
      if (allowanceQuestion(project, made.data, shownAt) !== null) return ACTION_STEPS.answer;
      return isDecisionCard(shown) ? DECISION_STEP : null;
    }
    if (made.kind === 'action') return Object.hasOwn(ACTION_STEPS, made.data?.action) ? ACTION_STEPS[made.data.action] : null;
    if (made.kind !== 'confirmation') return null;
    const target = listEvents(stateDir(project), { report: () => {} }).find((e) => e.id === made.data?.confirms);
    return ['level', 'setting'].includes(target?.kind) && target.data?.value === 'unattended' ? 'unattended' : null;
  }

  // The build question an answer allows commands of, as the state holds it now, when the answer is an Ask allowance:
  // its label is Allow this time or Allow for this feature, and it names the question's latest record (as the views
  // read it) by its hash, which is a build question, word for word (isBuildQuestion), recorded no later than the
  // card was (`shownAt`), so a card made from an earlier version of the question allows nothing. Else null.
  function allowanceQuestion(project, data, shownAt) {
    if (!ALLOWANCE_LABELS.includes(data?.label) || typeof data.questionId !== 'string' || typeof shownAt !== 'string') return null;
    const asked = listEvents(stateDir(project), { report: () => {} }).filter((e) => e.kind === 'question' && e.data?.id === data.questionId).at(-1);
    if (!asked || !isBuildQuestion(asked.data) || dataHash(asked.data) !== data.questionHash) return null;
    if (typeof asked.at !== 'string' || asked.at > shownAt) return null;
    return asked.data;
  }

  // The undo card of a project on GitHub or GitLab: the helper's own card word for word, naming a merge that is in the default
  // branch's history, as the helper's own mirror reads it. Null where it isn't, so no click on another card is ever signed as one;
  // undefined for a card that is not the undo card at all.
  async function hostedUndoEarned(project, data, ctx) {
    const question = data?.question;
    const lines = typeof question === 'string' ? [...question.matchAll(UNDO_LINE)] : [];
    // Undefined for a card that is not this one, so the other readings of an Undo click still get their turn.
    if (lines.length !== 1) return undefined;
    const merge = lines[0][1];
    if (!undoCards(merge).some((card) => sameCard(data, card))) return undefined;
    try {
      const defaultBranch = await defaultBranchOf(project, await ctx.adapter());
      const { history } = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, ({ must }) => defaultHistory(must, defaultBranch)));
      if (!history.includes(merge)) return null;
    } catch {
      return null;
    }
    return { made: { kind: 'action', data: { action: 'undo-merge', merge, question, label: 'Undo' } }, step: ACTION_STEPS['undo-merge'], lift: false };
  }

  // What a click on `label` would record for `card`: the signed record the same click earns in a
  // hook that signs (prompt-record.js's earned, from the card's own question in the state), when it decides a
  // step only a recorded click decides; else null. A pull request's head is read through this helper's own route.
  async function helperEarned(project, card, label, ctx) {
    const question = card.data?.question;
    // The Update card's Not now is the one put-off a recorded click signs: a decline of that plan, earned as the panel's press earns it.
    // The card's own data stands for the card as asked where the helper composed it (the seat card), as the Update card's does.
    const asked = card.seat === undefined ? askedUpdateCard(question, card.data) : card.data;
    const declines = label === NOT_NOW && askedUpdateCard(question, card.data) !== undefined;
    if (typeof question !== 'string' || (PUT_OFF.includes(label) && !declines)) return null;
    if (label === 'Yes') {
      const alerts = alertsEarned(card.data);
      if (alerts !== undefined) return alerts;
    }
    if (label === 'Confirm') {
      const settings = await settingsEarned(project, card.data);
      if (settings !== undefined) return settings;
    }
    if (readProject(project)?.host === 'local' && HOME_ANSWERS.includes(label)) {
      const home = await homeEarned(project, card.data, label);
      if (home !== undefined) return home;
    }
    if (readProject(project)?.host !== 'local' && label === 'Undo') {
      const hosted = await hostedUndoEarned(project, card.data, ctx);
      if (hosted !== undefined) return hosted;
    }
    const client = { prState: ({ number }) => routes['/pr/state']({ project, number }, ctx) };
    let got;
    try {
      got = await earned({ project, question, label, card: asked, client, now, left: (p) => p, shownAt: card.at });
    } catch {
      return null;
    }
    if (!got?.made || got.profile) return null;
    const step = helperStep(project, got.made, card.at, card.data);
    return step === null ? null : { made: got.made, step, lift: got.lift === true };
  }

  // What a click on Yes on a phone-alerts card would record, or null: the card is the helper's own, composed again from the request it
  // holds under the hash the card's line names, word for word; a card with the line and other words, or for a request the helper
  // does not hold, is never signed. Undefined for a card that is not this one.
  function alertsEarned(data) {
    const question = data?.question;
    const lines = typeof question === 'string' ? question.split('\n').filter((l) => ALERTS_LINE.test(l)) : [];
    if (lines.length !== 1) return undefined;
    const [, step, short] = ALERTS_LINE.exec(lines[0]);
    const held = [...alertsAsked].find(([hash, ask]) => hash.startsWith(short) && ask.step === step);
    if (held === undefined || !sameCard(data, alertsCard(step, held[0], held[1].where))) return null;
    return { made: { kind: 'action', data: { action: 'alerts-keep', step, hash: held[0], question, label: 'Yes' } }, step: ACTION_STEPS['alerts-keep'], lift: false };
  }

  // What a click on a home card's Keep it, Undo it or Undo records, or null; undefined for any other label.
  // Each card is the helper's own, word for word: its question, options and header equal the card the helper composes
  // from the line's values (ruling P5-50), so a card anyone wrote with the right line but other words is never signed.
  // Keep it and Undo it: the card names the main version's move, and the record and the home still say so. Undo: the card
  // names a merge on the main version.
  async function homeEarned(project, data, label) {
    const question = data?.question;
    const one = (pattern) => {
      const lines = typeof question === 'string' ? [...question.matchAll(pattern)] : [];
      return lines.length === 1 ? lines[0] : null;
    };
    if (label === 'Keep it' || label === 'Undo it') {
      const line = one(MAIN_MOVED_LINE);
      if (line === null) return null;
      const [, from, to] = line;
      if (!sameCard(data, mainMovedCard(from, to))) return null;
      const held = seenMain(project);
      const stands = await homeGit(project, gitRoute({ run })).must(['rev-parse', '--verify', '-q', 'HEAD^{commit}'], 'unread');
      if (held !== from || stands !== to) return null;
      const action = label === 'Keep it' ? 'keep-main' : 'undo-main';
      const made = { kind: 'action', data: { action, from, to, question, label } };
      return { made, step: ACTION_STEPS[action], lift: false };
    }
    if (label === 'Undo') {
      const line = one(UNDO_LINE);
      if (line === null) return null;
      const [, merge] = line;
      if (!undoCards(merge).some((card) => sameCard(data, card))) return null;
      if (!(await homeGit(project, gitRoute({ run })).ok(['merge-base', '--is-ancestor', merge, 'HEAD']))) return null;
      const made = { kind: 'action', data: { action: 'undo-merge', merge, question, label } };
      return { made, step: ACTION_STEPS['undo-merge'], lift: false };
    }
    return undefined;
  }

  // A session id in short, to name the window the seat moves to.
  const shortSession = (id) => id.slice(0, 8);

  // The seat the card offers to `session`, as the seat file holds it now: held by another window that is still live, and the
  // asker a session in the project's main folder with an id a seat can name. Refuses otherwise, before the card is asked.
  async function seatToOffer({ project, session, cwd }) {
    if (typeof session !== 'string' || !SEAT_SESSION.test(session)) refuse('this window has no session id to move the First Mate to');
    if (!(await inMainFolder(cwd, recordOf(project).folder))) refuse('the First Mate\'s seat moves only to a window in the project\'s main folder');
    const seat = readSeat(project);
    if (!seat) refuse('no window holds the First Mate\'s seat, so there is nothing to take over');
    if (seat.session === session) refuse('this window already holds the First Mate\'s seat');
    // The seat is for a chat that is there: one the helper has seen take a turn lately, for a seat with no process is free again
    // after it has been idle STALE_AFTER_MS, so one named for an id with no chat behind it would only lapse.
    const turn = readTurn(session);
    if (turn === null || now().getTime() - turn > STALE_AFTER_MS) refuse(`no live chat has the session id ${shortSession(session)}, so the First Mate has no window to move to`);
    if (await seatFree(seat)) refuse('the First Mate\'s seat is free, so there is nothing to take over');
    return seat;
  }

  // What a click on `label` records, when it is one of the steps the helper alone can check against what it holds (an undo, Keep it,
  // the computer's git settings, the seat's move): the record and its step, else null. A click in the chat decides these two ways. A
  // hook that signs asks /cards/earnable what the click earns and signs it itself; a hook that only reads posts the click
  // (/cards/hook-click) and the helper signs it, naming proof `hook-click`.
  const CHAT_SIGNED = ['undo-merge', 'undo-main', 'keep-main', 'confirm-settings', 'seat-take-over', 'alerts-keep'];
  async function chatEarned(project, card, label, ctx) {
    const got = await helperEarned(project, card, label, ctx);
    // An Ask allowance is signed too, as a build command's grant is read from a signed answer naming the proof.
    return got?.made?.kind === 'action' && (CHAT_SIGNED.includes(got.made.data?.action) || got.step === ACTION_STEPS.answer) ? got : null;
  }

  // POST /cards/earnable { project | cwd, message, options, label }: what a click on `label` of the waiting card these words and
  // options are would record, for a hook that signs (scripts/hooks/prompt-record.js). Read-only: nothing is written, and the record is
  // the hook's to sign. { ok: true, made } or { ok: true, made: null } for a click that earns nothing here. The card is found among
  // those waiting, as a click's is; the Lift STOP and seat cards are the hook's own.
  async function doEarnable({ project, message, options, label }, ctx) {
    hookBody({ session: 'earnable', message, options });
    if (typeof label !== 'string' || !options.includes(label)) refuse('the click must name one of the card\'s options');
    const got = hookCardFor(project, { message, options }, { exact: true });
    if (got.refused || got.card === LIFT_STOP_NAME) return { ok: true, made: null };
    const event = listEvents(stateDir(project), { report: () => {} }).find((e) => e.kind === 'card' && e.id === got.card);
    const earnedNow = event === undefined ? null : await chatEarned(project, event, label, ctx);
    if (earnedNow === null || (stopped() && servedUnderStop([earnedNow]).length === 0)) return { ok: true, made: null };
    return { ok: true, made: earnedNow.made };
  }

  // What a signed click on the computer's git settings or on Keep it does once it is sent (POST /cards/apply { project | cwd }): the
  // latest such record the helper reads as signed on this computer, in the last HOOK_CLICK_MS, is carried out. Each is checked against what
  // it named when it is carried out, and a second carrying out changes nothing, so the route may be asked again. A forged request
  // can only carry out a click the director made.
  async function doApplyClicks({ project }, ctx) {
    const me = computerId();
    const enrolled = readEnrolled();
    const at = now().getTime();
    const latest = (action) => listEvents(stateDir(project), { report: () => {} }).filter((e) => e.kind === 'action' && e.data?.action === action
      && e.computer === me && e.sig?.computer === me && verify(e, enrolled) && at - Date.parse(e.at) <= HOOK_CLICK_MS).at(-1) ?? null;
    const done = {};
    const kept = latest('keep-main');
    if (kept !== null && readProject(project)?.host === 'local') done.kept = await localKeepMain(project, { from: kept.data.from, to: kept.data.to });
    const settings = latest('confirm-settings');
    if (settings !== null && !stopped()) {
      const read = await settingsCardNow(project);
      if (read !== null && read.same !== true && read.hash === settings.data.hash) {
        await confirmComputerSettings({ file: settingsFile(), run, cwd: mirrorOf(project), expect: settings.data.hash });
        done.settings = true;
        if (readProject(project)?.host !== 'local') done.lock = await keepLockAfterConfirm(project, ctx);
      }
    }
    return { ok: true, ...done };
  }

  // The click a hook that only reads saw on a card whose step the helper signs (chatEarned), recorded as a signed record naming proof
  // `hook-click`, with the click's own card-answer beside it. Runs inside the state's queue, so what must come after it, outside the
  // queue (an undo, Keep it, the lock once the settings are confirmed), is given back as `after`, a function the route runs. The
  // seat card moves the First Mate's seat to the asking session, only while the seat still names the holder and `since` the card showed.
  async function signChatClick({ project, got, event, label, session }, ctx) {
    const composed = event.seat !== undefined;
    if (!composed && stopped() && servedUnderStop([got]).length === 0) return STOP_REFUSAL;
    if (got.made.data?.action === 'confirm-settings') await confirmComputerSettings({ file: settingsFile(), run, cwd: mirrorOf(project), expect: got.made.data.hash });
    const made = makeEvent({ kind: got.made.kind, data: { ...got.made.data, proof: 'hook-click' }, now });
    const result = await writeEvent({ project, event: made, now });
    keepAfterClick(project, readProject(project)?.folder, made);
    await freshViews(() => writeViews(project, { now }));
    if (composed) {
      const from = { session: event.seat.session, since: event.seat.since };
      const done = await handOverSeat(project, { session, folder: recordOf(project).folder, from }, { holder: NO_PROCESS });
      return { ...written({ event: made, result }), card: SEAT_CARD_NAME, label, recorded: true, moved: done.moved, holder: done.seat?.session ?? null };
    }
    await doWrite({ project, kind: 'card-answer', data: { question: event.id, label, hash: dataHash(event.data), proof: 'hook-click', where: 'chat', source: session } }, ctx, { own: true });
    const action = made.data?.action;
    const local = readProject(project)?.host === 'local';
    const after = async () => {
      if (action === 'keep-main') return local ? { kept: await localKeepMain(project, { from: made.data.from, to: made.data.to }) } : {};
      if (action === 'undo-main') return { undone: await doLocalUndo({ project, moved: true }) };
      if (action === 'undo-merge') return { undone: await doUndo({ project, merge: made.data.merge }, ctx) };
      if (action === 'confirm-settings' && !local) return { lock: await keepLockAfterConfirm(project, ctx) };
      return {};
    };
    return { ...written({ event: made, result }), card: event.id, label, recorded: true, step: got.step, after };
  }

  const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
  const TARGET_KEYS = ['v', 'id', 'at', 'computer', 'kind', 'data'];
  // The plain ruling or setting a confirmation carries (`target`): the event a hook made from the
  // director's answer on a setup card that said it records it (rulings R35, R59), confirmed by that
  // same click. The helper makes every other plain event itself, but a confirmation names its
  // event's every field, its time among them, so this one comes whole, and is taken only as the
  // event the signed confirmation names, by its id and its hash, made on this computer.
  function checkTarget(target, event) {
    const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
    if (event.kind !== 'confirmation') refuse('only a confirmation carries the event it confirms');
    if (!plain(target) || Object.keys(target).some((k) => !TARGET_KEYS.includes(k)) || target.v !== 1 || !plain(target.data)) refuse('the confirmed event is not a whole plain event');
    if (!['ruling', 'setting'].includes(target.kind)) refuse('only a ruling or a setting comes with its confirmation');
    if (typeof target.id !== 'string' || !RANDOM_UUID.test(target.id) || typeof target.at !== 'string' || !ISO_TIME.test(target.at)) refuse('the confirmed event needs a random id and its time');
    if (target.computer !== computerId()) refuse('only an event made on this computer comes with its confirmation');
    if (event.data?.confirms !== target.id || event.data?.confirmsHash !== eventHash(target)) refuse('the confirmation does not name the event it carries');
    if (target.kind === 'setting') {
      try { checkSetting(target.data.key, target.data.value, target.data.until); } catch (error) { refuse(error.message); }
      if (BUILDER_LAUNCH_KEY.test(target.data.key)) refuse(LAUNCH_OWN_CLICK);
    }
  }

  async function doRecord({ project, event, target }, ctx) {
    const events = listEvents(stateDir(project), { report: () => {} });
    const held = events.filter((e) => e.id === event?.id);
    // Whole, signed here, of a kind a caller may send, its id free: checkRecord, which the desk's evidence shares.
    const refused = checkRecord(event, { enrolled: readEnrolled(), held: [] });
    if (refused !== null) refuse(refused);
    if (target !== undefined) checkTarget(target, event);
    // A premium setting that allows the model comes only from a click on a card the helper offered: its offer, signed by
    // this computer, must be in the state (the prompt record checked the card itself).
    if (target?.kind === 'setting' && target.data.key === 'premium' && target.data.value !== 'off') {
      const at = target.data.premiumCard;
      if (typeof at !== 'string' || !events.some((e) => e.kind === 'premium-card' && e.data?.at === at && e.computer === computerId() && verify(e, readEnrolled()))) {
        refuse(PREMIUM_OWN_CARD);
      }
    }
    const conflict = checkRecord(event, { enrolled: readEnrolled(), held });
    if (conflict !== null) refuse(conflict);
    // The confirmed event goes first, once, even when its confirmation is there already: a kept
    // copy sent again finds it there, and a confirmation that reached the state alone gets it.
    if (target !== undefined) {
      const there = events.filter((e) => e.id === target.id);
      if (there.some((e) => canonicalJson(e) !== canonicalJson(target))) refuse('another event in the state carries the confirmed event\'s id, so neither was recorded');
      if (there.length === 0) {
        await writeEvent({ project, event: target, now });
        if (held.length > 0) await freshViews(() => writeViews(project, { now }));
      }
    }
    // The same record again has been taken (a hook sending its kept copy); another
    // event under its id has not, and says so in words a hook does not count as taken.
    if (held.length > 0) refuse('the state already holds an event with that id');
    const result = await writeEvent({ project, event, now });
    await freshViews(() => writeViews(project, { now }));
    // The director's Pair it or Unpair it on an app's card (spec 5.3) enrols the app's key, or removes it.
    if (event.kind === 'action' && event.data?.action === 'pair-client') pairClient({ id: event.data.client }, event, { now });
    if (event.kind === 'action' && event.data?.action === 'unpair-client') unpairClient(event.data.client, event);
    if (event.kind === 'card-answer') signInAnswered(event.data).catch(() => {});
    return written({ event, result });
  }

  // --- the director's settings on this computer (design section 24.2) ---
  // Kept in their own private record at profileDir(), with no remote, as a project's record is: each
  // computer keeps its own, and nothing is pushed or fetched.

  // The settings make no requests of the host and need no connection.
  async function profileContext() {
    const looked = new Map();
    // Before the request's first git call in the settings record (every settings route's first step).
    await lookOnce({ looked }, profileDir(), '.git', 'your settings on this computer');
    return {
      mode: 'settings',
      env: {},
      signedOut: false,
      looked,
      gitEnv: {},
      reach: 'https',
      secrets: [],
      adapter: async () => refuse('your settings make no requests of the host'),
    };
  }

  // One at a time: the settings record is shared by every settings route.
  const profileRoute = (fn, { open = true, write = false } = {}) => (body, ctx) => oneAtATime('profile', async () => {
    if (write && stopped()) return STOP_REFUSAL;
    if (open) {
      await openSettings({ run });
      await settingsImport(ctx);
    }
    if (write && stopped()) return STOP_REFUSAL;
    return fn(body, ctx);
  });

  async function doProfileWrite({ kind, data }) {
    if (kind !== 'setting') refuse('only a setting is written to your settings');
    if (!data || typeof data !== 'object' || Array.isArray(data)) refuse('the event\'s data must be an object');
    try { checkSetting(data.key, data.value, data.until); } catch (error) { refuse(error.message); }
    if (definitionOf(data.key)?.home !== 'profile') refuse(`${data.key} is kept in each project, not in your settings`);
    if (BUILDER_LAUNCH_KEY.test(data.key)) {
      // What program runs on every start: kept for this computer only, and only a program that is on it. Written, it does
      // nothing until the director's own click confirms it, within ten minutes (doProfileRecord).
      if (data.key !== `builderLaunch:${computerId()}`) refuse('the launch command is kept for this computer only');
      if (data.value !== null) {
        const checked = checkLaunch(data.value);
        if (!checked.ok) refuse(checked.why);
      }
    }
    const event = makeEvent({ kind, data, now });
    const result = await writeEvent({ event, dir: profileDir(), now });
    await freshViews(() => writeProfileViews({ now }));
    return written({ event, result });
  }

  async function doProfileRecord({ event }) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) refuse('the record must be an event');
    if (event.kind !== 'confirmation') refuse('only a confirmation is recorded in your settings');
    if (typeof event.id !== 'string' || typeof event.at !== 'string' || !ISO_TIME.test(event.at)) refuse('the record is not a whole event');
    if (!verify(event, readEnrolled())) refuse('the record is not signed by an enrolled computer');
    if (event.sig.computer !== computerId() || event.computer !== computerId()) refuse('only this computer\'s own signed records are taken');
    const events = listEvents(profileDir(), { report: () => {} });
    if (events.some((e) => e.id === event.id)) refuse('your settings already hold an event with that id');
    const target = events.find((e) => e.id === event.data?.confirms);
    if (target?.kind !== 'setting' || eventHash(target) !== event.data?.confirmsHash) {
      refuse('the confirmation names something that is not one of your settings');
    }
    // The launch command decides what program runs on every start, so a click confirms it only while the card it was asked on is
    // fresh: a write left standing, or one a session made, is never confirmed by a click made long after.
    if (BUILDER_LAUNCH_KEY.test(target.data?.key ?? '')) {
      const asked = now().getTime() - Date.parse(target.at);
      if (!(asked <= CLICK_MS && asked >= -60 * 1000)) refuse(LAUNCH_OWN_CLICK);
    }
    const result = await writeEvent({ event, dir: profileDir(), now });
    await freshViews(() => writeProfileViews({ now }));
    return written({ event, result });
  }

  // The changed files and the configuration, in the mirror. One at a time per
  // project: the mirror and its refs are shared with pushes.
  function readChanges({ project, number, headSha, defaultBranch }, ctx) {
    return oneAtATime(`mirror:${project}`, async () => {
      const mirror = await mirrorFor(project, ctx);
      return changedPaths({
        mirror, host: recordOf(project).host, number, headSha, defaultBranch, run: keyedFor(ctx), read: [SETTINGS_FILE, ...ENGINE_FILES, CONFIG_FILE],
      });
    });
  }

  // Whether a pull request is a pins-only Wheelhouse release (design section 14.4, ruling R132): its
  // branch names the release's commit, its only change is the Wheelhouse marketplace's `ref` in the
  // project's settings, and Wheelhouse's repository, fetched over https into the helper's own
  // mirror, has that tag at that commit, on its default branch, with a release file saying it only
  // moves the pins and passed the lineage job. The helper's own finding, never the caller's.
  // Resolves with `{ matched: false }` for any other pull request, else `{ matched: true, ok, ref,
  // sha, why? }`; anything that can't be read is not pins-only.
  async function isPinsOnlyRelease({ pr, changes }, ctx) {
    const named = RELEASE_BRANCH.exec(typeof pr.headRef === 'string' ? pr.headRef : '');
    if (!named) return { matched: false };
    const sha = named[1];
    const change = changes === null ? null : pinsOnlyChange(changes.paths, changes.files?.[SETTINGS_FILE]);
    if (change === null) return { matched: true, ok: false, why: `it changes more than the Wheelhouse marketplace's ref in ${SETTINGS_FILE}` };
    const checked = await oneAtATime('wheelhouse-release', async () => {
      await lookOnce(ctx, path.join(wheelhouseHome(), 'lineage', 'wheelhouse.git'), 'HEAD', "Wheelhouse's release mirror");
      return checkRelease({
      ref: change.ref, sha, mirror: path.join(wheelhouseHome(), 'lineage', 'wheelhouse.git'), url: wheelhouseRepo, git: (args, options) => gitIn({}, HOST_MS, reachFor(wheelhouseRepo))('git', args, options),
      });
    });
    return checked.ok ? { matched: true, ok: true, ref: change.ref, sha } : { matched: true, ok: false, why: checked.why };
  }

  // Whether a pull request is the reviewed change of Wheelhouse's own update (update design, section 6.2): the state records
  // it as opened by the update, for a release and a commit, on the release's or the undo's branch; its only change is the
  // Wheelhouse marketplace's `ref`, to that release; and Wheelhouse's repository, read by the helper itself, has that tag at
  // that commit, on its default branch. Then, unless the release is pins-only (`pinsOnly`, which the review alone
  // admits), it is approved only by the director's signed answer to the card for that release at that commit.
  // Resolves { matched: false } for any other pull request, else { matched: true, ok, release, commit, approved, why? }.
  async function isUpdateChange({ project, headRef, changes, pinsOnly, views, enrolled }, ctx) {
    const found = updateProvenance({ recorded: views.provenance?.[headRef], headRef });
    if (!found.matched || !found.ok) return found;
    const change = changes === null ? null : pinsOnlyChange(changes.paths, changes.files?.[SETTINGS_FILE]);
    if (change === null || change.ref !== found.release) {
      return { ...found, ok: false, approved: false, why: `it changes more than the Wheelhouse marketplace's ref, to ${found.release}, in ${SETTINGS_FILE}` };
    }
    const mirror = path.join(wheelhouseHome(), 'lineage', 'wheelhouse.git');
    let fetched;
    try {
      fetched = await oneAtATime('wheelhouse-release', async () => {
        await lookOnce(ctx, mirror, 'HEAD', "Wheelhouse's release mirror");
        return fetchTag({ ref: found.release, run, mirror, url: wheelhouseRepo });
      });
    } catch (error) {
      if (error instanceof LookRefusal) throw error;
      fetched = { ok: false, why: RELEASE_WHY.fetch };
    }
    if (!fetched.ok) return { ...found, ok: false, approved: false, why: fetched.why };
    if (fetched.sha !== found.commit) return { ...found, ok: false, approved: false, why: RELEASE_WHY.commit };
    // The release the project is on is the one the change's base names; the answer must stand for that move.
    const previous = baseRefOf(changes.files?.[SETTINGS_FILE]?.base);
    const approved = pinsOnly || (previous !== null && releaseApproved({
      events: listEvents(stateDir(project), { report: () => {} }), previous, release: found.release, commit: found.commit, branch: headRef, enrolled,
    }));
    return { ...found, previous, approved };
  }

  // Whether the configuration git reads when the fenced runner `fenced` runs in `mirror` sets any
  // key matching `pattern`: 'none', 'some', or 'unreadable'.
  // With `withoutCall`, settings from the call's own environment (`command` scope, where the fence sets
  // `merge.verifySignatures`) are left out; every file scope, the worktree's included, is still read.
  async function configSets(fenced, mirror, pattern, withoutCall = false) {
    const listed = await fenced('git', ['config', ...(withoutCall ? ['--show-scope'] : []), '--name-only', '--get-regexp', pattern], { cwd: mirror, input: '' });
    if (listed.code === 1) return 'none';
    if (listed.code !== 0) return 'unreadable';
    const lines = listed.stdout.split('\n').filter((l) => l.trim() !== '' && !(withoutCall && l.startsWith('command\t')));
    return lines.length === 0 ? 'none' : 'some';
  }

  // Two branches merged in the mirror, to see whether they clash in text
  // (design section 12). Read-only toward the host, so STOP lets it through.
  // Both branches are fetched with the connection's key into fixed working
  // refs; `git merge-tree` then merges them with no checkout and no index.
  // Nothing from either branch can run:
  //   - git reads hooks from two places. Every call here sets core.hooksPath
  //     to the null file, which stops the hooks folder. A hook named in the
  //     configuration (hook.<name>.command) is not stopped by that, so the
  //     request is refused, before any ref is touched, when the configuration
  //     the fetch reads (the connection's) or the mirror's own sets any
  //     hook.* key.
  //   - The merge runs with no system or user configuration and no attributes
  //     from outside the mirror, and the request is refused when the mirror's
  //     own configuration sets any filter.* or merge.* key, so an attribute in
  //     a branch that names a filter or a merge driver finds nothing to run.
  // The working refs are dropped afterwards, whatever happened.
  const TEST_MERGE_REFS = ['refs/wheelhouse/tm/a', 'refs/wheelhouse/tm/b'];
  const CONFIG_REFUSED = {
    some: 'the git configuration names a hook, filter or merge driver, so nothing is merged',
    unreadable: 'the git configuration could not be read, so nothing is merged',
  };
  function doTestMerge({ project, a, b }, ctx) {
    if (!plainBranch(a) || !plainBranch(b)) refuse('the branch name is not valid');
    return oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, keyed }) => {
      const plain = (file, args, options = {}) => unkeyed(file, args, { ...options, env: { GIT_ATTR_NOSYSTEM: '1', ...options.env } });
      const local = (args) => plain('git', args, { cwd: mirror, input: '' });
      for (const said of [await configSets(keyed, mirror, '^hook\\.'), await configSets(plain, mirror, '^(filter|merge|hook)\\.', true)]) {
        if (said !== 'none') return { ok: false, refused: CONFIG_REFUSED[said] };
      }
      try {
        for (const ref of TEST_MERGE_REFS) await local([...NO_HOOKS, 'update-ref', '-d', ref]);
        const fetched = await keyed('git', [
          ...NO_HOOKS, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', REMOTE,
          `+refs/heads/${a}:${TEST_MERGE_REFS[0]}`, `+refs/heads/${b}:${TEST_MERGE_REFS[1]}`,
        ], { cwd: mirror, input: '' });
        if (fetched.code !== 0) return { ok: false, refused: 'fetching the branches failed' };
        const merged = await local([
          ...MERGE_ONLY, 'merge-tree', '--write-tree', '--name-only', '-z', '--no-messages', TEST_MERGE_REFS[0], TEST_MERGE_REFS[1],
        ]);
        if (merged.code !== 0 && merged.code !== 1) return { ok: false, refused: 'git could not merge the two branches' };
        const conflicts = merged.code === 0 ? [] : merged.stdout.split('\0').slice(1).filter((name) => name !== '');
        return { ok: true, clean: merged.code === 0, conflicts };
      } finally {
        for (const ref of TEST_MERGE_REFS) await local([...NO_HOOKS, 'update-ref', '-d', ref]);
      }
    }));
  }

  // The project's configuration as the default branch has it, from the mirror: never a
  // working copy an agent can edit. For the watcher, which holds no keys.
  async function doConfig({ project }, ctx) {
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    return oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ must }) => {
      await defaultHistory(must, defaultBranch);
      return { ok: true, config: await baseConfig(must) };
    }));
  }

  // What a pushed feature branch changed, read in the fetch mirror (no key, no session): the default branch's configuration, the
  // branch's head, its merge base with the default branch, the changed files and whether they are data work (a migration or
  // schema file, scripts/gate/guardrails.js dataModelPaths). Gives { ok, config, head, base, changes, dataWork, mirror } or
  // { ok: false, refused }.
  async function readChange({ project, branch }, ctx) {
    if (!plainBranch(branch) || !FEATURE_BRANCH.test(branch)) return { ok: false, refused: 'the branch must be a feature branch' };
    const configured = await doConfig({ project }, ctx);
    if (configured?.ok !== true) return { ok: false, refused: configured?.refused ?? 'the default branch\'s configuration could not be read' };
    const refreshed = await (refreshMirror ?? refreshFetchMirror)(project);
    if (refreshed?.ok === false) return { ok: false, refused: refreshed.refused };
    const mirror = fetchMirrorOf(project);
    const inFetchMirror = local(mirror);
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    if (!plainBranch(defaultBranch)) return { ok: false, refused: PUSH_REFUSALS.unknownDefault };
    const head = (await inFetchMirror([...NO_HOOKS, 'rev-parse', '--verify', '-q', `refs/heads/${branch}^{commit}`])).stdout.trim();
    if (!FULL_SHA.test(head)) return { ok: false, refused: 'the branch is not on the host yet' };
    const merged = await inFetchMirror([...NO_HOOKS, 'merge-base', `refs/heads/${defaultBranch}`, head]);
    const base = merged.stdout.trim();
    if (merged.code !== 0 || !FULL_SHA.test(base)) return { ok: false, refused: 'the branch shares no history with the default branch' };
    const listed = await inFetchMirror([...NO_HOOKS, 'diff', '--name-status', '-z', '--no-renames', '--no-ext-diff', base, head]);
    if (listed.code !== 0) return { ok: false, refused: 'the change could not be read' };
    const parts = listed.stdout.split('\0');
    const changes = [];
    for (let i = 0; i + 1 < parts.length; i += 2) changes.push({ status: parts[i], path: parts[i + 1] });
    const dataWork = dataModelPaths(changes.map((c) => c.path), configured.config).length > 0;
    return { ok: true, config: configured.config, head, base, changes, dataWork, mirror };
  }

  // The words that refuse a pull request for data work whose body has no data section, or null. The section is the proof note's
  // (scripts/proof/note.js), which gives the comparison or the reason there is none; a body without it can't have either.
  async function dataSectionMissing({ project, branch, body }, ctx) {
    let read;
    try {
      read = await readChange({ project, branch }, ctx);
    } catch {
      return null;
    }
    if (read?.ok !== true || read.dataWork !== true) return null;
    if (typeof body === 'string' && body.includes(`## ${DATA_HEADING}`)) return null;
    return `this change is data work (${dataModelPaths(read.changes.map((c) => c.path), read.config).slice(0, 3).join(', ')}), so its pull request needs the data before and after, or the reason there is none. Add "data": { "expect": ["<the tables it moves>"] } or "data": { "none": "<the reason>" } to report.md, and run open-pr again`;
  }

  // The last lines of a command's output, for the director to see why it failed: at most 10 lines and 600 characters, joined on
  // one line, with backticks neutralised. It goes into a pull request body, so any line the secret scan matches is hidden first.
  function failureTailOf(text) {
    const lines = tailOf(String(text ?? ''), 4000).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-10);
    const joined = lines.join(' | ').replace(/`/g, "'");
    return joined.length > 600 ? `…${joined.slice(-599)}` : joined;
  }

  // The data before and after of a pushed feature branch (design section 7 of the director's way of working): `{ cwd, branch }`.
  // Where the project names a read-only data command, it runs at the merge base and at the branch's head in the checks' own
  // sandbox on test data (data-route.js): holding the computer-wide check turn, with the project's own prepare step (the check's
  // settings) before each run and the command itself offline, run once, in a folder the runner's sweep keeps while it runs, and
  // ended by All stop. The real route runs only once the director's signed approval names that command and only where this
  // computer holds read-only access, which no code here sets up. Gives
  // { ok, dataWork, changes, ran, failed?, route?, before?, after?, why?, realRefused? }. Refused under STOP.
  async function doDataCheck({ project, branch, declared, gone }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    const read = await readChange({ project, branch }, ctx);
    if (read.ok !== true) return read;
    const { config, head, base, changes, dataWork, mirror } = read;
    if (config.dataCheck === undefined) return { ok: true, dataWork, changes, ran: false, why: 'this project names no data command' };
    // The command costs two prepares, two runs and the computer-wide turn: only for data work, or a report that says it has some.
    if (!dataWork && declared !== true) return { ok: true, dataWork, changes, ran: false, why: 'this change is not data work' };
    const work = `data-${branch}`;
    const named = checksSettings(config);
    const compared = await withDataRun({ project, work, stopped, abortOn: gone }, ({ signal }) => {
      const runTest = async (commit, command) => {
        const got = await check({
          project, commit, main: false, work, source: mirror, signal,
          settings: { testCommand: command, prepare: named.prepare, minutes: DATA_RUN_MINUTES, network: false, once: true },
        });
        // All stop ended it part way: that is a stop, not a failure of the command.
        if (signal.aborted || stopped()) throw Object.assign(new Error('stopped by All stop'), { stopped: true });
        if (got.result !== 'passed') {
          throw Object.assign(new Error(got.result === 'timed-out' ? 'it ran out of time' : `it ${got.result === 'could-not-run' ? 'could not run' : 'failed'}`), { tail: failureTailOf(got.tail) });
        }
        return parseSnapshot(got.tail);
      };
      // No read-only credential is set up by any code here, so the real route has no runner and is refused in plain words.
      // Before a `runReal` is ever given, the real route must run only approved code, pinned by a content hash of the command
      // and what it runs, with the network limited to the database. Until then it stays null.
      return dataComparison({ config, approvals: signedOf(project, 'data-route-approved'), runTest, runReal: null, base, head });
    });
    if (compared === null) return gone?.aborted ? { ok: false, refused: 'the request was dropped, so the data check was ended' } : STOP_REFUSAL;
    if (compared.stopped === true) return STOP_REFUSAL;
    return { ok: true, dataWork, changes, ...compared };
  }

  // git in the mirror with no key, no system or user configuration and no system attributes.
  const local = (mirror) => (args, options = {}) => unkeyed('git', args, {
    cwd: mirror, input: '', ...options, env: { GIT_ATTR_NOSYSTEM: '1', ...options.env },
  });

  // The checks /test-merge makes, for a merge or a diff in the mirror: no hook in the
  // configuration a keyed fetch reads, and no hook, filter, merge or diff driver in the
  // mirror's own. The refusal, or null.
  async function mirrorRefusal(mirror, keyed) {
    const plain = (file, args, options = {}) => unkeyed(file, args, { ...options, env: { GIT_ATTR_NOSYSTEM: '1', ...options.env } });
    for (const said of [await configSets(keyed, mirror, '^hook\\.'), await configSets(plain, mirror, '^(filter|merge|hook|diff)\\.', true)]) {
      if (said !== 'none') return CONFIG_REFUSED[said];
    }
    return null;
  }

  const prSource = (project, number) => (recordOf(project).host === 'gitlab' ? `refs/merge-requests/${number}/head` : `refs/pull/${number}/head`);

  // Fetches the pull request's head and the default branch into the mirror with the key, and
  // checks the head is the one the host reported. Throws otherwise.
  async function fetchPr({ mirror, keyed, git, number, headSha, defaultBranch, project }) {
    const prRef = `refs/wheelhouse/pr/${number}`;
    const fetched = await keyed('git', [
      ...NO_HOOKS, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', REMOTE,
      `+${prSource(project, number)}:${prRef}`, `+refs/heads/${defaultBranch}:${BASE_REF}`,
    ], { cwd: mirror, input: '' });
    if (fetched.code !== 0) throw new Error('fetching the pull request failed');
    const head = await git([...NO_HOOKS, 'rev-parse', '--verify', '--end-of-options', `${prRef}^{commit}`]);
    if (head.code !== 0 || head.stdout.trim() !== headSha) throw new Error('the fetched head is not the head the host reported');
    return prRef;
  }

  // The facts the gate's carry-over rule needs, read in the mirror (design section 12): whether
  // the default branch's head is an ancestor of the pull request's head, and, for each earlier
  // commit named in `from`, whether what was signed for it still holds for the head. It holds
  // when its patch-id (against its merge base with the default branch) is the head's, and every
  // commit after it on the head's first-parent line is a clean update merge. A commit of the
  // feature's own after it, or an update merge whose resolution changed code, needs the head
  // signed again. Read-only toward the host. Throws when the mirror cannot say.
  function carryFacts({ project, number, headSha, defaultBranch, from }, ctx) {
    if (!plainBranch(defaultBranch)) throw new Error('the default branch is not known');
    if (typeof headSha !== 'string' || !FULL_SHA.test(headSha)) throw new Error('the head commit is not known');
    return oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, keyed }) => {
      const git = local(mirror);
      const refusal = await mirrorRefusal(mirror, keyed);
      if (refusal) throw new Error(refusal);
      const prRef = `refs/wheelhouse/pr/${number}`;
      try {
        await fetchPr({ mirror, keyed, git, number, headSha, defaultBranch, project });
        const onTop = await git([...NO_HOOKS, 'merge-base', '--is-ancestor', BASE_REF, headSha]);
        if (onTop.code !== 0 && onTop.code !== 1) throw new Error('comparing the branch with the default branch failed');
        let headPatch = null;
        const holds = async (commit) => {
          if (typeof commit !== 'string' || !FULL_SHA.test(commit) || commit === headSha) return false;
          // The commits after `commit` on the head's first-parent line, newest first. Each must be a
          // clean update merge whose first parent is the one before it (the oldest's is `commit`)
          // and whose second parent is from the default branch.
          const after = await git([...NO_HOOKS, 'rev-list', '--first-parent', '--end-of-options', headSha, `^${commit}`, '--']);
          const line = after.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
          if (after.code !== 0 || line.length === 0) return false;
          for (const [i, c] of line.entries()) {
            if (!(await cleanUpdate({ git, commit: c, first: line[i + 1] ?? commit, base: BASE_REF }))) return false;
          }
          headPatch ??= await patchIdOf({ git, base: BASE_REF, head: headSha });
          return headPatch !== '' && (await patchIdOf({ git, base: BASE_REF, head: commit })) === headPatch;
        };
        const out = { upToDate: onTop.code === 0 };
        for (const [name, commit] of Object.entries(from)) out[name] = await holds(commit);
        const configHere = () => baseConfig(async (args, what) => {
          const answer = await git(args);
          if (answer.code !== 0) throw new Error(`${what} failed`);
          return answer.stdout;
        });
        return out;
      } finally {
        await git([...NO_HOOKS, 'update-ref', '-d', prRef]);
      }
    }));
  }

  // Set when the helper is closing: what runs in the background stops at its next step.
  let closing = false;

  // The preview of an open pull request's head, for the front desk's "Show me": its address, or
  // null when the pull request isn't open or the host has no successful deployment of its head.
  // Read-only, so STOP lets it through.
  async function doPreview({ project, number }, ctx) {
    if (!Number.isInteger(number) || number < 1) refuse('the pull request number must be a whole number from 1');
    const adapter = await ctx.adapter();
    const pr = await adapter.prState(number);
    if (pr?.state !== 'open' || typeof pr.headSha !== 'string' || !FULL_SHA.test(pr.headSha)) return { ok: true, url: null };
    const url = await adapter.previewUrl(pr.headSha);
    return { ok: true, url: typeof url === 'string' ? url : null };
  }

  // The review and the approval the gate weighs, and whether the branch is up to date. The review is
  // the latest signed record for this pull request, in the carried form when it names an earlier
  // commit and still holds for the head (carryFacts). The approval is the latest signed record as it
  // stands: one for an earlier commit never carries, so after an update the director is asked again.
  // Anything the mirror can't say leaves the branch unknown (null, which the gate refuses with its
  // own reason) and nothing carried. The one rule behind /merge and /pr/carried.
  // The approval the gate reads for a pull request: the latest verified one, or, where hook clicks are live and none names this head,
  // the click an agent's hook saw for it (the gate's hookClickApproves counts it, by its mode).
  function approvalFor(views, number, headSha) {
    const signed = latestFor(views.approvals, number);
    if (!hookClicks || signed?.data?.commit === headSha) return signed;
    return views.hookApprovals?.[headSha] ?? signed;
  }
  async function gateRecords({ project, number, headSha, views, adapter, withApproval = true }, ctx) {
    const review = latestFor(views.reviews, number);
    const approval = withApproval ? approvalFor(views, number, headSha) : null;
    const from = { review: reviewClear(review?.data) && review.data.commit !== headSha ? review.data.commit : null };
    let facts = { upToDate: null, review: false };
    try {
      const defaultBranch = await defaultBranchOf(project, adapter);
      facts = await carryFacts({ project, number, headSha, defaultBranch, from }, ctx);
    } catch (error) {
      if (error instanceof LookRefusal) throw error;
      /* not readable: not known whether it is up to date, and nothing carries */
    }
    return {
      upToDate: facts.upToDate === null ? null : facts.upToDate === true,
      review: facts.review === true ? { carried: true, record: review } : review,
      approval,
    };
  }

  // Whether the head of an open pull request counts as reviewed, by the gate's own rule, and
  // whether it is up to date: for the watcher, which holds no keys. `earlier` says a verified CLEAN
  // review of an earlier commit of this pull request is on record, so a head that is not reviewed
  // had one that did not carry over (ruling R119). Read-only, so STOP lets it through.
  async function doCarried({ project, number }, ctx) {
    if (!Number.isInteger(number) || number < 1) refuse('the pull request number must be a whole number from 1');
    const adapter = await ctx.adapter();
    const pr = await adapter.prState(number);
    if (pr?.state !== 'open') return { ok: false, refused: `pull request ${number} is not open` };
    const skipped = [];
    // As the merge gate counts them: this computer's own signatures alone.
    const views = buildViews(listEvents(stateDir(project), { report: () => {}, skipped }), ownKeyOnly(), { damaged: skipped, now });
    const reviews = views.reviews?.[String(number)] ?? {};
    const cleanEarlier = Object.values(reviews).filter((r) => reviewClear(r?.data) && r.data.commit !== pr.headSha);
    // With no CLEAN review as the latest, nothing counts and nothing can carry: the mirror is not
    // read, so the watcher's poll costs no fetch, and upToDate is not known (false).
    if (!reviewClear(latestFor(views.reviews, number)?.data)) return { ok: true, review: 'none', upToDate: false, earlier: cleanEarlier.length > 0 };
    const found = await gateRecords({ project, number, headSha: pr.headSha, views, adapter, withApproval: false }, ctx);
    const record = found.review?.carried === true ? found.review.record : found.review;
    const own = found.review?.data?.commit === pr.headSha && reviewClear(found.review?.data);
    const clean = found.review?.carried === true || own;
    return { ok: true, review: clean ? 'clean' : 'none', upToDate: found.upToDate === true, earlier: cleanEarlier.length > 0 };
  }

  // The work whose recorded worktree holds `folder`, from the state's feature records; null when none or more than one does.
  function workOfFolder(project, folder) {
    const latest = new Map();
    const events = listEvents(stateDir(project), { report: () => {} }).filter((e) => e.kind === 'feature').sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    for (const e of events) if (typeof e.data?.work === 'string' && typeof e.data.worktree === 'string') latest.set(e.data.work, e.data.worktree);
    const inside = (root) => {
      const rel = path.relative(root, folder);
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    };
    const here = [...latest].filter(([, root]) => path.isAbsolute(root) && inside(root)).map(([work]) => work);
    return here.length === 1 ? here[0] : null;
  }

  // Brings an open pull request's branch up to date with the default branch (design section 12):
  // in the mirror, `git merge-tree --write-tree` of the head and the default branch; when clean
  // and the head is behind, a merge commit of the two, pushed to the pull request's branch with
  // the connection's key through the push rules. A CI file arriving from the default branch is
  // not the branch's own change, since the rules compare with the merge base. Refused under STOP,
  // and for any pull request but a feature branch of this repository against the default branch.
  //
  // The merge commit is the same commit each time it is built from the same two parents: Wheelhouse
  // as author and committer, and both dates the later of the parents' committer dates (ruling R118).
  // So when the branch's own changes touch a CI file, the refusal names that commit (`ciPush`)
  // and keeps the pending entry its card needs; once the director clicks it, the next call builds
  // the same commit again and pushes it with their own sign-in, as /push does.
  async function doUpdateBranch({ project, number }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    if (!Number.isInteger(number) || number < 1) refuse('the pull request number must be a whole number from 1');
    if (bypassActive({ now })) return { ok: false, refused: BYPASS_PUSH };
    const adapter = await ctx.adapter();
    const pr = await adapter.prState(number);
    if (pr?.state !== 'open') return { ok: false, refused: `pull request ${number} is not open` };
    if (typeof pr.headSha !== 'string' || !FULL_SHA.test(pr.headSha)) refuse('the head commit is not known');
    const defaultBranch = await defaultBranchOf(project, adapter);
    if (pr.baseRef !== defaultBranch) return { ok: false, refused: UPDATE_REFUSALS.base };
    const spelled = checkRefspec(pr.headRef, defaultBranch);
    if (!spelled.allowed) return { ok: false, refused: spelled.refused };
    const { branch } = spelled;
    if (branch === STATE_BRANCH || branch === LOCK_BRANCH) return { ok: false, refused: PUSH_REFUSALS.ownRequests };
    if (!FEATURE_BRANCH.test(branch)) return { ok: false, refused: UPDATE_REFUSALS.branch };
    if (!(await lockHeld(project, ctx))) return { ok: false, refused: LOCK_REASON };
    const made = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, keyed }) => {
      const git = local(mirror);
      const refusal = await mirrorRefusal(mirror, keyed);
      if (refusal) return { refused: refusal };
      const prRef = `refs/wheelhouse/pr/${number}`;
      try {
        await fetchPr({ mirror, keyed, git, number, headSha: pr.headSha, defaultBranch, project });
        // A fork's pull request names a branch of the fork: the push would land on this
        // repository's branch of the same name. Only a head that is that branch is brought up to date.
        const listed = await keyed('git', [...NO_HOOKS, 'ls-remote', '--heads', REMOTE, `refs/heads/${branch}`], { cwd: mirror, input: '' });
        if (listed.code !== 0) throw new Error('reading the branch on the host failed');
        if (listed.stdout.trim().split(/\s+/)[0] !== pr.headSha) return { refused: UPDATE_REFUSALS.fork };
        const onTop = await git([...NO_HOOKS, 'merge-base', '--is-ancestor', BASE_REF, pr.headSha]);
        if (onTop.code === 0) return { current: true };
        if (onTop.code !== 1) throw new Error('comparing the branch with the default branch failed');
        const merged = await git([...MERGE_ONLY, 'merge-tree', '--write-tree', '--name-only', '-z', '--no-messages', pr.headSha, BASE_REF]);
        if (merged.code === 1) return { conflicts: merged.stdout.split('\0').slice(1).filter((name) => name !== '') };
        if (merged.code !== 0) throw new Error('git could not merge the default branch in');
        const tree = merged.stdout.split('\0')[0].trim();
        const base = (await git([...NO_HOOKS, 'rev-parse', '--verify', `${BASE_REF}^{commit}`])).stdout.trim();
        const commit = await mergeCommit(git, tree, pr.headSha, base, `Merge ${defaultBranch} into ${branch}`);
        const kept = await git([...NO_HOOKS, 'update-ref', `refs/heads/${branch}`, commit]);
        if (kept.code !== 0) throw new Error('keeping the merge commit failed');
        return { commit, mirror };
      } finally {
        await git([...NO_HOOKS, 'update-ref', '-d', prRef]);
      }
    }));
    if (made.refused) return { ok: false, refused: made.refused };
    if (made.conflicts) return { ok: false, refused: 'the branch conflicts with the default branch', conflicts: made.conflicts };
    if (made.current) return { ok: true, updated: false, head: pr.headSha };
    try {
      const pushed = await pushFrom({ project, branch, source: made.mirror, root: made.mirror, own: true, refspec: branch, defaultBranch, ciGuard: true }, ctx);
      if (pushed.rejected) return { ok: false, refused: 'the branch moved on the host while it was being brought up to date' };
      if (!pushed.ok && pushed.refused === PUSH_REFUSALS.ciFile) {
        // The card for this exact commit, which the next call builds again.
        writePending(project, { branch, sha: made.commit, at: now().toISOString() });
        return { ok: false, refused: pushed.refused, ciPush: { branch, sha: made.commit } };
      }
      if (!pushed.ok) return pushed;
    } finally {
      await oneAtATime(`mirror:${project}`, () => unkeyed('git', ['update-ref', '-d', `refs/heads/${branch}`], { cwd: made.mirror }));
    }
    return { ok: true, updated: true, head: made.commit };
  }

  // A merge commit the helper makes in the mirror, of `tree`, with `first` and `second` as its
  // parents: Wheelhouse as author and committer, and both dates the later of the parents'
  // committer dates, so the same two parents always give the same commit (ruling R118). Its id.
  async function mergeCommit(git, tree, first, second, message) {
    const dated = await git([...NO_HOOKS, 'log', '--no-walk', '--format=%ct', first, second]);
    const seconds = dated.stdout.split('\n').filter((l) => /^\d+$/.test(l.trim())).map(Number);
    if (dated.code !== 0 || seconds.length !== 2) throw new Error('reading the commits\' dates failed');
    const at = `${Math.max(...seconds)} +0000`;
    const commit = await git([...NO_HOOKS, 'commit-tree', '--no-gpg-sign', tree, '-p', first, '-p', second, '-m', message], {
      env: { ...WHEELHOUSE_AUTHOR, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at },
    });
    if (commit.code !== 0 || !FULL_SHA.test(commit.stdout.trim())) throw new Error('making the merge commit failed');
    return commit.stdout.trim();
  }

  // The update's own merge (update design, section 21): the helper merges the reviewed change it opened, in the same run, straight
  // after the director's approval, and no review stands between. What lets it is read here, never taken from the caller: the
  // director's signed click on the Update card for the plan on record, the signed card answer for a release that is not pins-only,
  // the journal's own record of the checks and the change, and the change itself, which must be exactly the update's edit of the
  // one settings file (decideMerge). A mismatch merges nothing and says so; a hold merges nothing yet; a host that refuses (a
  // protected branch, a required check) leaves the change open for the usual way. The folder's settings file must hold no change
  // of the director's before anything merges, and the folder is then brought up beside whatever else they have uncommitted.
  async function doMergeRelease(body, ctx) {
    try {
      return await mergeReleaseAnswer(body, ctx);
    } finally {
      if (typeof body?.project === 'string') {
        await oneAtATime(`mirror:${body.project}`, () => dropRequestRefs(body.project, ctx));
        tidyAfterAnswer(body.project, ctx);
      }
    }
  }

  async function mergeReleaseAnswer(body, ctx) {
    if (stopped()) return STOP_REFUSAL;
    const { project, number, release, commit } = body;
    const put = body.put === 'undo' ? 'undo' : 'release';
    if (!Number.isInteger(number) || number < 1) refuse('the change number must be a whole number from 1');
    if (typeof commit !== 'string' || !FULL_SHA.test(commit)) refuse('the release\'s commit must be written in full');
    if (typeof release !== 'string' || !RELEASE_TAG.test(release)) refuse('the release must be named by a plain tag');
    const mismatch = (why) => ({ ok: false, kind: 'mismatch', refused: why });
    const held = (why) => ({ ok: false, kind: 'held', refused: why });
    await lookAtState(ctx, project);
    await lookAtMirror(ctx, project);
    const adapter = await ctx.adapter();
    const pr = await adapter.prState(number);
    const defaultBranch = await defaultBranchOf(project, adapter);
    let changes = null;
    try {
      if (pr?.state === 'open') changes = await readChanges({ project, number, headSha: pr.headSha, defaultBranch }, ctx);
    } catch (error) {
      if (error instanceof LookRefusal) throw error;
      return mismatch('the change could not be read');
    }
    await oneAtATime(`state:${project}`, () => ensureStateClone(project, ctx));
    const enrolled = ownKeyOnly();
    const skipped = [];
    const views = buildViews(listEvents(stateDir(project), { report: () => {}, skipped }), enrolled, { damaged: skipped, now });
    if (skipped.length > 0) return held(STATE_DAMAGED);
    let pins = { ok: false };
    let update = { matched: false };
    if (changes !== null) {
      try {
        pins = await isPinsOnlyRelease({ pr, changes }, ctx);
        update = await isUpdateChange({ project, headRef: pr.headRef, changes, pinsOnly: pins.ok === true, views, enrolled }, ctx);
      } catch (error) {
        if (error instanceof LookRefusal) throw error;
        return mismatch('it could not be checked');
      }
    }
    const journal = openJournal(project);
    let stored = null;
    try { stored = JSON.parse(fs.readFileSync(path.join(journal.folder, 'plan.json'), 'utf8')); } catch { /* none */ }
    const decided = decideMerge({
      stored,
      clicked: stored?.plan ? clickedByDefault({ project, stored, label: 'Update' }) : false,
      journal: journal.read(), number, put, release, commit, pr, defaultBranch, changes, update, pinsOnly: pins.ok === true,
    });
    if (!decided.ok) return decided.kind === 'mismatch' ? mismatch(decided.why) : held(decided.why);
    if (stopped()) return STOP_REFUSAL;
    const record = recordOf(project);
    const git = gitRoute({ run });
    const why = await folderTakes({ folder: record.folder, branch: defaultBranch, file: SETTINGS_FILE, git }).catch(() => 'The project\'s folder could not be read, so the update waits.');
    if (why !== null) return held(why);
    const merged = await adapter.merge({ number, sha: pr.headSha });
    if (merged?.unreachable === true) awayLog.set(project, gitlabBaseOf(record));
    else if (merged?.merged === true) awayLog.clear(project);
    if (merged?.merged !== true) return held(merged?.reason || 'the host did not merge the change');
    let from = null;
    if (record.host === 'local') {
      await afterLocalMerge(project, number, merged.commit);
    } else {
      await (refreshMirror ?? refreshFetchMirror)(project).catch(() => {});
      from = { dir: fetchMirrorOf(project), remote: 'origin' };
    }
    const up = await bringFolderUpBesideOwn({ project, folder: record.folder, branch: defaultBranch, file: SETTINGS_FILE, git, ...(from === null ? {} : { from }) }).catch(() => ({ line: 'The project\'s folder could not be brought up to date.' }));
    return { ok: true, merged: true, sha: pr.headSha, ...(up.line === undefined ? {} : { folderLine: up.line }) };
  }

  // `fixCall` only from the fix-main lane's merge route, inside the helper (engineRun's `merge`): /merge never gives it.
  async function doMerge(body, ctx, { fixCall = null } = {}) {
    try {
      return await mergeAnswer(body, ctx, { fixCall });
    } finally {
      if (typeof body?.project === 'string') {
        await oneAtATime(`mirror:${body.project}`, () => dropRequestRefs(body.project, ctx));
        tidyAfterAnswer(body.project, ctx);
      }
    }
  }

  async function mergeAnswer(body, ctx, { fixCall = null } = {}) {
    const { project, number } = body;
    if (!Number.isInteger(number) || number < 1) refuse('the pull request number must be a whole number from 1');
    // The private record and the mirror are looked at before any git runs in either; a refusal answers here.
    await lookAtState(ctx, project);
    await lookAtMirror(ctx, project);
    const adapter = await ctx.adapter();
    const pr = await adapter.prState(number);
    if (pr?.state !== 'open') {
      return { ok: false, refused: `pull request ${number} is not open`, reasons: [`pull request ${number} is not open`], guardrailPaths: [], criticalAreas: [] };
    }
    const headSha = pr.headSha;
    // The restore pull request of the runbook's step 3 needs no review, and under STOP it is the
    // only merge that goes on (Rulings 42 and 47). When it is named like one but a check fails,
    // the answer says which.
    let restoreCheck = { matched: false };
    try {
      restoreCheck = await isRestoreMerge({ project, number, pr }, ctx);
    } catch (error) {
      if (error instanceof LookRefusal) throw error;
      restoreCheck = { matched: RESTORE_BRANCH.test(typeof pr.headRef === 'string' ? pr.headRef : ''), ok: false, why: 'it could not be checked' };
    }
    const restore = restoreCheck.ok === true;
    // The helper works out the guardrail and approval conditions from the
    // changed files; the caller may only raise them. If the files can't be
    // read, the change counts as touching the guardrails.
    let classified = { touchesGuardrails: true, guardrailPaths: [], criticalAreas: [] };
    let readable = true;
    let changes = null;
    // What the change itself shows (design section 8 of the director's way of working): read here from its files and text, never from
    // the caller. What can't be read is unsure, and a director-level reading that can't be made is unknown (null): both wait.
    let visibility = { visible: false, unsure: true, reasons: ['the changed files could not be read'] };
    let directorLevel = null;
    try {
      const defaultBranch = await defaultBranchOf(project, adapter);
      changes = await readChanges({ project, number, headSha, defaultBranch }, ctx);
      classified = classifyChange({ paths: changes.paths, config: changes.config });
      visibility = visibleFromChange({ paths: changes.paths, diff: changes.diff, files: changes.files, config: changes.config });
      try {
        directorLevel = classifyDiff({
          paths: changes.paths, config: changes.config,
          read: (file, side) => {
            const kept = changes.files?.[file];
            if (kept === undefined) throw new Error('the file was not read');
            return kept[side];
          },
        }).directorLevel;
      } catch {
        directorLevel = null;
      }
    } catch (error) {
      if (error instanceof LookRefusal) throw error;
      readable = false;
    }
    // A pins-only Wheelhouse release needs the review but not the director's approval: it lowers
    // that one condition and nothing else (design section 14.4).
    let releaseCheck = { matched: false };
    if (readable && !restore) {
      try {
        releaseCheck = await isPinsOnlyRelease({ pr, changes }, ctx);
      } catch (error) {
        if (error instanceof LookRefusal) throw error;
        releaseCheck = { matched: true, ok: false, why: 'it could not be checked' };
      }
    }
    const pinsOnly = releaseCheck.ok === true;
    // The switch to the new engine's own pull request (part 3f): the helper wrote every byte of it, so it has no review
    // and no provenance to check. It touches .archon/, a guardrail, so the director's approval stands in for the
    // guardrail condition, as for a restore. Only for one aimed at the default branch, whose policy names the very account
    // the helper posts as: its approval card would not say that the policy trusts another.
    let switching = false;
    const switchCheck = readable && !restore ? switchChange({ headRef: pr.headRef, paths: changes.paths, files: changes.files }) : { matched: false };
    if (switchCheck.ok === true) {
      try {
        switching = pr.baseRef === await defaultBranchOf(project, adapter) && switchCheck.login === await adapter.login();
      } catch (error) {
        if (error instanceof LookRefusal) throw error;
        switching = false;
      }
    }
    // The compaction window's own pull request: every byte is the helper's, a single key of the settings file changed to the
    // value the director signed, so it has no review and no provenance to check. The file is a guardrail, so the director's
    // approval stands in for the guardrail condition, as for the switch.
    let compacting = false;
    let compactCheck = { matched: false };
    if (readable && !restore && COMPACT_BRANCH.test(typeof pr.headRef === 'string' ? pr.headRef : '')) {
      await oneAtATime(`state:${project}`, () => ensureStateClone(project, ctx));
      const own = buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { damaged: [], now });
      const chosen = chosenWindow(own.settings, { now: now() });
      compactCheck = compactChange({ headRef: pr.headRef, paths: changes.paths, files: changes.files, value: chosen });
      if (compactCheck.ok === true) {
        try {
          compacting = pr.baseRef === await defaultBranchOf(project, adapter);
        } catch (error) {
          if (error instanceof LookRefusal) throw error;
        }
      }
    }
    // The helper's own change naming the found command (spec 4.2), which it compares with what the record keeps: every byte
    // is the helper's, so it needs no review, no provenance and no approval. It needs its check like any other.
    const commandCheck = readable && !restore ? commandChange({ headRef: pr.headRef, paths: changes.paths, files: changes.files, found: keptCommand(signedOf(project, 'checks-found').map((e) => e.data)) }) : { matched: false };
    let keeping = false;
    if (commandCheck.ok === true) {
      try {
        keeping = pr.baseRef === await defaultBranchOf(project, adapter);
      } catch (error) {
        if (error instanceof LookRefusal) throw error;
      }
    }
    // The day's decision records the helper made itself (design section 6.6 of the director's way of working): the branch is
    // the helper's own, the head is the very commit it made and kept, and the change touches docs/decisions/ and nothing else.
    // Every byte is the helper's, so there is no review and no provenance to check. It needs its check like any other.
    let batching = false;
    if (readable && !restore && BATCH_BRANCH.test(typeof pr.headRef === 'string' ? pr.headRef : '')) {
      const kept = readBatches(project).open;
      try {
        batching = kept !== null && kept.pr === number && kept.head === headSha && decisionsOnly(changes.paths)
          && pr.baseRef === await defaultBranchOf(project, adapter);
      } catch (error) {
        if (error instanceof LookRefusal) throw error;
      }
    }
    // The helper's own revert that takes a merge back out (scripts/host/undo.js): the branch names the merge and the revert's commit,
    // the head is the very commit the helper made and kept, and the base is the default branch. Every byte is the helper's, so there
    // is no review and no provenance to check; the director's approval of it is what it needs, and every other condition stands.
    let undoing = false;
    if (readable && !restore && UNDO_BRANCH.test(typeof pr.headRef === 'string' ? pr.headRef : '')) {
      const keptUndo = readUndos(project).find((u) => u.pr === number && u.head === headSha && u.branch === pr.headRef);
      try {
        undoing = keptUndo !== undefined && pr.baseRef === await defaultBranchOf(project, adapter);
      } catch (error) {
        if (error instanceof LookRefusal) throw error;
      }
    }
    // A restore is a release that passed review before; the director's approval stands in for it.
    const touchesGuardrails = (!restore && !pinsOnly && !switching && !compacting && classified.touchesGuardrails) || body.touchesGuardrails === true;
    const found = { guardrailPaths: classified.guardrailPaths, criticalAreas: classified.criticalAreas };
    const release = pinsOnly ? { release: { kind: 'pins-only', ref: releaseCheck.ref, sha: releaseCheck.sha } } : {};
    let ci = await adapter.ciState(headSha);
    // The private record is read here, as it stands: it has no remote to bring it up to date from
    // (design section 24.3 item 1). Only this computer's own signed clicks count, checked against its
    // own key, so a record another computer signed, or one committed to main, counts for nothing.
    const stateReasons = [];
    // Opened first, so v0.1.x's records are in it before the gate reads it (design section 24.5).
    await oneAtATime(`state:${project}`, () => ensureStateClone(project, ctx));
    const skipped = [];
    const enrolled = ownKeyOnly();
    const views = buildViews(listEvents(stateDir(project), { report: () => {}, skipped }), enrolled, { damaged: skipped, now });
    // A damaged event is dropped from the views, and a dropped incident or approval of work reads as
    // nothing to do, so with any damage only a restore goes on (Ruling 114). A reply-code clash is
    // listed with the damage but hides neither, so it doesn't count.
    const clashes = new Set(views.codeClashes);
    if (views.damaged.some((d) => !clashes.has(d)) && !restore) stateReasons.push(STATE_DAMAGED);
    // Work shown first needs the director's approval of the pull request. When the changed files
    // couldn't be read, the change already counts as touching the guardrails.
    const shownFirst = readable && shownFirstNeeded({ views, headRef: pr.headRef, paths: changes.paths, config: changes.config });
    const guarded = touchesGuardrails && !keeping;
    // On a project in git alone a merge by this route answers to the queue's rows too: the sweep is the only other way in.
    if (movingHome(project)) stateReasons.push(MOVING_LINE);
    const queueRows = recordOf(project).host === 'local' && !fixCall && !keeping && !restore;
    const queueApproval = queueRows && readable && needsApprovalOf({ paths: changes.paths, config: changes.config });
    const approvalRequired = body.approvalRequired === true || guarded || restore || switching || compacting || shownFirst || queueApproval || undoing;
    // The update's own reviewed change (update design, section 6.2): found here from the state and Wheelhouse's repository,
    // never from the caller. Its provenance is the update's, not a session's; and a release that is not pins-only is
    // approved by the director's card for that release at that commit alone, which no approval of the head stands in for.
    let updateCheck = { matched: false };
    if (readable && !restore) {
      try {
        updateCheck = await isUpdateChange({ project, headRef: pr.headRef, changes, pinsOnly, views, enrolled }, ctx);
      } catch (error) {
        if (error instanceof LookRefusal) throw error;
        updateCheck = { matched: true, ok: false, why: 'it could not be checked' };
      }
    }
    const byRelease = updateCheck.matched && updateCheck.ok && !pinsOnly;
    // Whether intake marked the work visible, as the signed record holds it (a work record that doesn't say `false` counts as
    // visible); and whether the change is one of the helper's own, verified ones, which are not judged by what they show.
    const intakeWork = FEATURE_BRANCH.exec(typeof pr.headRef === 'string' ? pr.headRef : '')?.[1];
    const intakeEntry = intakeWork !== undefined && Object.hasOwn(views.work ?? {}, intakeWork) ? views.work[intakeWork] : undefined;
    // The mark only goes up: a `true` anywhere in the work's records is final, and a mark that is missing is not a lowered one.
    const intakeMark = intakeEntry?.everVisible === true ? true : intakeEntry?.work?.data?.visible;
    // Work in the feature lane that has flag files is behind a switch until a pull request changes one of them (as shownFirstNeeded
    // reads it): its other slices show users nothing yet, so intake's mark waits only for the switch-on.
    const behindSwitch = intakeWork !== undefined && views.work?.[intakeWork]?.work?.data?.lane === 'feature' && changes !== null
      && changes.config.flagFiles.length > 0 && !changes.paths.some((file) => changes.config.flagFiles.some((p) => matchGlob(p, file, { ignoreCase: true })));
    // Only a record that says `false` and has never said `true` lowers it, and only on a branch that belongs to the work: any other
    // branch (not one of the helper's own verified changes, which `ownChange` and `batching` cover) counts as visible.
    const intakeVisible = intakeWork === undefined || (intakeMark !== false && !behindSwitch);
    const ownChange = restore || switching || compacting || keeping || pinsOnly || updateCheck.matched || undoing;
    const internalByChange = visibility.visible === false && visibility.unsure === false && Array.isArray(directorLevel) && directorLevel.length === 0 && !intakeVisible;
    // Anything the change shows, can't be judged on, or sets at the director's level asks for the director's approval; the caller
    // never lowers it.
    const approvalByChange = !ownChange && !batching && !internalByChange;
    const holdsLock = await lockHeld(project, ctx);
    const { upToDate, review, approval } = await gateRecords({ project, number, headSha, views, adapter }, ctx);
    // The director's decisions on this work come first (design section 6.4): a merge never goes ahead past one still open, one
    // answered otherwise than the recommendation the piece was built on until the rework is marked applied, or an answer no newer
    // version carries. The gate gives the refusal; the pull request is also marked as waiting on the host.
    const holdWork = FEATURE_BRANCH.exec(typeof pr.headRef === 'string' ? pr.headRef : '')?.[1];
    const handled = readHandled(handledDir(project), questionsOf(views, holdWork).map((q) => q.id));
    const waitingDecisions = restore || fixCall ? [] : decisionsHolding(project, views, holdWork, review);
    // The answers the session said needed no change, which the merge went ahead on: said again where the merge is told.
    const noChangeIds = questionsOf(views, holdWork).filter((q) => q.answered && handled[q.id] === q.at).map((q) => q.id);
    if (!restore && !fixCall && holdWork !== undefined) {
      const posted = await markDecisionStatus({ project, adapter, sha: headSha, work: holdWork, views, waiting: waitingDecisions });
      // Clearing the status is what lets the host's own reading of the head pass: read it again.
      if (posted?.state === 'success') ci = await adapter.ciState(headSha);
    }
    // Where a project's checks run here, a fix passes the condition the broker asks of every other merge.
    let checkWaiting = false;
    // Where the project's checks run here, the signed check is what the gate asks, whatever a pipeline or status on the host says.
    if (fixCall || keeping || ['local', 'github', 'gitlab'].includes(recordOf(project).host)) {
      const permit = await checkPermit(project, headSha, ctx);
      // The facts are read with the merge's own context, so a restore after a key cut reads them with the director's sign-in
      // and is held to the checks like any merge; facts that still can't be read refuse it.
      if (permit.checksHere === true && permit.unread === true) {
        // Fails closed: the host's own CI never stands in for a check that may be owed on this computer.
        stateReasons.push(`there is no passing check on this computer of ${headSha.slice(0, 7)} that can be read just now (where the checks run couldn't be read), so try the merge again in a moment`);
        checkWaiting = true;
      } else if (permit.checksHere === true && !checkCounts(permit.check, headSha, permit.digest, enrolled, { notCounting: permit.notCounting })) {
        stateReasons.push(`there is no passing check on this computer of ${headSha.slice(0, 7)}`);
        checkWaiting = !['failed', 'timed-out'].includes(permit.check?.data?.result);
      } else if (permit.checksHere === true && ci?.state !== 'success') {
        // The record stands and its report hasn't reached the host yet.
        checkWaiting = true;
      }
    }
    if (queueRows && (await adapter.ciState(await adapter.branchHead(await defaultBranchOf(project, adapter)))).state !== 'success') {
      stateReasons.push('the main version\'s own check hasn\'t passed yet');
    }
    // Whether the work merges by itself, from what the helper read: the same facts that decided the approval above.
    const needsApproval = approvalRequired || approvalByChange;
    const selfMerge = selfMergeDecision({
      checksGreen: headSha !== '' && ci?.sha === headSha && ci?.state === 'success',
      reviewClean: headSha !== '' && reviewCounts(review, headSha, enrolled),
      visible: visibility.visible,
      unsure: visibility.unsure,
      directorLevel,
      decisionsOpen: restore || fixCall ? false : waitingDecisions.length > 0,
      intakeVisible,
      guardrails: guarded,
      ...(byRelease || pinsOnly ? { release: { release: 'release', commit: headSha } } : {}),
      batch: batching,
      changedPaths: readable ? changes.paths : [],
    });
    const mergesItself = selfMerge.allow && !ownChange && (selfMerge.case === 'batch' || !needsApproval);
    // STOP and bypass are read last, just before the decision, so one set during the
    // fetches above is seen. The caller may only raise them.
    const decision = gateDecision({
      stop: (stopped() && !restore) || body.stop === true,
      bypass: bypassActive({ now }) || body.bypass === true,
      holdsLock,
      headSha,
      ci,
      // Every merge needs a review; the caller may only add the approval and guardrail conditions.
      reviewRequired: !restore && !switching && !compacting && !keeping && !batching && !undoing,
      // Only the helper's own, verified decision-records change lowers the approval condition (decisionsOnly in the gate).
      ...(batching ? { batch: true, changedPaths: changes.paths } : {}),
      approvalRequired: needsApproval,
      touchesGuardrails: guarded,
      review,
      approval,
      ...(restore || fixCall ? {} : { decisions: { work: holdWork ?? '', waiting: waitingDecisions } }),
      ...(byRelease ? { release: { previous: updateCheck.previous, release: updateCheck.release, commit: updateCheck.commit, approved: updateCheck.approved === true } } : {}),
      enrolled,
      upToDate,
      incident: incidentFor(views, number, { fix: fixCall ? fixOfRun({ views, opened: engineRun.openedOf(project, number), call: fixCall, headSha }) : null }),
      // What /pr/open recorded built the pull request's branch, from the signed state, against this
      // Wheelhouse's own manifest (a pull request opened before that record names it in its body). A
      // verified restore has none: it puts back a release that merged before (Ruling 105).
      provenance: restore || switching || compacting || keeping || batching || undoing ? { ok: true }
        : updateCheck.matched ? (updateCheck.ok ? { ok: true } : { ok: false, why: updateCheck.why })
          : checkProvenance({ recorded: views.provenance?.[pr.headRef], body: pr.body, root: pluginRoot }),
    });
    if (!decision.allow || stateReasons.length > 0) {
      const said = restoreCheck.matched && !restore ? [`restore pull request: ${restoreCheck.why}`] : [];
      const reasons = [...said, ...stateReasons, ...(readable ? decision.reasons : [...decision.reasons, UNREADABLE_CHANGES])];
      // Why a release pull request needs the director's approval goes in its own field, not the
      // reasons: it is why the approval is needed, not another condition unmet, so a release
      // lacking only the approval still waits for the click (rulings R117, R148).
      const releaseLine = releaseCheck.matched && !pinsOnly ? `release pull request, so it needs the director's approval: ${releaseCheck.why}` : null;
      // What the director's click can supply, by name, so the foreman can wait for that click
      // rather than ask (ruling R117). The reasons still list every condition that failed.
      const needs = decision.approvalMissing !== true ? {}
        : byRelease ? { needs: { releaseApproval: { previous: updateCheck.previous, release: updateCheck.release, commit: updateCheck.commit } } } : { needs: { approval: { pr: number, commit: headSha } } };
      return {
        ok: false,
        refused: [...(releaseLine === null ? [] : [releaseLine]), ...reasons].join('; '),
        reasons,
        ...(releaseLine === null ? {} : { releaseApproval: releaseLine }),
        ...needs,
        ...(decision.hold === undefined ? {} : { hold: decision.hold }),
        ...(checkWaiting ? { waiting: true } : {}),
        // Work that waits for the director because of what the change shows goes with its proof note, the pull request's body.
        ...(decision.approvalMissing === true && approvalByChange && typeof pr.body === 'string' ? { proof: pr.body.slice(0, 20000) } : {}),
        ...found,
        ...release,
      };
    }
    if (stopped() && !restore) {
      const reasons = [...(restoreCheck.matched ? [`restore pull request: ${restoreCheck.why}`] : []), 'All stop is on'];
      return { ok: false, refused: reasons.join('; '), reasons, ...found };
    }
    const merged = await adapter.merge({ number, sha: headSha });
    if (merged?.unreachable === true) awayLog.set(project, gitlabBaseOf(recordOf(project)));
    else if (merged?.merged === true) awayLog.clear(project);
    // The front desk adds the briefing line for a pins-only release.
    if (merged?.merged === true) {
      if (recordOf(project).host === 'local') await afterLocalMerge(project, number, merged.commit);
      // Kept for the digest. The merge has happened, so a failure to write the note is not the merge's failure.
      if (mergesItself) {
        await engineWrite(project, 'self-merged', {
          pr: number, commit: headSha, reason: selfMerge.case === 'batch' ? 'decision-records' : 'internal',
          ...(holdWork === undefined ? {} : { work: holdWork }),
          ...(typeof pr.title === 'string' && pr.title !== '' ? { title: pr.title.slice(0, 200) } : {}),
          paths: changes.paths.length,
        }).catch(() => {});
      }
      return { ok: true, merged: true, sha: headSha, ...found, ...(noChangeIds.length > 0 ? { answeredNoChange: noChangeIds } : {}), ...(pinsOnly ? { ...release, briefing: briefingLine(releaseCheck.ref) } : {}) };
    }
    // On GitLab a project with real users is merged by Maintainers only, which refuses this key; the
    // adapter's plain refusal is given its reason and what to do.
    const reason = merged?.reason === NOT_ALLOWED_TO_MERGE && recordOf(project).host === 'gitlab' ? GITLAB_MAINTAINERS_ONLY : merged?.reason;
    return { ok: false, refused: reason || 'the host did not merge the pull request', ...found };
  }

  // Records a CI push the director may be asked about, one entry per branch,
  // for the hook that turns a click into a full commit. Written whole.
  function writePending(project, entry) {
    const file = path.join(stateDir(project), '..', 'ci-pending.json');
    let pending = {};
    try {
      const read = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (read && typeof read === 'object' && !Array.isArray(read)) pending = read;
    } catch { /* none yet, or unreadable: start again */ }
    pending[entry.branch] = entry;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temp, `${JSON.stringify(pending, null, 2)}\n`);
      fs.renameSync(temp, file);
    } catch (error) {
      fs.rmSync(temp, { force: true });
      throw error;
    }
  }


  // --- the switch to the new engine, for a project set up before it (part 3f) ---
  // Once the director confirmed the switch (the `engine` setting is Archon) and while the engine can't yet build the
  // project, each call takes the next step: the policy on the default branch already, so only the project's fetch-mirror
  // rule is left; else a pull request adding the engine's files, made here; else that pull request merged through the
  // gate, once the director approved it. The engine is on from the rule (engineReady). The switch's own record, beside
  // the project's engine records, keeps its pull request: { pr, head, base, closed? }, `closed` once the helper closed
  // it itself to make the switch again on a newer default branch.
  const switchFile = (project) => path.join(engineDirOf(stateDir(project)), 'switch.json');
  function readSwitch(project) {
    try {
      const kept = JSON.parse(fs.readFileSync(switchFile(project), 'utf8'));
      return Number.isInteger(kept?.pr) && kept.pr > 0 && FULL_SHA.test(kept?.head ?? '') && FULL_SHA.test(kept?.base ?? '') ? kept : null;
    } catch {
      return null;
    }
  }
  function writeWhole(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
      fs.renameSync(temp, file);
    } catch (error) {
      fs.rmSync(temp, { force: true });
      throw error;
    }
  }
  // The project's fetch-mirror rule in the engine folder's list, as setup's step 7 writes it for a new setup. Only an
  // https address can be read from the mirror.
  function writeMirrorRule(project) {
    const url = mirrorAddress(recordOf(project));
    if (typeof url !== 'string' || !/^https:\/\/\S+$/.test(url)) return false;
    let rules = {};
    try {
      const read = JSON.parse(fs.readFileSync(mirrorRulesFile(), 'utf8'));
      if (read !== null && typeof read === 'object' && !Array.isArray(read)) rules = read;
    } catch { /* none yet */ }
    writeWhole(mirrorRulesFile(), { ...rules, [project]: url });
    return true;
  }
  // The approval the merge refusal names, when it is the only condition unmet, as the foreman reads it.
  function approvalOnly(answer, pr) {
    const needs = answer?.needs;
    if (needs === null || typeof needs !== 'object' || Object.keys(needs).length !== 1 || !Array.isArray(answer.reasons) || answer.reasons.length !== 1) return null;
    const a = needs.approval;
    return a?.pr === pr && typeof a.commit === 'string' && FULL_SHA.test(a.commit) ? a : null;
  }
  const SWITCH_NO_HTTPS = 'the project\'s address isn\'t an https one, so the build engine can\'t read it from Wheelhouse\'s own copy';

  // One commit on top of the default branch, made in the mirror with no worktree and pushed to `branch`, holding `files`
  // ({ path: text }). `base` is { head, at }, the commit's date its base's, so the same base always gives the same commit, and a
  // push made again after one whose pull request never opened finds its branch as it left it.
  async function ownChange(project, ctx, { branch, base, files, title, defaultBranch }) {
    const made = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, keyed }) => {
      const index = path.join(mirror, 'wheelhouse-switch.index');
      const env = { GIT_INDEX_FILE: index, ...WHEELHOUSE_AUTHOR, GIT_AUTHOR_DATE: base.at, GIT_COMMITTER_DATE: base.at };
      const git = async (args, what, input = '') => {
        const got = await keyed('git', [...NO_HOOKS, ...args], { cwd: mirror, input, env });
        if (got.code !== 0) throw new Error(`${what} failed`);
        return got.stdout.trim();
      };
      try {
        await git(['read-tree', base.head], 'reading the default branch');
        for (const [file, text] of Object.entries(files)) {
          const blob = await git(['hash-object', '-w', '--stdin'], 'writing the change\'s files', text);
          await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${file}`], 'adding the change\'s files');
        }
        const tree = await git(['write-tree'], 'making the change\'s tree');
        const commit = await git(['commit-tree', '--no-gpg-sign', tree, '-p', base.head, '-m', title], 'making the change\'s commit');
        await git(['update-ref', `refs/heads/${branch}`, commit], 'keeping the change\'s commit');
        return { commit, mirror };
      } finally {
        fs.rmSync(index, { force: true });
      }
    }));
    try {
      const pushed = await pushFrom({ project, branch, source: made.mirror, root: made.mirror, own: true, refspec: branch, defaultBranch }, ctx);
      if (!pushed.ok) return { refused: pushed.rejected ? `the branch ${branch} is already on the host with other contents` : pushed.refused };
    } finally {
      await oneAtATime(`mirror:${project}`, () => unkeyed('git', ['update-ref', '-d', `refs/heads/${branch}`], { cwd: made.mirror }));
    }
    return { commit: made.commit };
  }

  // Puts the found command on the default branch by the helper's own pull request (spec 4.2). Each call takes it a step on: it
  // opens one on the newest main line, the check runner checks its head, and the gate merges it. One left behind by a main
  // line that moved on is closed and made again.
  const commandFile = (project) => path.join(engineDirOf(stateDir(project)), 'command.json');
  function readCommand(project) {
    try { return JSON.parse(fs.readFileSync(commandFile(project), 'utf8')); } catch { return null; }
  }
  async function doKeepCommand({ project }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    const found = keptCommand(signedOf(project, 'checks-found').map((e) => e.data));
    if (found === null) return { ok: true, step: 'none' };
    await lookAtMirror(ctx, project);
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const base = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ must }) => {
      const { head } = await defaultHistory(must, defaultBranch);
      const dated = (await must(['log', '--no-walk', '--format=%ct', head], 'reading the default branch\'s date')).trim();
      const present = await must(['ls-tree', '-z', '--name-only', BASE_REF, '--', CONFIG_FILE], 'looking for the configuration');
      return { head, at: `${dated} +0000`, text: present === '' ? null : await must(['show', `${BASE_REF}:${CONFIG_FILE}`], 'reading the configuration') };
    }));
    const kept = readCommand(project);
    const pr = kept ? await adapter.prState(kept.pr) : null;
    if (pr?.state === 'open' && kept.base === base.head) {
      const merged = await oneAtATime(`merge:${project}`, () => doMerge({ project, number: kept.pr }, ctx));
      if (merged?.ok === true && merged.merged === true) writeWhole(commandFile(project), { ...kept, merged: true });
      return { ok: true, step: 'waiting', pr: kept.pr };
    }
    if (pr?.state === 'open') await adapter.closePr(kept.pr);
    const branch = commandBranch(base.head);
    const made = await ownChange(project, ctx, { branch, base, files: { [CONFIG_FILE]: commandText(base.text, found) }, title: COMMAND_TITLE, defaultBranch });
    if (made.refused) return { ok: false, refused: made.refused };
    const opened = await adapter.openPr({ head: branch, base: defaultBranch, title: COMMAND_TITLE, body: COMMAND_BODY });
    writeWhole(commandFile(project), { pr: opened.number, head: made.commit, base: base.head });
    await checksOf(project)?.took(made.commit, COMMAND_WORK);
    return { ok: true, step: 'opened', pr: opened.number, head: made.commit };
  }

  async function doEngineSwitch({ project }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    if (recordOf(project).host !== 'github' || engineReady(project)) return { ok: true, step: engineReady(project) ? 'on' : 'off' };
    const views = buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
    if (!engineChosen(views.settings, { now: now() })) return { ok: true, step: 'off' };
    const on = () => (writeMirrorRule(project) ? { ok: true, step: 'on' } : { ok: false, refused: SWITCH_NO_HTTPS });
    await lookAtMirror(ctx, project);
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    // Both the engine's files on the default branch already: the switch merged, here or by hand on the host.
    const base = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ must }) => {
      const { head } = await defaultHistory(must, defaultBranch);
      const listed = await must(['ls-tree', '-z', '--name-only', BASE_REF, '--', ...ENGINE_FILES], 'looking for the build engine\'s files');
      const there = listed.split('\0').filter(Boolean);
      // The base commit's own time, so the same base always gives the same switch commit, and a push made again after
      // one whose pull request never opened finds its branch as it left it.
      const dated = (await must(['log', '--no-walk', '--format=%ct', head], 'reading the default branch\'s date')).trim();
      return { head, there: ENGINE_FILES.every((f) => there.includes(f)), at: `${dated} +0000` };
    }));
    if (base.there) return on();
    const kept = readSwitch(project);
    const pr = kept ? await adapter.prState(kept.pr) : null;
    const open = pr?.state === 'open' && SWITCH_BRANCH.test(typeof pr.headRef === 'string' ? pr.headRef : '');
    // Closed without merging on the host, and not by the helper: the director turned it down there, so no other is
    // opened in its place.
    if (pr?.state === 'closed' && kept.closed !== true) return { ok: true, step: 'closed', pr: kept.pr };
    if (open && kept.base === base.head) {
      const merged = await oneAtATime(`merge:${project}`, () => doMerge({ project, number: kept.pr }, ctx));
      if (merged?.ok === true && merged.merged === true) return on();
      const approval = approvalOnly(merged, kept.pr);
      if (approval === null) return { ok: true, step: 'waiting', pr: kept.pr, why: merged?.refused ?? 'the gate gave no answer' };
      // The director's approval is all it waits for: the click the gate waits for, from which the front desk makes
      // the usual approval card, once.
      const asked = listEvents(stateDir(project), { report: () => {} }).some((e) => e.kind === 'gate-asks' && e.data?.pr === kept.pr
        && e.data.ask === 'approval' && e.data.sha === approval.commit);
      if (!asked) await engineWrite(project, 'gate-asks', { work: SWITCH_WORK, pr: kept.pr, ask: 'approval', sha: approval.commit });
      return { ok: true, step: 'approve', pr: kept.pr, head: approval.commit };
    }
    // The default branch moved on since the switch's commit was made on it, so the gate would find it behind: the
    // helper closes its own pull request, saying so first, and makes the switch again on the new head, whose approval
    // is asked for anew.
    if (open) {
      writeWhole(switchFile(project), { ...kept, closed: true });
      try {
        await adapter.closePr(kept.pr);
      } catch {
        return { ok: true, step: 'waiting', pr: kept.pr, why: 'the switch\'s pull request is behind the default branch and couldn\'t be closed to make it again' };
      }
    }
    // None open: one commit on top of the default branch, made in the mirror, adding the engine's files.
    let login;
    try { login = await adapter.login(); } catch { login = null; }
    const texts = switchTexts(login);
    if (texts === null) return { ok: false, refused: 'GitHub didn\'t say which account Wheelhouse signs its reviews as, so the build engine\'s policy can\'t name it' };
    const branch = switchBranch(base.head);
    const made = await ownChange(project, ctx, { branch, base, files: texts, title: SWITCH_TITLE, defaultBranch });
    if (made.refused) return { ok: false, refused: made.refused };
    const opened = await adapter.openPr({ head: branch, base: defaultBranch, title: SWITCH_TITLE, body: switchBody(login) });
    writeWhole(switchFile(project), { pr: opened.number, head: made.commit, base: base.head });
    return { ok: true, step: 'opened', pr: opened.number, head: made.commit };
  }

  // --- the compaction window the director chose ---
  // Once the director confirmed a `compactWindow` and while the project's settings file holds another, each call takes the
  // next step, as the engine switch does: a pull request changing only `autoCompactWindow`, made here; then that pull
  // request merged through the gate, once the director approved it. The window's own record keeps its pull request:
  // { pr, head, base, value, closed?, merged? }. On GitHub, GitLab and a project in git alone: the adapter is the project's
  // own, and on git alone the change goes through the local queue, where the director's signed approval is the click.
  const compactFile = (project) => path.join(engineDirOf(stateDir(project)), 'compact-window.json');
  function readCompact(project) {
    try {
      const kept = JSON.parse(fs.readFileSync(compactFile(project), 'utf8'));
      return Number.isInteger(kept?.pr) && kept.pr > 0 && FULL_SHA.test(kept?.head ?? '') && FULL_SHA.test(kept?.base ?? '') ? kept : null;
    } catch {
      return null;
    }
  }
  async function doCompactWindow({ project }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    const views = buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
    const value = chosenWindow(views.settings, { now: now() });
    if (value === null) return { ok: true, step: 'off' };
    await lookAtMirror(ctx, project);
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const base = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ must }) => {
      const { head } = await defaultHistory(must, defaultBranch);
      let text = null;
      try { text = await must(['cat-file', 'blob', `${BASE_REF}:${SETTINGS_FILE}`], 'reading the project\'s settings'); } catch { /* none */ }
      const dated = (await must(['log', '--no-walk', '--format=%ct', head], 'reading the default branch\'s date')).trim();
      return { head, text, at: `${dated} +0000` };
    }));
    const next = base.text === null ? null : changedText(base.text, value);
    if (next === null) return { ok: false, refused: `the project's ${SETTINGS_FILE} could not be read as settings, so the window is not changed` };
    const kept = readCompact(project);
    // The file on the main line holds the window: the change has landed. Only now is the work counted ended, and only for
    // the value the director signed.
    if (next === base.text || windowIn(JSON.parse(base.text)) === value) {
      if (kept !== null && kept.value === value && kept.merged !== true) writeWhole(compactFile(project), { ...kept, merged: true });
      return { ok: true, step: 'on' };
    }
    if (kept?.merged === true) writeWhole(compactFile(project), { ...kept, merged: false });
    const pr = kept ? await adapter.prState(kept.pr) : null;
    const open = pr?.state === 'open' && COMPACT_BRANCH.test(typeof pr.headRef === 'string' ? pr.headRef : '');
    // Turned down on the host by the director, for this very value: no other is opened in its place.
    if (pr?.state === 'closed' && kept.closed !== true && kept.value === value) return { ok: true, step: 'closed', pr: kept.pr };
    // The gate holds a branch that is behind the main line, and an approval is of one commit, so the pull request stands only
    // while the main line is the commit it was made on; a main line that moved on has it made again, and asked for anew.
    if (open && kept.base === base.head && kept.value === value) {
      const merged = await oneAtATime(`merge:${project}`, () => doMerge({ project, number: kept.pr }, ctx));
      if (merged?.ok === true && merged.merged === true) {
        return { ok: true, step: 'on' };
      }
      const approval = approvalOnly(merged, kept.pr);
      if (approval === null) return { ok: true, step: 'waiting', pr: kept.pr, why: merged?.refused ?? 'the gate gave no answer' };
      const asked = listEvents(stateDir(project), { report: () => {} }).some((e) => e.kind === 'gate-asks' && e.data?.pr === kept.pr
        && e.data.ask === 'approval' && e.data.sha === approval.commit);
      if (!asked) await engineWrite(project, 'gate-asks', { work: COMPACT_WORK, pr: kept.pr, ask: 'approval', sha: approval.commit });
      return { ok: true, step: 'approve', pr: kept.pr, head: approval.commit };
    }
    // Behind the default branch, or for another value: the helper closes its own pull request and makes it again.
    if (open) {
      writeWhole(compactFile(project), { ...kept, closed: true });
      try {
        await adapter.closePr(kept.pr);
      } catch {
        return { ok: true, step: 'waiting', pr: kept.pr, why: 'the window\'s pull request is out of date and couldn\'t be closed to make it again' };
      }
    }
    const branch = compactBranch(base.head);
    const made = await ownChange(project, ctx, { branch, base, files: { [SETTINGS_FILE]: next }, title: COMPACT_TITLE, defaultBranch });
    if (made.refused) return { ok: false, refused: made.refused };
    const opened = await adapter.openPr({ head: branch, base: defaultBranch, title: COMPACT_TITLE, body: compactBody(value) });
    // A new record: nothing of an earlier pull request's merge carries over.
    writeWhole(compactFile(project), { pr: opened.number, head: made.commit, base: base.head, value });
    // Where the project's checks run on this computer, the new head is queued for them, as the found command's is.
    await checksOf(project)?.took(made.commit, COMPACT_WORK);
    return { ok: true, step: 'opened', pr: opened.number, head: made.commit };
  }

  // --- the day's decision records (design section 6.6 of the director's way of working) ---
  // A decision about a piece is committed on the piece's branch by its session. One with no piece, or whose piece was dropped, has
  // no branch to ride on: each call takes the next step of one change a day that adds those records under docs/decisions/ and
  // touches nothing else. The change is made here, in the helper's own mirror, and merges through the gate as a change of
  // decision records only (decisionsOnly). The record of it, kept beside the engine's own, is
  // { batched: [card id, ...], declined: [card id, ...], open: { pr, head, base, branch, ids } | null,
  //   pending: { head, base, branch, ids } | null }: what was batched, what was in a change that was turned down (never batched
  // again), the change now open, and a change pushed whose pull request is not yet known (opened, or found by its branch, next call).
  const batchesFile = (project) => path.join(engineDirOf(stateDir(project)), 'decision-batches.json');
  function readBatches(project) {
    try {
      const kept = JSON.parse(fs.readFileSync(batchesFile(project), 'utf8'));
      const open = kept?.open;
      const good = open !== null && typeof open === 'object' && Number.isInteger(open.pr) && FULL_SHA.test(open.head ?? '') && Array.isArray(open.ids);
      const wait = kept?.pending;
      const waiting = wait !== null && typeof wait === 'object' && FULL_SHA.test(wait.head ?? '') && BATCH_BRANCH.test(wait.branch ?? '') && Array.isArray(wait.ids);
      const names = (x) => (Array.isArray(x) ? x.filter((y) => typeof y === 'string') : []);
      return { batched: names(kept?.batched), declined: names(kept?.declined), open: good ? open : null, pending: waiting ? wait : null };
    } catch {
      return { batched: [], declined: [], open: null, pending: null };
    }
  }
  const keepBatches = (project, kept) => writeWhole(batchesFile(project), kept);
  const DECISION_TITLE = (day) => `Keep the decisions of ${day}`;
  const DECISION_BODY = `This adds the decisions the director answered, as short files under ${DECISIONS_DIR}/, so agents and people read the same record.\n\nIt touches nothing else. Wheelhouse wrote it and merges it once its checks pass.`;

  async function doDecisionBatch({ project, date }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const say = (words) => doWrite({ project, kind: 'note', data: { about: 'engine', words } }, ctx, { own: true }).catch(() => {});
    let kept = readBatches(project);
    // A change pushed whose pull request was never recorded (the host refused, or the helper stopped after the push): the pull
    // request is found by its branch and adopted when its head is the commit that was kept, or opened now when there is none.
    // A merge still checks the head and the files again, so adopting takes nothing on trust.
    // A pull request that was opened and then turned down before its number was kept is not opened again: the host is asked for
    // every request on the branch, in any state. A host that can only list the open ones can't rule that out, so there a change
    // with no open pull request is declined, not made again: the records stay in the signed record, and a duplicate that brings
    // back what the director turned down is the worse of the two.
    const decline = async (ids, words) => {
      kept = { ...kept, declined: [...new Set([...kept.declined, ...ids])], pending: null };
      keepBatches(project, kept);
      await say(words);
    };
    if (kept.open === null && kept.pending !== null) {
      const wait = kept.pending;
      const listed = await adapter.requestsOn(wait.branch);
      const on = (listed ?? (await adapter.openRequests()).map((r) => ({ ...r, state: 'open' }))).filter((r) => r.branch === wait.branch && !r.fork);
      const ours = on.filter((r) => r.head === wait.head);
      let number;
      if (on.some((r) => r.state === 'unknown')) {
        return { ok: true, step: 'waiting', why: 'the host would not say what became of the change that keeps the decision records' };
      } else if (ours.some((r) => r.state === 'merged')) {
        kept = { ...kept, batched: [...new Set([...kept.batched, ...wait.ids])], pending: null };
        keepBatches(project, kept);
      } else if (ours.some((r) => r.state === 'closed')) {
        await decline(wait.ids, 'The change that kept the decisions of an earlier day was closed, so those decision records will not be added again.');
      } else if (ours.some((r) => r.state === 'open')) {
        number = ours.find((r) => r.state === 'open').number;
      } else if (on.some((r) => r.state === 'open')) {
        await decline(wait.ids, `A change that keeps decision records (${wait.branch}) was found with other work in it, so it was left alone and its records will not be batched again.`);
      } else if (listed === null) {
        await decline(wait.ids, 'A change that keeps decision records was pushed but its pull request was never recorded, and this host cannot say whether it was turned down, so those decision records will not be added again.');
      } else {
        number = (await adapter.openPr({ head: wait.branch, base: defaultBranch, title: DECISION_TITLE(wait.branch.slice(-10)), body: DECISION_BODY })).number;
      }
      if (number !== undefined) {
        kept = { ...kept, open: { pr: number, head: wait.head, base: wait.base, branch: wait.branch, ids: wait.ids }, pending: null };
        keepBatches(project, kept);
        await checksOf(project)?.took(wait.head, 'decision-records');
      }
    }
    // The change still open: merged (its records are in the project), turned down, or yet to merge.
    if (kept.open !== null) {
      const pr = await adapter.prState(kept.open.pr);
      if (pr?.state === 'merged') {
        kept = { ...kept, batched: [...new Set([...kept.batched, ...kept.open.ids])], open: null };
        keepBatches(project, kept);
      } else if (pr?.state === 'open') {
        const merged = await oneAtATime(`merge:${project}`, () => doMerge({ project, number: kept.open.pr }, ctx));
        if (merged?.ok === true && merged.merged === true) {
          keepBatches(project, { ...kept, batched: [...new Set([...kept.batched, ...kept.open.ids])], open: null });
          return { ok: true, step: 'merged', pr: kept.open.pr };
        }
        return { ok: true, step: 'waiting', pr: kept.open.pr, why: merged?.refused ?? 'the gate gave no answer' };
      } else if (pr?.state === 'closed') {
        // Closed without merging: the director or the host turned it down, so its records are not batched again. A note says so;
        // it makes no card.
        kept = { ...kept, declined: [...new Set([...kept.declined, ...kept.open.ids])], open: null };
        keepBatches(project, kept);
        await say('The change that kept the decisions of an earlier day was closed, so those decision records will not be added again.');
      } else {
        // Any other answer (the host's 'unknown', or none) is not a turning down: the change is asked about again later.
        return { ok: true, step: 'waiting', pr: kept.open.pr, why: 'the host would not say what became of the change' };
      }
    }
    const day = typeof date === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date) ? date : dayOf(new Date(now().getTime() - 24 * 60 * 60 * 1000));
    const events = listEvents(stateDir(project), { report: () => {} });
    const enrolled = ownKeyOnly();
    const views = buildViews(events, enrolled, { now });
    const dropped = Object.entries(views.reports ?? {}).filter(([, r]) => r?.data?.outcome === 'closed').map(([work]) => work);
    const due = decisionsFrom(events, enrolled).record
      .filter((r) => !kept.batched.includes(r.id) && !kept.declined.includes(r.id) && r.answer.private !== true
        && Number.isFinite(Date.parse(r.answer.at)) && dayOf(r.answer.at) <= day);
    if (due.length === 0) return { ok: true, step: 'none' };
    await lookAtMirror(ctx, project);
    const base = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ must }) => {
      const { head } = await defaultHistory(must, defaultBranch);
      const listed = await must(['ls-tree', '-r', '-z', '--name-only', BASE_REF, '--', `${DECISIONS_DIR}/`], 'listing the decision records');
      const dated = (await must(['log', '--no-walk', '--format=%ct', head], 'reading the default branch\'s date')).trim();
      return { head, existing: listed.split('\0').filter(Boolean), at: `${dated} +0000` };
    }));
    const items = due.map((r) => ({
      id: r.id,
      decision: { question: r.question, work: r.workId, options: r.options, recommend: r.recommend },
      answer: { at: r.answer.at, option: r.answer.option, words: r.answer.words },
    }));
    const change = batchChange({ existing: base.existing }, items, { date: day, dropped });
    if (change.files.length === 0) return { ok: true, step: 'none' };
    const taken = change.ids;
    const files = Object.fromEntries(change.files.map((f) => [f.path, f.text]));
    const made = await ownChange(project, ctx, { branch: change.branch, base, files, title: DECISION_TITLE(day), defaultBranch });
    if (made.refused) return { ok: false, refused: made.refused };
    // Kept before the pull request is asked for: if that fails, or this stops, the next call finds the branch and carries on.
    keepBatches(project, { ...kept, pending: { head: made.commit, base: base.head, branch: change.branch, ids: taken } });
    const opened = await adapter.openPr({ head: change.branch, base: defaultBranch, title: DECISION_TITLE(day), body: DECISION_BODY });
    keepBatches(project, { ...kept, open: { pr: opened.number, head: made.commit, base: base.head, branch: change.branch, ids: taken }, pending: null });
    await checksOf(project)?.took(made.commit, 'decision-records');
    return { ok: true, step: 'opened', pr: opened.number, head: made.commit, files: change.files.length };
  }

  // Reads whether the repository is public from the host and keeps the answer where the hooks read it (scripts/decisions/visibility.js),
  // so a decision message offers "private" only on a public project. A host that can't say is no answer: nothing is kept, and the
  // project stays one that is offered "private".
  async function doHostPublic({ project }, ctx) {
    let isPublic;
    try {
      isPublic = await (await ctx.adapter()).isPublic();
    } catch {
      return { ok: true, public: null };
    }
    writePublic(project, isPublic, { now });
    return { ok: true, public: isPublic };
  }

  // --- phone alerts (design section 9 of the director's way of working) ---
  // Only the helper holds the ntfy topic and the Telegram token, and only the helper sends. They are kept in the computer's store
  // beside the host keys (keys.js), and no answer here ever holds one. An alert says a count and the project's name, nothing else.
  const ALERT_KEYS = { ntfy: 'alerts-ntfy', telegram: 'alerts-telegram' };
  const ALERT_SERVER = (v) => {
    if (typeof v !== 'string' || v.length > 100) return false;
    try {
      const u = new URL(v);
      return u.protocol === 'https:' && u.username === '' && u.password === '' && u.search === '' && u.hash === '';
    } catch {
      return false;
    }
  };

  // What is kept for each of `channels` (all, when none are named). A channel nobody switched on is never looked for, so a project
  // that sends no alerts never reaches the computer's store.
  async function alertSettings(channels = ALERT_CHANNELS) {
    const out = {};
    for (const [channel, name] of Object.entries(ALERT_KEYS).filter(([c]) => channels.includes(c))) {
      try {
        const kept = await findKey(name, keyDeps);
        if (kept !== null && typeof kept === 'object' && !Array.isArray(kept)) out[channel] = kept;
      } catch {
        // A channel whose key can't be read is one that isn't set up.
      }
    }
    return out;
  }

  const notificationsNow = () => {
    try {
      return effectiveSettings({ profile: readProfileViews()?.settings ?? {}, now }).notifications?.value;
    } catch {
      return undefined;
    }
  };

  // Sends one alert for the decisions that wait, through each channel the director switched on in Notifications and has set up.
  // { ok, none } when there is no such channel, { ok, held } inside the quiet hours, else { ok, sent, failed: [channel] }. A
  // channel that fails is tried once more; nothing is ever taken as an answer. It answers under STOP: it only says a decision waits.
  async function doAlert({ project, count, kind }) {
    if (!Number.isInteger(count) || count < 1 || count > 999) return { ok: false, refused: 'an alert needs the number of decisions that wait' };
    const repo = typeof readProject(project)?.repo === 'string' ? readProject(project).repo.split('/').at(-1) : '';
    const notifications = notificationsNow();
    const on = Array.isArray(notifications?.channels) ? notifications.channels.filter((c) => ALERT_CHANNELS.includes(c)) : [];
    // Nothing is switched on, or it is quiet: the store is not read at all.
    if (on.length === 0) return { ok: true, none: true };
    if (inQuiet(notifications?.quiet, now())) return { ok: true, held: true };
    const done = await deliverAlert({ count, project: repo || project, kind: kind === 'away' ? 'away' : undefined, notifications, settings: await alertSettings(on), now: now(), fetch });
    return { ok: true, ...done };
  }

  // The director's click on the card in the chat, which no agent can press, before any channel is kept or forgotten. The request is kept
  // here by its hash while its card waits, and carried out only on a signed click naming that hash. Nothing is saved without it: with no
  // click, the answer is the card that asks (`needs` `card`), and a click on Not now saves nothing.
  const NOT_CLICKED = 'the director has not clicked Yes on the phone alerts card, so nothing was changed';
  const alertsAsked = new Map();
  async function clickedFor(project, step, request, where) {
    if (typeof project !== 'string') return { ok: false, refused: 'phone alerts are set up from a project\'s front desk' };
    const hash = alertsHash(step, request);
    const click = chatClick(project, 'alerts-keep', (d) => d.step === step && d.hash === hash);
    if (click !== null) {
      await useChatClick(project, click.id, 'A phone-alert change was made on your click.');
      alertsAsked.delete(hash);
      return null;
    }
    while (alertsAsked.size >= HOOK_SHOWN_MAX) alertsAsked.delete(alertsAsked.keys().next().value);
    alertsAsked.set(hash, { step, where });
    const composed = alertsCard(step, hash, where);
    await raiseCard(project, composed, (p, kind, data) => engineWrite(p, kind, data));
    const card = listEvents(stateDir(project), { report: () => {} }).find((e) => e.kind === 'card' && e.data?.line === composed.line && sameCard(e.data, composed))?.id;
    return { ok: false, refused: NOT_CLICKED, needs: 'card', ...(card === undefined ? {} : { card }) };
  }

  async function doAlertsNtfy({ project, topic, server }) {
    if (!goodTopic(topic)) return { ok: false, refused: 'an ntfy topic is 1 to 64 letters, digits, dashes or underscores' };
    if (server !== undefined && !ALERT_SERVER(server)) return { ok: false, refused: 'the ntfy server must be a plain https address' };
    const where = server === undefined ? 'ntfy.sh' : new URL(server).host;
    const asked = await clickedFor(project, 'keep-ntfy', { topic, server: server ?? null }, where);
    if (asked !== null) return asked;
    await saveKey(ALERT_KEYS.ntfy, { topic, ...(server === undefined ? {} : { server: server.replace(/\/+$/, '') }) }, keyDeps);
    return { ok: true, channel: 'ntfy' };
  }

  // The token is asked for here, by the system's hidden-entry dialog on the director's screen: it is never an argument, an
  // environment variable or anything an agent could type or read.
  async function doAlertsTelegram({ project, chat }) {
    if (!goodChat(chat)) return { ok: false, refused: 'a Telegram chat is its number, or @ and the channel\'s name' };
    const asked = await clickedFor(project, 'keep-telegram', { chat }, chat);
    if (asked !== null) return asked;
    let token;
    try {
      token = await askToken({ title: 'Wheelhouse', prompt: 'Paste the Telegram bot token for phone alerts. It stays on this computer.' });
    } catch {
      return { ok: false, refused: 'no token was given' };
    }
    if (!goodToken(token)) return { ok: false, refused: 'that is not a Telegram bot token' };
    await saveKey(ALERT_KEYS.telegram, { token, chat }, keyDeps);
    return { ok: true, channel: 'telegram' };
  }

  // Which channels are set up and which are switched on, and never what they hold.
  async function doAlertsStatus() {
    const kept = await alertSettings();
    const on = notificationsNow()?.channels;
    return { ok: true, setUp: ALERT_CHANNELS.filter((c) => c in kept), on: Array.isArray(on) ? on.filter((c) => ALERT_CHANNELS.includes(c)) : [] };
  }

  async function doAlertsOff({ project, channel }) {
    if (!ALERT_CHANNELS.includes(channel)) return { ok: false, refused: 'the channel is ntfy or telegram' };
    const asked = await clickedFor(project, `forget-${channel}`, { channel }, '');
    if (asked !== null) return asked;
    await removeKey(ALERT_KEYS[channel], keyDeps);
    return { ok: true, channel };
  }

  // --- the runbook (design section 12.7) ---
  // These routes answer under STOP. Each step but the first needs the director's
  // click on its card: a signed `action` for that step, from this computer.

  // The director's clicks on record for this runbook step, newest first: signed here, no older
  // than `maxAgeMs`, and for the same commit when `sha12` is given.
  function runbookClicks(project, step, { sha12, maxAgeMs = CLICK_MS } = {}) {
    const enrolled = readEnrolled();
    const nowMs = now().getTime();
    return listEvents(stateDir(project), { report: () => {} }).filter((e) => {
      const age = nowMs - Date.parse(e.at);
      return e.kind === 'action' && e.data?.action === 'runbook' && e.data.step === step
        && (sha12 === undefined || e.data.sha === sha12)
        && e.computer === computerId() && e.sig?.computer === computerId() && verify(e, enrolled)
        && age <= maxAgeMs && age >= -60 * 1000;
    }).reverse();
  }
  const runbookClick = (project, step, options) => runbookClicks(project, step, options).length > 0;

  // Uses one click, once: a marker named for the click's event, made exclusively.
  function useClick(project, step) {
    const folder = path.join(stateDir(project), '..', 'runbook-used');
    fs.mkdirSync(folder, { recursive: true });
    for (const e of runbookClicks(project, step)) {
      if (!/^[A-Za-z0-9-]{1,64}$/.test(e.id)) continue;
      try {
        fs.writeFileSync(path.join(folder, e.id), `${now().toISOString()}\n`, { flag: 'wx' });
        return true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    return false;
  }
  // A step that uses its click once (steps 2, 4 and 5), and, with no sign-in at all, says so.
  const clicked = (step, fn) => (body, ctx) => (useClick(body.project, step) ? fn(body, ctx) : { ok: false, refused: NEEDS_CLICK });
  // Wraps a runbook route: where the key is gone and the director's sign-in is missing too, a
  // refusal from the host reads as the sign-in refusal.
  const signedIn = (fn) => async (body, ctx) => {
    let answer;
    try {
      answer = await fn(body, ctx);
    } catch (error) {
      if (ctx.signedOut && AUTH_FAILURE.test(error instanceof Error ? error.message : '')) refuse(PUSH_REFUSALS.ciSignIn);
      throw error;
    }
    if (ctx.signedOut && answer?.ok === false && AUTH_FAILURE.test(String(answer.refused ?? ''))) return { ok: false, refused: PUSH_REFUSALS.ciSignIn };
    return answer;
  };

  // A runner for git in the mirror with the connection's key.
  async function inMirror(project, ctx, fn) {
    const mirror = await mirrorFor(project, ctx);
    const keyed = keyedFor(ctx);
    const must = async (args, what) => {
      const answer = await keyed('git', args, { cwd: mirror, input: '' });
      if (answer.code !== 0) throw new Error(ctx.signedOut && AUTH_FAILURE.test(answer.stderr) ? PUSH_REFUSALS.ciSignIn : `${what} failed`);
      return answer.stdout;
    };
    return fn({ mirror, keyed, must });
  }

  // Fetches the default branch into BASE_REF; resolves with its head commit and its first-parent history, newest first.
  async function defaultHistory(must, defaultBranch) {
    if (!plainBranch(defaultBranch)) throw new Error('the default branch is not known');
    await must(['fetch', '-q', '--no-tags', REMOTE, `+refs/heads/${defaultBranch}:${BASE_REF}`], 'fetching the default branch');
    const listed = await must(['rev-list', '--first-parent', BASE_REF], 'reading the default branch\'s history');
    const history = listed.split('\n').map((l) => l.trim()).filter(Boolean);
    return { head: history[0], history };
  }

  // Whether this pull request is the restore of step 3 (Rulings 42, 47): its head branch is
  // wheelhouse-restore-<sha12>; its base is the default branch; the director's step 3 click for
  // that commit is under a day old; the head commit's tree is that release's tree; and the head
  // sits on top of the default branch, so merging gives that tree. Resolves with
  // `{ matched: false }` for any other pull request, else `{ matched: true, ok, why }`.
  async function isRestoreMerge({ project, number, pr }, ctx) {
    const named = RESTORE_BRANCH.exec(typeof pr.headRef === 'string' ? pr.headRef : '');
    if (!named) return { matched: false };
    const no = (why) => ({ matched: true, ok: false, why });
    if (typeof pr.headSha !== 'string' || !/^[0-9a-f]{40,64}$/.test(pr.headSha)) return no('its head is not known');
    const sha12 = named[1];
    if (!runbookClick(project, 3, { sha12, maxAgeMs: RESTORE_MS })) return no('no step 3 click from the last 24 hours names this release');
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    if (pr.baseRef !== defaultBranch) return no('its base is not the default branch');
    const source = recordOf(project).host === 'gitlab' ? `refs/merge-requests/${number}/head` : `refs/pull/${number}/head`;
    const prRef = `refs/wheelhouse/pr/${number}`;
    return oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ must, keyed, mirror }) => {
      try {
        const { history } = await defaultHistory(must, defaultBranch);
        await must(['fetch', '-q', '--no-tags', REMOTE, `+${source}:${prRef}`], 'fetching the pull request');
        const fetched = (await must(['rev-parse', '--verify', '--end-of-options', `${prRef}^{commit}`], 'reading the fetched head')).trim();
        if (fetched !== pr.headSha) return no('its head has moved since the host reported it');
        const target = history.slice(1).find((c) => c.startsWith(sha12));
        if (!target) return no('the release is not an earlier commit of the default branch');
        const [want, have] = await Promise.all([
          must(['rev-parse', '--verify', `${target}^{tree}`], 'reading the release'),
          must(['rev-parse', '--verify', `${pr.headSha}^{tree}`], 'reading the head'),
        ]);
        if (want.trim() !== have.trim()) return no('its files are not the chosen release\'s files');
        const onTop = await keyed('git', ['merge-base', '--is-ancestor', BASE_REF, pr.headSha], { cwd: mirror });
        return onTop.code === 0 ? { matched: true, ok: true } : no('its head is not on top of the default branch');
      } catch (error) {
        return no(error instanceof Error && error.message === PUSH_REFUSALS.ciSignIn ? PUSH_REFUSALS.ciSignIn : 'it could not be checked against the host');
      } finally {
        await keyed('git', ['update-ref', '-d', prRef], { cwd: mirror });
      }
    }));
  }

  const plainAnswer = (text, rest = {}) => ({ ok: true, message: text, ...rest });

  // Step 2: the agents' keys taken away from this computer (scripts/host/cut-access.js, shared with
  // uninstall, ruling R88).
  const doCutAccess = ({ project }) => cutAccess({ record: recordOf(project), via });

  // Step 3, the first half: a pull request that puts the product back to an earlier release.
  async function doRestoreMain({ project, sha }, ctx) {
    if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) refuse('the commit must be given as a full 40-character ID');
    const sha12 = sha.slice(0, 12);
    if (!runbookClick(project, 3, { sha12 })) return { ok: false, refused: NEEDS_CLICK };
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const branch = `${RESTORE_PREFIX}${sha12}`;
    const onGithub = recordOf(project).host === 'github';
    const made = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, keyed, must }) => {
      const { head, history } = await defaultHistory(must, defaultBranch);
      if (sha === head || !history.includes(sha)) return { refused: NOT_EARLIER };
      if (history.indexOf(sha) > 10) return { refused: NOT_AMONG };
      const tree = (await must(['rev-parse', '--verify', `${sha}^{tree}`], 'reading the release')).trim();
      if (tree === (await must(['rev-parse', '--verify', `${head}^{tree}`], 'reading the default branch')).trim()) {
        return { refused: 'the default branch already holds exactly those files' };
      }
      const commit = await keyed('git', ['commit-tree', tree, '-p', head, '-m', `Put the product back to release ${sha12}`], {
        cwd: mirror, input: '', env: { ...WHEELHOUSE_AUTHOR, GIT_AUTHOR_DATE: now().toISOString(), GIT_COMMITTER_DATE: now().toISOString() },
      });
      if (commit.code !== 0) throw new Error('making the restore commit failed');
      await must(['update-ref', `refs/heads/${branch}`, commit.stdout.trim()], 'keeping the restore commit');
      // A CI file in the change: GitHub's app key may not push one, so the director's own sign-in does.
      let ci = true;
      try {
        const changes = await branchChanges({ mirror, sha: commit.stdout.trim(), defaultBranch, run: keyed });
        ci = touchesCi(changes.paths, changes.config);
      } catch { /* unreadable: counted as a CI change */ }
      return { commit: commit.stdout.trim(), mirror, ci };
    }));
    if (made.refused) return { ok: false, refused: made.refused };
    try {
      const pushed = await pushFrom({
        project, branch, source: made.mirror, root: made.mirror, own: true, refspec: branch, defaultBranch, allowStop: true, asDirector: onGithub && made.ci,
      }, ctx);
      if (!pushed.ok) {
        return { ok: false, refused: pushed.rejected ? `the branch ${branch} is already on the host with other contents: open its pull request, or ask the director to remove the branch` : pushed.refused };
      }
    } finally {
      await unkeyed('git', ['update-ref', '-d', `refs/heads/${branch}`], { cwd: made.mirror });
    }
    const opened = await adapter.openPr({
      head: branch,
      base: defaultBranch,
      title: `Put the product back to release ${sha12}`,
      body: `This puts the files back to exactly what they were at commit ${sha}. The director clicked the runbook's step 3 card for it.`,
    });
    return {
      ok: true, number: opened.number, url: opened.url, branch, head: made.commit,
      message: `Pull request ${opened.number} is open: it puts the files back to release ${sha12}. Next, you approve it on its card; once CI has passed, the merge follows.${onGithub && made.ci ? ' This release changes CI files, so the branch was pushed with your own sign-in, and the merge will need your own sign-in too.' : ''}`,
    };
  }

  // Step 3, the second half: the merge, through the same gate as any other (it lets STOP pass for this branch only).
  async function doRestoreMerge(body, ctx) {
    const { project, number } = body;
    if (!Number.isInteger(number) || number < 1) refuse('the pull request number must be a whole number from 1');
    const pr = await (await ctx.adapter()).prState(number);
    if (!RESTORE_BRANCH.test(typeof pr?.headRef === 'string' ? pr.headRef : '')) refuse('that pull request is not a restore pull request');
    // On GitHub the app's key may not merge a change to CI files, as it may not push one: the
    // director's own sign-in does, with the same adapter call.
    let ci = false;
    if (recordOf(project).host === 'github' && !ctx.signedOut) {
      try {
        const defaultBranch = await defaultBranchOf(project, await ctx.adapter());
        const changes = await readChanges({ project, number, headSha: pr.headSha, defaultBranch }, ctx);
        ci = touchesCi(changes.paths, changes.config);
      } catch (error) {
        if (error instanceof LookRefusal) throw error;
        ci = true; // unreadable: counted as a CI change
      }
    }
    if (!ci) return doMerge({ project, number }, ctx);
    let own = null;
    const director = {
      ...ctx,
      mode: 'quick',
      env: {},
      gitEnv: companyGit(gitEnvOf('quick', {}, readProject(project)?.host, remoteOf(project)), readProject(project)),
      reach: reachFor(remoteOf(project)),
      signedOut: true,
      adapter: async () => {
        own ??= Promise.resolve(adapterFor(project, { env: {}, envFor: async () => ({}), now, write: ({ event }) => checkWrite(project, event) }));
        return own;
      },
    };
    try {
      const answer = await doMerge({ project, number }, director);
      if (answer.ok === false && AUTH_FAILURE.test(String(answer.refused ?? ''))) return { ok: false, refused: PUSH_REFUSALS.ciSignIn };
      return answer;
    } catch (error) {
      if (AUTH_FAILURE.test(error instanceof Error ? error.message : '')) return { ok: false, refused: PUSH_REFUSALS.ciSignIn };
      throw error;
    }
  }

  // Step 4, putting the records back from a backup, is retired: the records stay on this computer and
  // Wheelhouse keeps no backup of them (design section 24.3 item 4).
  const doRestoreState = () => ({ ok: false, refused: RESTORE_RETIRED });

  // The import from Wheelhouse v0.1.x (design section 24.5 step 2): the old folder's events into the
  // record, once, with a mark beside the record saying what was done. A folder that isn't there, or a
  // mark already kept, imports nothing. The old folder is looked at first, as every repository the
  // helper runs git in is, and is never changed.
  // Runs whenever the record or the settings are opened, so nothing reads them before the import
  // has run (an open incident, say, would otherwise be missed by the merge gate). Gives the mark.
  async function importOnce({ from, to, mark, what }, ctx) {
    const kept = readMark(mark);
    if (kept !== null) return kept;
    if (!fs.existsSync(path.join(from, '.git'))) return null;
    // An import that fails (an old clone that is damaged, or whose settings the look refuses) is
    // marked as failed, with why, rather than tried on every request: else every route and the gate
    // would throw with nothing saying why. The old folder stays as it was, for the director to choose.
    let counts;
    try {
      await lookOnce(ctx, from, '.git', what);
      counts = await importEvents({ from, to, enrolled: readEnrolled() });
    } catch (error) {
      const why = error instanceof Error ? error.message : `${what} could not be read`;
      counts = { imported: 0, held: 0, unsigned: 0, unreadable: 0, failed: clean(why, ctx.secrets) || `${what} could not be read` };
    }
    const record = { at: now().toISOString(), ...counts, said: false };
    fs.writeFileSync(mark, `${JSON.stringify(record, null, 2)}\n`);
    return record;
  }
  const stateImport = (project, ctx) => importOnce({
    from: oldStateDir(project), to: stateDir(project), mark: path.join(stateDir(project), '..', IMPORT_MARK), what: 'the project\'s v0.1.x state clone',
  }, ctx);
  const settingsImport = (ctx) => importOnce({
    from: oldProfileDir(), to: profileDir(), mark: path.join(wheelhouseHome(), SETTINGS_IMPORT_MARK), what: 'your v0.1.x profile clone',
  }, ctx);

  // What the session start says of the import: `done: false` the first time it is asked after the
  // import ran, with the counts, so it is said once; `done: true` after that.
  function importAnswer(kept, mark) {
    if (kept === null) return { ok: true, done: false, imported: 0, held: 0, unsigned: 0, unreadable: 0 };
    const { said, ...counts } = kept;
    if (said !== false) return { ok: true, done: true, ...counts };
    fs.writeFileSync(mark, `${JSON.stringify({ ...counts, said: true }, null, 2)}\n`);
    return { ok: true, done: false, ...counts };
  }

  async function doStateImport({ project }, ctx) {
    const answer = importAnswer(await stateImport(project, ctx), path.join(stateDir(project), '..', IMPORT_MARK));
    if (!answer.done && answer.imported > 0) await freshViews(() => writeViews(project, { now }));
    return answer;
  }

  async function doProfileImport(_body, ctx) {
    const answer = importAnswer(await settingsImport(ctx), path.join(wheelhouseHome(), SETTINGS_IMPORT_MARK));
    if (!answer.done && answer.imported > 0) await freshViews(() => writeProfileViews({ now }));
    return answer;
  }

  const shown = (text) => tailOf(text, MOST_OUTPUT);

  // Step 5: the project's own containment command, in a fresh checkout of the default branch.
  function doContain({ project }, ctx) {
    return oneAtATime(`contain:${project}`, async () => {
      const adapter = await ctx.adapter();
      const defaultBranch = await defaultBranchOf(project, adapter);
      const dir = path.join(stateDir(project), '..', 'contain');
      const prepared = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, must }) => {
        await defaultHistory(must, defaultBranch);
        const { runbook: configured } = await baseConfig(must);
        const contain = configured?.contain;
        if (!contain) return null;
        fs.rmSync(dir, { recursive: true, force: true });
        await unkeyed('git', ['worktree', 'prune'], { cwd: mirror });
        fs.mkdirSync(path.dirname(dir), { recursive: true });
        await must(['worktree', 'add', '-q', '--detach', '--force', dir, BASE_REF], 'checking out the default branch');
        return contain;
      }));
      if (!prepared) return plainAnswer(NO_HARM, { none: true });
      const [file, ...args] = prepared.command;
      let result;
      try {
        result = await run(file, args, { cwd: dir, timeoutMs: CONTAIN_MS, limit: MOST_KEPT, baseEnv: withoutGitVars(process.env) });
      } catch {
        return { ok: false, refused: `the containment command (${prepared.describe}) could not be started` };
      }
      const output = shown(`${result.stdout}${result.stderr ? `\n${result.stderr}` : ''}`);
      if (result.timedOut) return { ok: false, refused: `the containment command (${prepared.describe}) did not finish in ten minutes and was stopped`, output };
      if (result.code !== 0) return { ok: false, refused: `the containment command (${prepared.describe}) failed with exit code ${result.code}`, output };
      return plainAnswer(`Ran the project's containment step: ${prepared.describe}.`, { output });
    });
  }

  // The last ten merges on the default branch, newest first, for the step 3 card. The head itself is
  // left out: putting the product back to it would change nothing.
  async function doCandidates({ project }, ctx) {
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    return oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ must }) => {
      await defaultHistory(must, defaultBranch);
      const listed = await must(['log', '--first-parent', '-n', '11', '--format=%H%x1f%cI%x1f%s', BASE_REF], 'reading the default branch\'s history');
      const candidates = listed.split('\n').filter(Boolean).slice(1).map((line) => {
        const [sha, at, title] = line.split('\x1f');
        return { sha, sha12: sha.slice(0, 12), at: new Date(at).toISOString(), title };
      });
      return { ok: true, candidates };
    }));
  }

  // These routes are not queued: STOP is read at the point their work begins.
  // It is read again after the adapter is ready, right before the host write.
  const writing = (call) => async (body, ctx) => {
    if (stopped()) return STOP_REFUSAL;
    const adapter = await ctx.adapter();
    if (stopped()) return STOP_REFUSAL;
    return { ok: true, result: await call(adapter, body) };
  };
  // What the board's health lines need from the host: whether protection is on ('none' when the
  // plan can't have it) and whether the default branch's head has any checks or pipeline. What the
  // host would not say is 'unknown'.
  async function hostFacts({ project }, ctx) {
    const { host, repo, connection } = recordOf(project);
    // On GitLab the plan and the gaps the key could read come along (the board adds the line for a
    // project with real users, which it knows from the settings).
    let more = {};
    const protection = async () => {
      try {
        // The narrow key, else (on the web API backend) the director's own, lent for this one read.
        const base = checkBaseUrl(connection.baseUrl ?? DEFAULT_GITLAB);
        let token = ctx.env?.GITLAB_TOKEN;
        if (host === 'gitlab' && token === undefined && backendOf(connection) === 'rest') token = (await borrow({ host: new URL(base).host, base, repoPath: repo }))?.key;
        const api = host === 'gitlab' ? gitlabApi({ baseUrl: base, token, ...via }) : undefined;
        const status = await protectionStatus({ host, repo, run, api, env: ctx.env });
        if (host === 'gitlab') more = { plan: status.plan, gaps: status.gaps };
        return status.on ? 'on' : (status.available ? 'unknown' : 'none');
      } catch { return 'unknown'; }
    };
    const ci = async () => {
      try {
        const adapter = await ctx.adapter();
        const branch = await defaultBranchOf(project, adapter);
        const has = await adapter.hasCi(await adapter.branchHead(branch), branch);
        awayLog.clear(project);
        // A project on either host with no CI has its checks run on this computer, and the result is posted to the host.
        return has ? 'present' : host === 'github' || host === 'gitlab' ? 'here' : 'none';
      } catch (error) {
        if (error?.code === 'HOST_UNREACHABLE') awayLog.set(project, gitlabBaseOf(recordOf(project)));
        return 'unknown';
      }
    };
    const [onOrNot, checks] = await Promise.all([protection(), ci()]);
    return { ok: true, protection: onOrNot, ci: checks, ...more };
  }
  const pass = (call) => async (body, ctx) => ({ ok: true, result: await call(await ctx.adapter(), body) });
  // Setup's routes act on a folder, not a registered project, and check it themselves. Plan and
  // status answer under STOP; apply is refused. Plan writes under STOP (ruling R19), but only
  // setup's own records: it starts the folder's run when there is none, stamps the card's shownAt
  // and keeps the shown card in setup/shown/. It changes nothing a step lists.
  const setup = setupRoutes({ now, stopped, stopRefusal: STOP_REFUSAL, stepsModule: setupSteps, userHome, spawn, writeSurvey: writeSetupSurvey, buildersWith: { live: true, ...(signInCheck ? { check: signInCheck } : {}) } });
  // The baseline from the private note (scripts/measures/baseline.js): per computer, no project.
  // Under STOP, in a project's folder the STOP guard refuses scripts/measures/cli.js, so the front
  // desk can't reach it; a request that arrives all the same may get its card, but nothing is
  // recorded until STOP is lifted.
  const measures = baselineRoutes({ now, stopped, stopRefusal: STOP_REFUSAL });
  // Uninstall's routes (scripts/setup/uninstall.js): plan and status answer under STOP; apply is
  // refused, and starts the apply's own process only after the director's signed Remove it on the
  // card naming the list the helper works out again (ruling R116). When the list stops the helper,
  // it stops once the apply has finished: after the status answer that says so, or, when no one
  // asks, a while after.
  const uninstall = uninstallRoutes({ now, stopped, userHome, run, spawn, stopHelper: () => { Promise.resolve().then(() => onStop(close)).catch(() => {}); } });
  // Updating Wheelhouse (scripts/update/routes.js): plan, apply, status and answer for `scripts/update/cli.js`. Plan and status
  // answer under STOP with a line; apply is refused there, from a feature session, and for a plan that was not the last one shown.
  // The job starts in a process of its own, as uninstall's does. A test gives `updateSeams` for the outside it would reach.
  const update = updateRoutes({ now, stopped, userHome, run, spawn, updateHeld, ...updateSeams });
  // --- the desk (scripts/desk/, spec 5): every front end reads and changes Wheelhouse through these three ---
  // The acts that are answered under STOP, beside a signed record, which /state/record takes under STOP too.
  const DESK_STOP_ACTS = ['all-stop', 'lift-all-stop'];
  const STOP_SETTERS = ['prompt', 'mod', 'helper', 'runbook'];
  function deskOf(project, body, ctx) {
    const folder = typeof body.cwd === 'string' ? body.cwd : readProject(project)?.folder;
    const source = fileSource(project, { cwd: folder, client: helperClient({ address, timeout: HELPER_WAIT_MS }), now, fresh: true });
    const tried = (fn) => async (arg) => {
      try {
        return await fn(arg);
      } catch (error) {
        return { ok: false, refused: error instanceof Error ? error.message : 'the request failed' };
      }
    };
    const recorder = {
      record: tried(async ({ event, target, profile }) => (profile
        ? profileRoute(doProfileRecord)({ event }, await profileContext())
        : doRecord({ project, event, ...(target === undefined ? {} : { target }) }, ctx))),
      write: tried(({ kind, data }) => doWrite({ project, kind, data }, ctx, { own: data?.proof !== undefined })),
      setStop: tried(async ({ by }) => {
        setStop({ by: STOP_SETTERS.includes(by) ? by : 'helper', now });
        stopEngines().catch(() => {});
        return { ok: true };
      }),
      liftStop: tried(async () => { liftStop(); return { ok: true }; }),
      chatClick: tried((click) => doChatClick({ project, ...click }, ctx)),
      confirm: tried((asked) => doConfirm({ project, ...asked }, ctx)),
      askPair: tried(async (client) => ({ ok: true, ...askToPair(client, { now }) })),
      safekeeping: tried(({ action }) => doSafekeeping({ project, action }, ctx)),
    };
    return deskCore({ source, recorder, now, clients: pairedClients });
  }
  const deskRoute = (op) => async (body, ctx) => {
    const version = checkVersion(body);
    if (!version.ok) return { ok: false, v: DESK_VERSION, refused: version.refused };
    const { project } = body;
    const core = deskOf(project, body, ctx);
    const inQueue = (fn) => oneAtATime(`state:${project}`, async () => {
      await ensureStateClone(project, ctx);
      return fn();
    });
    if (op === 'read') return inQueue(() => core.read(body.view, body.args ?? {}));
    if (op === 'watch') return inQueue(() => core.watch(body.cursor ?? null));
    const { command, args = {}, evidence } = body;
    // The form is read only for a command that needs evidence: any other ignores what it was sent with.
    const signed = needsEvidence(command) && evidence?.form === 'signed';
    const held = () => stopped() && !DESK_STOP_ACTS.includes(command) && !signed;
    if (held()) return { ...STOP_REFUSAL, v: DESK_VERSION };
    // All stop is never queued behind anything.
    if (command === 'all-stop') return core.act(command, args, evidence);
    // STOP is checked again once the act's turn comes, as it may have been set while it waited.
    return inQueue(() => (held() ? { ...STOP_REFUSAL, v: DESK_VERSION } : core.act(command, args, evidence)));
  };

  // The build engine's runs (scripts/engine/routes.js): served under /engine/ and /broker/, outside any one
  // project's context, since a step knows its run and not its project; each route finds the project from the run.
  const engineRun = engineRoutes({
    refresh: (project) => (refreshMirror ?? refreshFetchMirror)(project),
    baseOf: (project) => (baseOfMirror ?? baseOfFetchMirror)(project),
    briefOf: (project) => buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now }).brief,
    projects: () => registeredProjects().map(({ project, record }) => ({ project, folder: record.folder })),
    engineFor: (project) => {
      try { return engineFor(project); } catch { return null; }
    },
    ordersDir: (project) => path.join(engineDirOf(stateDir(project)), 'orders'),
    write: (project, kind, data) => engineWrite(project, kind, data),
    held: stopped,
    moving: holdsWork,
    now,
    // A run's review is trusted only from the installed pack: the one built into the engine's folder, against the
    // copy Archon froze for the run, under its `project` folder.
    digests: { installed: () => packTreeDigest(path.join(engineDir(), 'pack')), captured: (root) => packTreeDigest(path.join(root, 'project')) },
    comment: async (project, args) => (await (await contextFor(project)).adapter()).verdictComment(args),
    host: {
      // The run's worktree is inside the project's folder; its own branch is the one sent, as a session's push is.
      push: async (project, { dir }) => {
        try {
          const branch = typeof dir === 'string' ? branchOf(dir) : null;
          if (!branch) return { ok: false, refused: 'the worktree has no branch of its own' };
          const pushed = await oneAtATime(`push:${project}`, async () => doPush({ project, dir, refspec: branch, byFolder: true }, await contextFor(project)));
          return pushed.ok ? { ok: true, branch } : pushed;
        } catch (error) {
          return { ok: false, refused: error instanceof Error ? error.message : 'the branch wasn\'t pushed' };
        }
      },
      // Opens the branch's pull request, or updates the open one, and gives its number, address and head.
      open: async (project, { branch, title, body }) => {
        const adapter = await (await contextFor(project)).adapter();
        const open = (await adapter.openRequests()).find((r) => r.branch === branch && !r.fork);
        let number = open?.number;
        if (number) await adapter.updatePr({ number, title, body: removeProvenance(body) });
        else number = (await adapter.openPr({ head: branch, base: await defaultBranchOf(project, adapter), title, body: removeProvenance(body) })).number;
        const url = recordOf(project).host === 'local' ? null : `https://github.com/${recordOf(project).repo}/pull/${number}`;
        return { pr: number, url, head: await adapter.branchHead(branch) };
      },
      // A project in git alone is named after its own mirror, with no owner: Archon's workspace is mirrors/<project>.
      repo: (project) => (recordOf(project).host === 'local' ? project : recordOf(project).repo),
      repoHost: (project) => mergeRepoOf(recordOf(project))?.host ?? null,
      local: (project) => recordOf(project).host === 'local',
      // The host's preview of the commit, or null.
      previewUrl: async (project, sha) => {
        const url = await (await (await contextFor(project)).adapter()).previewUrl(sha);
        return typeof url === 'string' ? url : null;
      },
    },
    // What built an engine run's pull request: Archon's pinned release and the installed pack's digest.
    provenance: (project, { branch }) => engineWrite(project, 'provenance', { branch, provenance: engineProvenance({ packDigest: packTreeDigest(path.join(engineDir(), 'pack')) }) }),
    // A red main line's fix (section 7.7): the open red-main incident, the fix's changes from the helper's own mirror,
    // and its merge through the helper's own gate as that incident's fix.
    incidentOf: (project, id) => {
      const views = buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
      return (views.incidents?.open ?? []).find((i) => i.kind === 'red-main' && i.id === id) ?? null;
    },
    changesOf: async (project, { pr, head }) => {
      const ctx = await contextFor(project);
      const defaultBranch = await defaultBranchOf(project, await ctx.adapter());
      const changes = await readChanges({ project, number: pr, headSha: head, defaultBranch }, ctx);
      return changes ? { paths: changes.paths, config: changes.config } : null;
    },
    merge: async (project, call) => {
      try {
        const ctx = await contextFor(project);
        return await oneAtATime(`merge:${project}`, () => doMerge({ project, number: call.pr, stop: false, bypass: false }, ctx, { fixCall: call }));
      } catch (error) {
        return { ok: false, refused: error instanceof Error ? error.message : 'the helper\'s gate didn\'t add the fix' };
      }
    },
    checkTook: (project, { head, work }) => checksOf(project)?.took(head, work),
    mainCheck: (project) => mainCheck(project),
  });

  // What a project's checks go by, from the host and the default branch and never from a change or a folder. What the
  // default branch says is read once for each of its heads. Null on a host that takes no status.
  const checksRead = new Map();
  // `given` is the context the caller already holds (a merge's own, which after a key cut falls back to the director's sign-in).
  async function checksFacts(project, given = null) {
    const { host } = recordOf(project);
    if (host !== 'github' && host !== 'gitlab' && host !== 'local') return null;
    const ctx = given ?? await contextFor(project);
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const main = await adapter.branchHead(defaultBranch);
    let read = checksRead.get(project);
    if (read?.main !== main) {
      read = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, keyed, must }) => {
        const { head } = await defaultHistory(must, defaultBranch);
        const config = await checksConfig({ git: (args) => keyed('git', args, { cwd: mirror, input: '' }), ref: BASE_REF });
        // The host's own CI files: GitHub's workflows folder, or GitLab's pipeline file.
        const workflows = await must(['ls-tree', '-r', '--name-only', BASE_REF, '--', host === 'gitlab' ? '.gitlab-ci.yml' : '.github/workflows'], 'listing the workflows');
        // The finder reads the default branch itself, never the folder, where a person's unfinished work could be.
        const files = (await must(['ls-tree', '-r', '-z', '--name-only', BASE_REF], 'listing the default branch')).split('\0').filter(Boolean);
        const texts = {};
        for (const file of ['package.json', 'Makefile'].filter((f) => files.includes(f))) texts[file] = await must(['show', `${BASE_REF}:${file}`], `reading ${file}`);
        return { main: head, config, hasWorkflows: workflows.trim() !== '', finder: findCommand({ config, list: () => files, read: (file) => texts[file] ?? null }) };
      }));
      checksRead.set(project, read);
    }
    // Until the default branch names a command, the one the record keeps runs (spec 4.2).
    const named = checksSettings(read.config);
    const found = keptCommand(signedOf(project, 'checks-found').map((e) => e.data));
    const keptOnly = named.testCommand === null && found !== null;
    const settings = keptOnly ? { ...named, testCommand: found.testCommand, prepare: named.prepare ?? found.prepare } : named;
    const contexts = await adapter.checkContexts(read.main);
    // The rules matter only once something else reports or the setting says the host: until then the checks run here whatever they say.
    const ownOnly = settings.where !== 'host' && !read.hasWorkflows && contexts.every((c) => isOwnContext(c.name));
    const required = ownOnly ? [] : await adapter.requiredChecks(defaultBranch).catch(() => null);
    return {
      setting: settings.where, host, contexts, hasWorkflows: read.hasWorkflows, required, main: read.main, settings, digest: commandDigest(settings.testCommand),
      notCounting: notCounting(signedOf(project, 'checks-state').map((e) => e.data)), finder: read.finder, keptOnly,
    };
  }
  const checksRunHere = (project, facts) => whereNow(project, facts) === 'here';
  // The project's records of a kind this computer signed, oldest first.
  function signedOf(project, kind) {
    const enrolled = ownKeyOnly();
    return listEvents(stateDir(project), { report: () => {} })
      .filter((e) => e.kind === kind && verify(e, enrolled))
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  }
  const signedChecks = (project) => signedOf(project, 'check');
  // What the merge condition reads for a head. What can't be read counts as checks that run here with none passed, so a
  // merge is refused rather than let through; only a project whose checks are known to run on the host goes as before.
  async function checkPermit(project, head, ctx = null) {
    const { host } = recordOf(project);
    if (host !== 'github' && host !== 'gitlab' && host !== 'local') return { checksHere: false };
    let facts;
    try {
      facts = await checksFacts(project, ctx);
    } catch (error) {
      if (error instanceof LookRefusal) throw error;
      return { checksHere: true, check: null, digest: null, notCounting: false, unread: true };
    }
    if (!checksRunHere(project, facts)) return { checksHere: false };
    const check = signedChecks(project).filter((e) => e.data?.commit === head && e.data?.command === facts.digest).at(-1) ?? null;
    return { checksHere: true, check, digest: facts.digest, notCounting: facts.notCounting };
  }
  // The main line's latest counted check, for the fix lane, where there is no job on the host to run again. A check that
  // ran on a head doesn't count: only a clean run stands for the main line.
  async function mainCheck(project) {
    try {
      const facts = await checksFacts(project);
      if (facts === null || !checksRunHere(project, facts)) return { ok: true, here: false };
      const latest = signedChecks(project).filter((e) => e.data?.commit === facts.main && e.data?.command === facts.digest && e.data?.clean === true).at(-1) ?? null;
      return { ok: true, here: true, green: checkCounts(latest, facts.main, facts.digest, ownKeyOnly(), { notCounting: facts.notCounting }), rerun: false };
    } catch {
      return { ok: false, refused: 'where the project\'s checks run couldn\'t be read' };
    }
  }

  // Whether the project's main line reads green: its default branch's head's checks, from the host (true, false, or
  // null when they can't be read or are still running). A red-main incident ends only on a true.
  async function mainGreen(project) {
    try {
      const adapter = await (await contextFor(project)).adapter();
      const head = await adapter.branchHead(await defaultBranchOf(project, adapter));
      const { state } = await adapter.ciState(head);
      return state === 'success' ? true : state === 'failure' ? false : null;
    } catch {
      return null;
    }
  }
  // The runs All stop cancelled, from its notes in the project's record.
  function stoppedRunsOf(project) {
    try {
      return listEvents(stateDir(project), { report: () => {} })
        .filter((e) => e.kind === 'note' && e.data?.about === 'all-stop' && Array.isArray(e.data.cancelled))
        .flatMap((e) => e.data.cancelled.map((c) => c?.runId).filter((id) => typeof id === 'string'));
    } catch {
      return [];
    }
  }

  // The engine's fetch mirror (Archon design, section 12.4, as check 76 ran it): no GitHub key ever leaves the helper,
  // so Archon's git reads come from a bare mirror in the engine's folder, which the project's `url.<mirror>.insteadOf`
  // rule points git at. The helper fetches the host's branches and pull-request heads into its own mirror with the
  // connection's key, then copies them into the engine's mirror with no key. The engine's mirror names no remote.
  const fetchMirrorOf = (project) => path.join(engineDir(), 'mirrors', `${project}.git`);
  // A run's record is trusted only from the installed pack, as a review is.
  const fromInstalledPack = (run) => {
    const installed = packTreeDigest(path.join(engineDir(), 'pack'));
    return Boolean(installed && run?.source) && packTreeDigest(path.join(run.source, 'project')) === installed;
  };

  // The merge queue's own folder (check 81): the fetch mirror brought up to date, then checked out under the engine
  // folder with the project's settings and only this helper's socket opened.
  async function ownQueueFolder(project) {
    const fresh = await (refreshMirror ?? refreshFetchMirror)(project);
    if (!fresh?.ok) return { ok: false, refused: fresh?.refused ?? 'the fetch mirror could not be brought up to date' };
    return prepareQueueFolder({ project, remoteUrl: recordOf(project)?.remoteUrl, mirror: fetchMirrorOf(project), socket: address, run });
  }
  // The commit the fetch mirror holds as the project's default branch, which Archon makes a run's worktree from; the
  // checks that guard a run's change begin it there. Read in the mirror, which no session can reach.
  async function baseOfFetchMirror(project) {
    const base = await (await (await contextFor(project)).adapter()).defaultBranch();
    if (typeof base !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(base) || base.includes('..')) return null;
    // In the mirror's queue, so a fetch into it can't move the branch between the refresh and the read.
    return oneAtATime(`mirror:${project}`, async () => {
      const read = await local(fetchMirrorOf(project))([...NO_HOOKS, 'rev-parse', '--verify', '-q', `refs/heads/${base}^{commit}`]);
      return read.code === 0 && FULL_SHA.test(read.stdout.trim()) ? read.stdout.trim() : null;
    });
  }
  async function refreshFetchMirror(project) {
    const ctx = await contextFor(project);
    const pulls = recordOf(project).host === 'gitlab' ? 'refs/merge-requests/*/head' : 'refs/pull/*/head';
    const into = fetchMirrorOf(project);
    try {
      return await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ mirror, keyed }) => {
        const refusal = await mirrorRefusal(mirror, keyed);
        if (refusal) return { ok: false, refused: refusal };
        const fetched = await keyed('git', [
          ...NO_HOOKS, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--prune', REMOTE,
          '+refs/heads/*:refs/wheelhouse/engine/heads/*', `+${pulls}:refs/wheelhouse/engine/pull/*/head`,
        ], { cwd: mirror, input: '' });
        if (fetched.code !== 0) return { ok: false, refused: 'the host\'s branches could not be fetched' };
        const copy = local(into);
        if (!fs.existsSync(path.join(into, 'HEAD'))) {
          fs.mkdirSync(into, { recursive: true, mode: 0o700 });
          if ((await copy([...NO_HOOKS, 'init', '-q', '--bare'])).code !== 0) return { ok: false, refused: 'the fetch mirror could not be made' };
        }
        // From the helper's own mirror on this computer, read strictly, as a folder's push is.
        const copied = await gitIn({ GIT_NO_LAZY_FETCH: '1', GIT_ATTR_NOSYSTEM: '1' }, FOLDER_MS, 'local')('git', [
          ...NO_HOOKS, '-c', 'core.fsmonitor=false', '-c', 'protocol.file.allow=always',
          'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--prune', '--upload-pack=git upload-pack --strict', mirror,
          '+refs/wheelhouse/engine/heads/*:refs/heads/*', '+refs/wheelhouse/engine/pull/*:refs/pull/*',
        ], { cwd: into });
        if (copied.code !== 0) return { ok: false, refused: 'the fetch mirror could not be brought up to date' };
        // Its HEAD names the host's default branch, which Archon takes as the base of a run's worktree.
        const base = await (await ctx.adapter()).defaultBranch();
        if (typeof base !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(base) || base.includes('..')) return { ok: false, refused: 'the host\'s default branch could not be read' };
        const headed = await copy([...NO_HOOKS, 'symbolic-ref', 'HEAD', `refs/heads/${base}`]);
        return headed.code === 0 ? { ok: true } : { ok: false, refused: 'the fetch mirror\'s default branch could not be set' };
      }));
    } finally {
      tidyAfterAnswer(project, ctx);
    }
  }

  // The broker (scripts/engine/broker/): every gh call Archon makes, placed by the folder it came from, the project's
  // own or its merge queue's (queue-folder.js). Either way the call meets the same rules.
  const placeEngineCall = (cwd) => {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return null;
    const projects = registeredProjects();
    const queued = queueProjectOf(cwd, projects.map(({ project }) => project));
    const found = projects.find(({ project, record }) => project === queued || (typeof record?.folder === 'string' && isInsideFolder(record.folder, cwd)));
    return found ? { project: found.project, folder: found.record.folder, repo: found.record.repo, ...(found.record.host === 'local' ? { noHost: true } : {}), ...(found.project === queued ? { queue: true } : {}) } : null;
  };
  // The rules' context for a call (rules.js brokerDecision): the push rules for every call, and for a verdict or a
  // merge the signed review and approval of its head, the incident and whether the work needs the director's approval.
  async function brokerPermit(project, call) {
    const ctx = await contextFor(project);
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const base = { stop: stopped(), lockHeld: await lockHeld(project, ctx), defaultBranch };
    // A re-run of failed jobs (section 7.7): whether a red-main incident is open, and the run's branch as the host says.
    if (call.kind === 'rerun') {
      const views = buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
      let runBranch = null;
      try {
        const got = await run(toolPath('gh'), ['run', 'view', String(call.run), '--repo', recordOf(project).repo, '--json', 'headBranch'], { env: ctx.env });
        runBranch = got.code === 0 ? JSON.parse(got.stdout)?.headBranch ?? null : null;
      } catch {
        runBranch = null;
      }
      return { ...base, redMain: openRedMain(views) !== null, runBranch };
    }
    if ((call.kind !== 'merge' && call.kind !== 'verdict') || !Number.isInteger(call.pr) || typeof call.sha !== 'string') return base;
    await oneAtATime(`state:${project}`, () => ensureStateClone(project, ctx));
    const enrolled = ownKeyOnly();
    const views = buildViews(listEvents(stateDir(project), { report: () => {} }), enrolled, { now });
    const { review, approval } = await gateRecords({ project, number: call.pr, headSha: call.sha, views, adapter }, ctx);
    let guardrail = true;
    let paths = null;
    try {
      const changes = await readChanges({ project, number: call.pr, headSha: call.sha, defaultBranch }, ctx);
      guardrail = classifyChange({ paths: changes.paths, config: changes.config }).touchesGuardrails;
      ({ paths } = changes);
    } catch (error) {
      if (error instanceof LookRefusal) throw error;
    }
    // Whether the work is shown first comes from the run that opened the pull request; one no run of the helper's
    // opened needs the director's approval, as shown-first work does.
    const opened = engineRun.openedOf(project, call.pr);
    const checked = call.kind === 'merge' ? await checkPermit(project, call.sha, ctx) : {};
    // The director's decisions on the piece hold a merge here as at the gate (design section 6.4). Read from the pull request's
    // branch as the host says; one that can't be read is `null`, which the rules refuse. A restore is exempt, as in doMerge.
    let decisions;
    if (call.kind === 'merge') {
      decisions = null;
      try {
        const pr = await adapter.prState(call.pr);
        // An answer from the host that names no branch is a pull request of no feature (only the run that opened it can say
        // its work); only an answer that is no pull request, or an error, leaves the decisions unread.
        if (pr !== null && typeof pr === 'object') {
          const headRef = typeof pr.headRef === 'string' ? pr.headRef : '';
          // Exempt only a restore pull request that checks out as one (the check doMerge makes), never one named like it.
          let verified = false;
          if (RESTORE_BRANCH.test(headRef) && !opened) {
            try { verified = (await isRestoreMerge({ project, number: call.pr, pr }, ctx)).ok === true; } catch { verified = false; }
          }
          if (verified) decisions = undefined;
          else {
            // The work its branch names and the work the engine's run opened it for: when both are there and differ, the decisions
            // of both hold it.
            const works = [...new Set([FEATURE_BRANCH.exec(headRef)?.[1], typeof opened?.work === 'string' ? opened.work : undefined].filter((w) => w !== undefined))];
            decisions = { work: works.join(' and '), waiting: works.flatMap((work) => decisionsHolding(project, views, work, review)) };
          }
        }
      } catch { /* unreadable: the rules refuse */ }
    }
    return { ...base, enrolled, review, approval, incident: incidentFor(views, call.pr), shownFirst: opened ? opened.showFirst === true : true, level: opened?.level ?? null, guardrail, ...checked, ...(decisions === undefined ? {} : { decisions }), stop: stopped() };
  }
  const broker = brokerRoutes({
    placeOf: placeEngineCall,
    permit: brokerPermit,
    forward: async (project, argv, { cwd, stdin }) => run(toolPath('gh'), argv, { env: (await contextFor(project)).env, input: stdin, cwd }),
    refresh: (project) => refreshFetchMirror(project),
    queueCall: async (place, argv, stdin) => queueCall({
      argv, stdin, repo: place.repo, ready: engineRun.readyAll(place.project),
      artefacts: path.join(archonHome(), 'workspaces', 'mirrors', place.project, 'artifacts', 'runs'),
    }),
    note: async (project, words) => doWrite({ project, kind: 'note', data: { about: 'engine', words } }, await contextFor(project)),
  });

  const routes = {
    ...setup,
    ...measures,
    ...uninstall,
    ...update,
    ...engineRun.routes,
    ...broker,
    // A placeholder so the route exists: /stop/set is handled in `handle`, before the project lookup.
    '/stop/set': () => ({ ok: true }),
    // A placeholder as well: /helper/retire is handled in `handle`, since the helper closes once its answer has gone.
    '/helper/retire': () => ({ ok: true }),
    '/runbook/cut-access': signedIn(clicked(2, doCutAccess)),
    '/runbook/restore-main': signedIn((body, ctx) => doRestoreMain(body, ctx)),
    '/runbook/restore-merge': signedIn((body, ctx) => oneAtATime(`merge:${body.project}`, () => doRestoreMerge(body, ctx))),
    '/runbook/restore-state': signedIn(clicked(4, doRestoreState)),
    '/runbook/contain': signedIn(clicked(5, doContain)),
    '/runbook/candidates': signedIn(doCandidates),
    '/push': (body, ctx) => oneAtATime(`push:${body.project}`, () => doPush(body, ctx)),
    '/pull': (body, ctx) => doPull(body, ctx),
    '/base/fetch': (body, ctx) => doFetchBase(body, ctx),
    '/merge': (body, ctx) => oneAtATime(`merge:${body.project}`, () => doMerge(body, ctx)),
    '/pr/merge-release': (body, ctx) => oneAtATime(`merge:${body.project}`, () => doMergeRelease(body, ctx)),
    '/local/undo': (body, ctx) => doUndo(body, ctx),
    '/undo': (body, ctx) => doUndo(body, ctx),
    '/local/move': (body) => askMove(body),
    '/compact-window': (body, ctx) => oneAtATime(`compact:${body.project}`, () => doCompactWindow(body, ctx)),
    '/decisions/batch': (body, ctx) => oneAtATime(`decisions:${body.project}`, () => doDecisionBatch(body, ctx)),
    '/host/public': (body, ctx) => doHostPublic(body, ctx),
    // Answered before the project's context is made (see the handler), so it needs no host sign-in.
    '/alert': (body) => doAlert(body),
    '/alerts/ntfy': (body) => oneAtATime('alerts', () => doAlertsNtfy(body)),
    '/alerts/telegram': (body) => oneAtATime('alerts', () => doAlertsTelegram(body)),
    '/alerts/status': () => doAlertsStatus(),
    '/alerts/off': (body) => oneAtATime('alerts', () => doAlertsOff(body)),
    '/engine-switch': (body, ctx) => oneAtATime(`switch:${body.project}`, () => doEngineSwitch(body, ctx)),
    '/review/run': async (body, ctx) => {
      try {
        return await doReviewRun(body, ctx);
      } finally {
        tidyAfterAnswer(body.project, ctx);
      }
    },
    // Opens the project's private record, making it the first time.
    '/state/clone': stateRoute(async () => ({ ok: true })),
    '/state/write': stateRoute(doWrite, { write: true }),
    '/session/mark': stateRoute(doSessionMark, { write: true }),
    '/session/note': stateRoute(doSessionNote, { clone: false, write: true }),
    '/session/seat': stateRoute(doSessionSeat, { clone: false }),
    '/crew/page': stateRoute(doCrewPage, { clone: false }),
    '/crew/helm': stateRoute(doCrewHelm, { clone: false, write: true }),
    '/cards/chat-click': stateRoute(doChatClick, { write: true }),
    '/cards/hook-shown': stateRoute(doHookShown),
    '/cards/hook-click': async (body, ctx) => {
      const { after, ...said } = await stateRoute(doHookClick)(body, ctx);
      // What follows the click outside the state's queue: an undo, Keep it, the lock once the settings are confirmed.
      return typeof after === 'function' ? { ...said, ...(await after()) } : said;
    },
    '/cards/earnable': stateRoute(doEarnable),
    '/cards/apply': stateRoute(doApplyClicks, { write: true }),
    '/cards/hook-auto': stateRoute(doHookAuto),
    '/state/record': signedIn(stateRoute(doRecord)),
    '/desk/read': deskRoute('read'),
    '/desk/act': deskRoute('act'),
    '/desk/watch': deskRoute('watch'),
    '/state/column-ready': stateRoute(doColumnReady, { write: true }),
    '/premium/card': stateRoute(doPremiumCard, { write: true }),
    '/premium/check': doPremiumCheck,
    '/premium/state': stateRoute(doPremiumState),
    '/premium/failed': stateRoute(doPremiumFailed, { write: true }),
    // The private record has no remote, so there is nothing to pull or push (design section 24.3 item 2).
    '/state/sync': stateRoute(async () => ({ ok: true, pulled: 0, unpushed: 0 })),
    '/state/import': stateRoute(doStateImport, { write: true }),
    // With `cards`, the card events too, every one the state holds: the board numbers its list
    // from them, and the front desk's `again <n>` must find the board's card n. `stop` says STOP is
    // on, for the front desk in the sandbox, which can't read it, to offer the Lift STOP card. With `answers`, the
    // card-answer events, for the front desk's `views work` to tell a feature the director's Not now
    // holds. Read-only, so STOP lets it through.
    // A stuck work's card, written for the watcher (scripts/watcher/stuck-cards.js) when the Bosun closed its stuck wake
    // idle without asking. The helper makes the question from its own reading of the state and holds the pass itself, so
    // no caller names a foreman question's words or id.
    '/state/stuck-card': stateRoute(async ({ project, work }, ctx) => {
      if (typeof work !== 'string' || !SLUG.test(work)) refuse('the work must be named');
      // The phase and the time come from the watcher's own record of the stuck work, never from the request.
      const stuck = recentStuck(project, work, { now });
      if (stuck === null) return { ok: true, skipped: 'the watcher has not recorded this work as stuck' };
      const events = listEvents(stateDir(project), { report: () => {} });
      const views = buildViews(events, readEnrolled(), { now });
      // The work's pull request is the one its worktree keeps; a worktree that can't be read leaves the plain restart option.
      let pr = null;
      try { pr = readPrRecord(worktreeOf(project, views, work))?.pr ?? null; } catch { /* none */ }
      const made = stuckCardFor(views, { work, phase: stuck.phase, still: Math.max(0, Math.min(stuck.still, 1e10)), pr });
      if (made.skip !== undefined) return { ok: true, skipped: made.skip };
      const pass = crypto.randomUUID();
      foremanRuns.set(pass, project);
      try {
        return await doWrite({ project, kind: 'question', data: made.data, foreman: pass }, ctx);
      } finally {
        foremanRuns.delete(pass);
      }
    }, { write: true }),
    // The question a director's "fix it" or "ship it" about work with an open pull request puts to the Bosun, for the
    // front desk. The helper checks that the work exists and has an open pull request (the one its worktree keeps) and
    // makes the question in fixed words from its own reading; the caller supplies no text.
    '/state/work-card': stateRoute(async ({ project, work }, ctx) => {
      if (typeof work !== 'string' || !SLUG.test(work)) refuse('the work must be named');
      const events = listEvents(stateDir(project), { report: () => {} });
      const views = buildViews(events, readEnrolled(), { now });
      let kept = null;
      try { kept = readPrRecord(worktreeOf(project, views, work)); } catch { /* none */ }
      const made = workCardFor(views, { work, pr: kept?.pr ?? null, merged: kept?.merged === true, stuck: recentStuck(project, work, { now }) !== null, now: now() });
      if (made.skip !== undefined) return { ok: true, skipped: made.skip };
      const pass = crypto.randomUUID();
      foremanRuns.set(pass, project);
      try {
        return await doWrite({ project, kind: 'question', data: made.data, foreman: pass }, ctx);
      } finally {
        foremanRuns.delete(pass);
      }
    }, { write: true }),
    '/state/views': stateRoute(async ({ project, cards, answers }) => {
      const views = await writeViews(project, { now });
      const events = cards === true || answers === true ? listEvents(stateDir(project), { report: () => {} }) : [];
      return {
        ok: true,
        views,
        // The names the project goes by, which the front desk's plain words leave alone: it can't read the project's record.
        names: namesOf(project),
        // Whether the new engine can build the project (scripts/engine/switch.js), for the foreman's queue.
        engineOn: engineReady(project),
        ...(stopped() ? { stop: true, allStopped: stillRunning(wheelhouseHome(), project) } : {}),
        ...(cards === true ? { cards: events.filter((e) => e.kind === 'card') } : {}),
        ...(answers === true ? { answers: events.filter((e) => e.kind === 'card-answer') } : {}),
      };
    }),
    // The label of a question's verified answer, from the views alone, else null. Reading is free under STOP; saying an answer
    // needs no change (noChange) writes a small marker, so STOP refuses it.
    '/state/answer': stateRoute(async ({ project, questionId, noChange, applied, cwd }, ctx) => {
      if (typeof questionId !== 'string' || questionId === '') refuse('the question id must be text');
      const marking = noChange === true || applied === true;
      if (noChange === true && applied === true) refuse('say the answer is applied or needs no change, not both');
      if (marking && stopped()) return STOP_REFUSAL;
      const views = await writeViews(project, { now });
      const { questions } = views;
      const label = Object.hasOwn(questions ?? {}, questionId) ? questions[questionId]?.answer?.label : undefined;
      // The piece's own pull request as the host shows it: the number its worktree keeps is the session's word, so the host's
      // branch for it must be the piece's feature branch, whose worktree sits where the state records it. Null for any other.
      const ownPr = async (own) => {
        const adapter = await ctx.adapter();
        const worktree = worktreeOf(project, views, own);
        const kept = readPrRecord(worktree);
        const pr = kept?.pr === undefined ? null : await adapter.prState(kept.pr);
        const branch = branchOf(worktree);
        return pr?.state === 'open' && branch !== null && pr.headRef === branch && FEATURE_BRANCH.exec(pr.headRef)?.[1] === own ? { adapter, pr } : null;
      };
      // The first time the work's own session reads an answer, the head its pull request has is kept: the answer asks for a new
      // head, so a review of this one never stands in for the rework (decisionsWaiting). Best effort; none kept, the rule of the
      // review's time alone holds.
      if (!marking && typeof label === 'string' && typeof cwd === 'string') {
        try {
          const own = workOfFolder(project, cwd);
          const at = questions[questionId]?.answer?.at;
          if (own !== null && questions[questionId]?.question?.data?.work === own && readAnswerHeads(headsDir(project), [questionId])[questionId]?.at !== at) {
            const found = await ownPr(own);
            if (found !== null) markAnswerHead(headsDir(project), questionId, at, found.pr.headSha);
          }
        } catch { /* none kept */ }
      }
      // The session says the answer needs no change, or that the change it asks for is pushed: the merge's hold on that answer
      // lets go (scripts/gate/open-questions.js).
      if (marking) {
        // Only the work's own session may say so: the work is placed from the folder the state records for a feature, never
        // from the request's word.
        const own = typeof cwd === 'string' ? workOfFolder(project, cwd) : null;
        if (own === null || questions?.[questionId]?.question?.data?.work !== own) refuse('only the session working on this question\'s work can say its answer is applied or needs no change');
        const at = Object.hasOwn(questions ?? {}, questionId) ? questions[questionId]?.answer?.at : undefined;
        if (typeof label !== 'string') refuse('there is no answer to that question to mark as applied');
        // An answer other than the recommendation the piece was built on always asks for rework: it is marked once that is pushed.
        const recommended = questions?.[questionId]?.question?.data?.recommendation;
        if (noChange === true && typeof recommended === 'string' && label !== recommended) {
          refuse(`the director chose "${label}", not your recommendation "${recommended}", so its answer is marked with --applied once the rework is pushed, never as needing no change`);
        }
        if (!markHandled(handledDir(project), questionId, at)) refuse('there is no answer to that question to mark as applied');
        // The pull request no longer waits on this decision on the host, if nothing else holds it. The host's word is a hint only.
        try {
          const found = await ownPr(own);
          if (found !== null) await markDecisionStatus({ project, adapter: found.adapter, sha: found.pr.headSha, work: own, views, waiting: decisionsHolding(project, views, own, null) });
        } catch { /* the gate holds the merge whatever the host shows */ }
      }
      // How the director answered, for the decision record the piece keeps (design section 6.6): `option` is the label chosen
      // ('' for their own words), `private` the mark that keeps it out of the project. Read from the signed record alone, and
      // only on a plain read: marking an answer applied or needing no change says nothing more.
      let decision = null;
      if (!marking) {
        try {
          const line = answerLine(questionId);
          const found = decisionsFrom(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly()).record.find((d) => d.line === line);
          if (found !== undefined) decision = { at: found.answer.at, option: found.answer.option, words: found.answer.words, private: found.answer.private === true };
        } catch { /* no record is made from what can't be read */ }
      }
      return { ok: true, answer: typeof label === 'string' ? label : null, ...(decision === null ? {} : { decision }) };
    }),
    // Opens the settings record, making it the first time.
    '/profile/clone': profileRoute(async () => ({ ok: true })),
    '/profile/write': profileRoute(doProfileWrite, { write: true }),
    '/profile/record': profileRoute(doProfileRecord),
    // The settings have no remote, so there is nothing to pull or push.
    '/profile/sync': profileRoute(async () => ({ ok: true, pulled: 0, unpushed: 0 })),
    '/profile/views': profileRoute(async () => ({ ok: true, views: await writeProfileViews({ now }) })),
    '/profile/import': profileRoute(doProfileImport, { write: true }),
    '/lock/take': lockRoute(async ({ project }, ctx) => ({
      ok: true, result: await takeLock({ project, push: pushFor(project, ctx), now, env: ctx.gitEnv }),
    }), { write: true, local: { taken: true, local: true } }),
    '/lock/take-over': lockRoute(async ({ project }, ctx) => {
      const click = takeOverClick(project);
      if (click === null) {
        // Nothing to act on: said as a plain take says it, with the lock as it stands.
        const current = await readLock({ project, env: ctx.gitEnv });
        return { ok: true, result: current === null || current.computer === computerId() ? { taken: false } : { taken: false, holder: current.computer, since: current.lastWriteAt } };
      }
      return { ok: true, result: await takeLock({ project, push: pushFor(project, ctx), now, env: ctx.gitEnv, over: click }) };
    }, { write: true, local: { taken: true, local: true } }),
    '/lock/touch': lockRoute(async ({ project }, ctx) => ({
      ok: true, result: await touchLock({ project, push: pushFor(project, ctx), now, env: ctx.gitEnv }),
    }), { write: true, local: { touched: true, local: true } }),
    '/lock/read': lockRoute(async ({ project }, ctx) => ({ ok: true, result: await readLock({ project, env: ctx.gitEnv }) }), { local: null }),
    '/pr/open': async (body, ctx) => {
      if (stopped()) return STOP_REFUSAL;
      const adapter = await ctx.adapter();
      const defaultBranch = await defaultBranchOf(body.project, adapter);
      // A request that names no base means the default branch, which only the helper reads.
      const base = body.base === undefined ? defaultBranch : body.base;
      if (base !== defaultBranch) return { ok: false, refused: PUSH_REFUSALS.prBase };
      const spelled = checkRefspec(body.head, defaultBranch);
      if (!spelled.allowed) return { ok: false, refused: spelled.refused };
      if (spelled.branch === STATE_BRANCH || spelled.branch === LOCK_BRANCH) return { ok: false, refused: PUSH_REFUSALS.ownRequests };
      if (/^feature\/by-hand-/.test(spelled.branch)) return { ok: false, refused: HAND_BRANCH_REFUSAL };
      const provenance = sessionProvenance({ project: body.project, sessionId: body.session });
      if (provenance === null) return { ok: false, refused: NO_PROVENANCE };
      // Data work comes with its data section (the proof note's), or with the reason there is none, so posting here directly
      // can't leave it out. Where the change can't be read (the branch or the mirror is not there), nothing is refused here.
      const dataRefused = await dataSectionMissing({ project: body.project, branch: spelled.branch, body: body.body }, ctx);
      if (dataRefused !== null) return { ok: false, refused: dataRefused };
      if (stopped()) return STOP_REFUSAL;
      // What built it is recorded in the signed state, never in the body (build-loop design, section 13: no pull
      // request names a model), and before the pull request opens, so the gate always finds it. A body that
      // carries a block of its own has it taken out.
      try {
        await oneAtATime(`state:${body.project}`, async () => {
          await ensureStateClone(body.project, ctx);
          await writeEvent({ project: body.project, event: makeEvent({ kind: 'provenance', data: { branch: spelled.branch, provenance }, now }), now });
          await freshViews(() => writeViews(body.project, { now }));
        });
      } catch {
        return { ok: false, refused: PROVENANCE_UNWRITTEN };
      }
      if (stopped()) return STOP_REFUSAL;
      const text = typeof body.body === 'string' ? removeProvenance(body.body) : body.body;
      return { ok: true, result: await adapter.openPr({ head: spelled.branch, base, title: body.title, body: text }) };
    },
    // The reviewed change of Wheelhouse's own update (update design, section 6.2): { project, release, commit, head, title,
    // body }. The branch must be the release's (or the undo's) for that very commit, which is all it records: that the
    // update opened it, for that release and commit, with no session and no model. What that record admits at the gate is
    // the gate's to say (isUpdateChange): only the marketplace's `ref` to that tag at that commit, and a release that is
    // not pins-only only on the director's card for it.
    '/pr/open-release': async (body, ctx) => {
      if (stopped()) return STOP_REFUSAL;
      const { release, commit } = body;
      if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) refuse('the release\'s commit must be written in full');
      if (typeof release !== 'string' || !RELEASE_TAG.test(release)) refuse('the release must be named by a plain tag');
      if (body.head !== releaseBranch(commit) && body.head !== undoBranch(commit)) return { ok: false, refused: 'the branch must be the release\'s or the undo\'s for that commit' };
      const adapter = await ctx.adapter();
      const defaultBranch = await defaultBranchOf(body.project, adapter);
      const spelled = checkRefspec(body.head, defaultBranch);
      if (!spelled.allowed) return { ok: false, refused: spelled.refused };
      try {
        await oneAtATime(`state:${body.project}`, async () => {
          await ensureStateClone(body.project, ctx);
          await writeEvent({ project: body.project, event: makeEvent({ kind: 'provenance', data: { branch: spelled.branch, provenance: { update: { release, commit } } }, now }), now });
          await freshViews(() => writeViews(body.project, { now }));
        });
      } catch {
        return { ok: false, refused: PROVENANCE_UNWRITTEN };
      }
      if (stopped()) return STOP_REFUSAL;
      const text = typeof body.body === 'string' ? removeProvenance(body.body) : body.body;
      const result = await adapter.openPr({ head: spelled.branch, base: defaultBranch, title: body.title, body: text });
      // A project kept on this computer has no host to merge on: the local queue's sweep takes the change once it is marked ready.
      if (recordOf(body.project).host === 'local' && Number.isInteger(result?.number)) {
        try {
          const opened = await adapter.prState(result.number);
          if (typeof opened?.headSha === 'string') engineRun.markReady(body.project, result.number, { head: opened.headSha, runId: `update-${commit.slice(0, 12)}`, work: 'update' });
        } catch { /* the change stays open; the next update asks again */ }
      }
      return { ok: true, result };
    },
    // Only from a session on this computer, as /pr/open; a new body has any block of its own taken out, and a
    // title alone leaves the body as it is.
    '/pr/update': (request, ctx) => {
      if (stopped()) return STOP_REFUSAL;
      const provenance = sessionProvenance({ project: request.project, sessionId: request.session });
      if (provenance === null) return { ok: false, refused: NO_PROVENANCE };
      return writing((a, { number, title, body }) => a.updatePr({
        number, title, body: typeof body === 'string' ? removeProvenance(body) : body,
      }))(request, ctx);
    },
    '/pr/state': signedIn(pass((a, { number }) => a.prState(number))),
    '/ci': pass((a, { sha }) => a.ciState(sha)),
    // Read-only, so STOP lets it through.
    '/test-merge': async (body, ctx) => {
      try {
        return await doTestMerge(body, ctx);
      } finally {
        tidyAfterAnswer(body.project, ctx);
      }
    },
    '/pr/update-branch': (body, ctx) => oneAtATime(`merge:${body.project}`, async () => {
      try {
        return await doUpdateBranch(body, ctx);
      } finally {
        await oneAtATime(`mirror:${body.project}`, () => dropRequestRefs(body.project, ctx));
        tidyAfterAnswer(body.project, ctx);
      }
    }),
    // Read-only, so STOP lets it through.
    '/pr/carried': async (body, ctx) => {
      try {
        return await doCarried(body, ctx);
      } finally {
        await oneAtATime(`mirror:${body.project}`, () => dropRequestRefs(body.project, ctx));
        tidyAfterAnswer(body.project, ctx);
      }
    },
    // Read-only, so STOP lets it through.
    '/pr/preview': doPreview,
    // Read-only, so STOP lets it through.
    // Serialised per branch only: no other request waits behind a data run (a pull request opening, another branch's run).
    '/data/check': (body, ctx) => oneAtATime(`data:${body.project}:${body.branch}`, () => doDataCheck(body, ctx)),
    '/config': async (body, ctx) => {
      try {
        return await doConfig(body, ctx);
      } finally {
        tidyAfterAnswer(body.project, ctx);
      }
    },
    // The foreman's act.js or wake.js (ruling R156), run outside the sandbox as a child process in
    // the project's main checkout, with no key or secret in its environment; it reaches the host
    // and the state through this helper, like any other caller. Answered under STOP: the scripts
    // say their own STOP holds. The answer is the child's exit code and output, scrubbed of the
    // connection's secrets as every answer is.
    // One foreman command at a time per project (final review, I2): act's handled list, its
    // worktrees and the sessions it starts are shared, and a retry sent while the first is still
    // running (the forwarder waits as long as the child runs; the foreman's Bash tool may give up
    // sooner) waits its turn, then finds what the first did. The key is the foreman's own, so it
    // never waits on the state:, merge:, mirror: or push: queues the child's own calls take.
    '/foreman/run': ({ project, script, argv, launched }) => oneAtATime(`foreman:${project}`, async () => {
      const why = foremanRequestRefusal({ script, argv, launched });
      if (why !== null) refuse(why);
      let result;
      const pass = crypto.randomUUID();
      foremanRuns.set(pass, project);
      try {
        result = await run(process.execPath, [FOREMAN_RUNNER, address, script, ...argv], {
          cwd: recordOf(project).folder, baseEnv: { ...foremanEnv(process.env, { launched }), WHEELHOUSE_FOREMAN_RUN: pass }, timeoutMs: FOREMAN_RUN_MS, limit: FOREMAN_OUTPUT_BYTES,
        });
      } catch {
        return { ok: false, refused: `the Bosun's ${script} command could not be started` };
      } finally {
        foremanRuns.delete(pass);
      }
      const stopped = result.timedOut ? `The Bosun's ${script} command did not finish in fifteen minutes and was stopped.\n` : '';
      return { ok: true, code: result.timedOut ? 1 : result.code, stdout: result.stdout, stderr: `${result.stderr}${stopped}` };
    }),
    '/host/facts': hostFacts,
    '/survey/again': doSurveyAgain,
    '/survey/carry-on': readyRoute(doCarryOn),
    '/survey/archive': readyRoute(doArchive),
    '/survey/restore': readyRoute(doRestore),
    '/issue/create': writing((a, { title, body, labels }) => a.issue.create({ title, body, labels })),
    '/issue/update': writing((a, { number, body }) => a.issue.update({ number, body })),
    '/issue/list': pass((a, { label }) => a.issue.list({ label })),
  };

  // --- the build engine's continuation host (design on Archon, section 6.3) ---
  // One host for each registered project on the new engine, started once the helper listens and stopped as it closes.
  // Only the first keeps the wake process, since the engine's wake carries on every project's answered runs. Each
  // writes its project's `run` and `ask` records, and keeps the stream's cursor beside the record.
  const engineHosts = [];
  // The projects with no engine plugged in (Wheelhouse's own engine) whose checks run on this computer: each has only its
  // check runner, which reports to the host so the watcher and the gate read the result there.
  const checkHosts = [];
  const handedOver = new Set();
  const checksOf = (project) => (engineHosts.find((h) => h.project === project) ?? checkHosts.find((h) => h.project === project))?.checks;
  const engineCtx = () => ({ mode: 'quick', env: {}, signedOut: false, looked: new Map(), gitEnv: {}, secrets: [] });
  function engineWrite(project, kind, data) {
    return oneAtATime(`state:${project}`, async () => {
      await ensureStateClone(project, engineCtx());
      await writeEvent({ project, event: makeEvent({ kind, data, now }), now });
      await freshViews(() => writeViews(project, { now }));
    });
  }
  // Keeps a signed record the helper made: a check, from what the helper saw it do, or a local change.
  function checkWrite(project, event) {
    return oneAtATime(`state:${project}`, async () => {
      await ensureStateClone(project, engineCtx());
      await writeEvent({ project, event, now });
      await freshViews(() => writeViews(project, { now }));
    });
  }
  // The work a run is for, from the project's `run` records (the first names its work, lane and branch), or null for
  // a run the project doesn't hold.
  function engineRunOf(project, runId) {
    const first = listEvents(stateDir(project), { report: () => {} })
      .filter((e) => e.kind === 'run' && e.data?.runId === runId)
      .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))[0];
    return first ? { work: first.data.work, lane: first.data.lane, branch: first.data.branch ?? null } : null;
  }
  // The project's `run` records, in time order.
  const engineRunRecords = (project) => listEvents(stateDir(project), { report: () => {} })
    .filter((e) => e.kind === 'run' && typeof e.data?.runId === 'string')
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  // The runs the project's record has started and not seen end, for All stop to name to the engine: Archon's list
  // doesn't show a run started under about a second ago.
  function engineRunsGoing(project) {
    const byRun = new Map();
    for (const e of engineRunRecords(project)) (byRun.get(e.data.runId) ?? byRun.set(e.data.runId, []).get(e.data.runId)).push(e);
    return [...byRun].filter(([, records]) => runLive(records)).map(([id]) => id);
  }
  // The runs at work now, by each run's latest record: one paused waits on a person, as a run does at its finished change, and
  // holds up no move.
  function engineRunsAtWork(project) {
    const latest = new Map();
    const runs = listEvents(stateDir(project), { report: () => {} }).filter((e) => e.kind === 'run' && typeof e.data?.runId === 'string');
    for (const e of runs.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) latest.set(e.data.runId, e.data.state);
    return [...latest].filter(([, state]) => state !== 'ended' && state !== 'paused').map(([id]) => id);
  }
  // All stop for the engine (design on Archon, section 12.3): stopEngine takes the processes first, the wake process's
  // tree among them, then the wake ends (each host sees STOP) before any run is cancelled, so the steps of a run the
  // wake carried on are in the snapshot. stopEngine cancels every run and ends what the cancel left, and each project's
  // record gets a note listing its cancelled work and its paused runs, for the First Mate's Carry on, and any process
  // ended or left. One at a time: a second All stop while one runs shares it. Lifting All stop starts no run; the wake starts again by itself.
  let engineStopping = null;
  let stopSeen = false;
  function stopEngines(reason = 'All stop') {
    stopDataRuns();
    // Not waited for: a check waiting its turn behind another process's runs on until that one ends.
    for (const { checks } of [...checkHosts, ...engineHosts]) checks.stop().catch(() => {});
    if (engineHosts.length === 0) return Promise.resolve(null);
    stopSeen = true;
    engineStopping ??= (async () => {
      const got = await stopEngine({
        engine: engineHosts[0].engine, processes: [...engineHosts.flatMap(({ host }) => host.processes()), ...(room?.processes() ?? [])], reason,
        known: engineHosts.flatMap(({ project }) => { try { return engineRunsGoing(project); } catch { return []; } }),
        afterSnapshot: () => { for (const { host } of engineHosts) host.check(); }, ...engineStopWith,
      });
      const said = stopWords(got);
      for (const { project } of engineHosts) {
        const theirs = (ids) => ids.flatMap((runId) => {
          const run = engineRunOf(project, runId);
          return run ? [{ runId, ...run }] : [];
        });
        const cancelled = theirs(got.cancelled);
        const paused = theirs(got.paused);
        if (cancelled.length + paused.length + got.ended.length + got.survivors.length + got.leftAlone.length === 0 && !got.trouble) continue;
        await engineWrite(project, 'note', { about: 'all-stop', words: said, cancelled, paused, ended: got.ended, survivors: got.survivors, leftAlone: got.leftAlone }).catch(() => {});
      }
      return { ...got, said };
    })().finally(() => { engineStopping = null; });
    return engineStopping;
  }
  // STOP set by anything at all reaches the engine: each time it is seen turned on.
  let stopWatch = null;
  let dispatchWatch = null;
  function watchStop() {
    const on = stopped();
    if (on && !stopSeen) stopEngines().catch(() => {});
    stopSeen = on;
  }

  // The engine room (Archon design, section 5.6): one `archon serve` on this computer only, while a project's Engine room
  // setting is on and All stop is off. Tended with the dispatcher; the helper's /health names it for the Logbook.
  let room = null;
  const roomWanted = () => registeredProjects().some(({ project }) => {
    try {
      const views = buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
      return effectiveSettings({ project: views.settings ?? {}, now }).engineRoom?.value === true;
    } catch {
      return false;
    }
  });

  // Called when the helper starts and again at every look, so a project registered after the helper began (setup
  // registers it a few minutes in) gets its engine host too, and its work is started.
  function startEngineHosts() {
    for (const { project } of registeredProjects()) {
      if (engineHosts.some((h) => h.project === project)) continue;
      let engine = null;
      try { engine = engineFor(project); } catch { engine = null; }
      if (!engine) {
        // No engine: a project on a host still has its checks run here, where it has no CI (scripts/checks/where.js).
        const host = registeredProjects().find((p) => p.project === project)?.record?.host;
        if ((host === 'github' || host === 'gitlab') && !checkHosts.some((h) => h.project === project)) {
          try { checkHosts.push({ project, checks: makeChecks(project) }); } catch { /* looked at again next time */ }
        }
        continue;
      }
      // A project that has gained an engine has the runner of its engine host instead.
      // It is taken out between ticks (engineTick), never while one is going through the list.
      if (checkHosts.some((h) => h.project === project)) handedOver.add(project);
      try {
        const { runner, dispatcher, checks, inStep } = engineDesk(project, engine);
        const host = startEngineHost({
          engine, spawn, now, held: stopped, wake: engineHosts.length === 0,
          write: (kind, data) => engineWrite(project, kind, data),
          cursorFile: path.join(stateDir(project), '..', 'engine', 'cursor.json'),
          workOf: (runId) => engineRunOf(project, runId) ?? dispatcher.workOf(runId),
          resumes: (runId) => resumesOf(engineRunRecords(project).filter((e) => e.data.runId === runId)),
          over: (runId) => {
            const records = engineRunRecords(project).filter((e) => e.data.runId === runId);
            return records.length > 0 && !runLive(records);
          },
          settling: (runId) => settlingResume(engineRunRecords(project).filter((e) => e.data.runId === runId), now()),
          // Archon's end of a run names no pull request; the helper opened it, and its record says which (check 81).
          prOf: (runId) => engineRun.openedBy(project, runId),
        });
        host.onAsk((event) => { runner.onAsk(event).catch(() => {}); });
        engineHosts.push({ project, engine, host, runner, dispatcher, checks, inStep });
      } catch {
        // An engine that can't be followed gets no host; the other projects' hosts start all the same.
      }
    }
    if (engineHosts.length + checkHosts.length > 0 && stopWatch === null) {
      watchStop();
      stopWatch = setInterval(watchStop, stopPollMs);
      stopWatch.unref?.();
      const roomEngine = engineHosts[0]?.engine;
      if (roomEngine !== undefined && typeof roomEngine.roomCommand === 'function') {
        room = engineRoom({ spawn, command: () => roomEngine.roomCommand(), wanted: roomWanted, held: stopped });
        try { room.tend(); } catch { /* tried again with the dispatcher */ }
      }
      if (engineHosts.length > 0) sleeping.beat();
    }
    if (dispatchWatch === null) {
      dispatchWatch = setInterval(() => {
        if (closing) return;
        try { startEngineHosts(); } catch { /* looked at again next time */ }
        if (engineHosts.length === 0 && checkHosts.length === 0) return;
        sleeping.beat().then(engineTick).catch(() => {});
        try { room?.tend(); } catch { /* tried again next time */ }
      }, dispatchMs);
      dispatchWatch.unref?.();
    }
  }

  // What a project's work orders take from its configuration (Archon design, sections 7.4 and 7.6): the routing
  // table's column in force as the pack's bindings (an agent's own column, every tier on that agent, when the project runs on another agent),
  // the command that runs its tests, and the pages its previews take. Null when the configuration can't be read. The
  // test command is the configuration's, or `npm test` when the project's package.json has a test script of its own.
  function engineConfigOf(project, folder) {
    if (typeof folder !== 'string') return null;
    let config;
    try {
      const file = path.join(folder, ...CONFIG_FILE.split('/'));
      config = readConfig(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
    } catch {
      return null;
    }
    const routing = bindingsOf(routingInForce(project, config, { now }).roles);
    const found = keptCommand(signedOf(project, 'checks-found').map((e) => e.data));
    const holding = notCounting(signedOf(project, 'checks-state').map((e) => e.data));
    return { routing, testCommand: config.testCommand ?? found?.testCommand ?? npmTestOf(folder), prepare: config.checks?.prepare ?? found?.prepare ?? null, ...(holding ? { testsNotCounting: true } : {}), pages: config.pages ?? [] };
  }

  // The repository Archon's merge queue merges in (check 81): the host name from the registered remote (GitHub's for a
  // GitHub project whose remote isn't a host's address) and the owner/name path. Null when the record names none.
  function mergeRepoOf(record) {
    if (typeof record?.repo !== 'string' || record.repo === '') return null;
    let host = null;
    try { host = parseRemote(record.remoteUrl).hostname; } catch { /* not a host's address */ }
    if (!host && record.host === 'github') host = 'github.com';
    return host ? { host, path: record.repo } : null;
  }

  // --- the local queue (spec 7.4): what stands around a merge on a project in git alone ---

  // What follows a merge on the home, whichever way it came. The merge stands by now, so none of this can undo it, and each
  // step is taken up again: the tick brings the folder up, and the next refresh the mirror. The branch goes from the home, its
  // commits staying under the change's own place there, so the mirror drops it too (check 83). The main line's check starts on
  // the next tick, and the backup is written beside all this. `main-next` goes last, so a crash in here is finished by finishLocalMerge.
  async function afterLocalMerge(project, n, commit) {
    const changes = localChanges({ project, git: gitRoute({ run }), write: ({ event }) => checkWrite(project, event), now });
    const change = changes.changeOf(n);
    const said = listEvents(stateDir(project), { report: () => {} }).some((e) => e.kind === 'merge' && e.data?.commit === commit);
    if (!said) await engineWrite(project, 'merge', { pr: n, commit, head: change?.head ?? null, forUsers: change?.title ?? null }).catch(() => {});
    const git = gitRoute({ run });
    if (change !== null) await homeGit(project, git).call(['update-ref', '-d', `refs/heads/${change.branch}`, change.head]).catch(() => {});
    await (refreshMirror ?? refreshFetchMirror)(project).catch(() => {});
    if (change !== null) {
      const up = await bringFolderUp({ project, folder: recordOf(project).folder, branch: change.base, git }).catch(() => null);
      if (up?.line !== undefined) await engineWrite(project, 'note', { about: 'engine', words: up.line }).catch(() => {});
    }
    backupSoon(project);
    dropNextMain(project);
  }

  // One backup at a time, off to the side: a slow or hanging drive holds up no merge and no tick. A try a merge finds under way
  // is caught by the daily look, which sees the main version has moved on.
  const backingUp = new Set();
  function backupSoon(project) {
    if (backingUp.has(project)) return;
    backingUp.add(project);
    oneAtATime(`backup:${project}`, () => backUp({ project, git: gitRoute({ run }), now })).catch(() => {}).finally(() => backingUp.delete(project));
  }

  // A merge a crash left part done: finishes it, so what the queue itself did never reads as moved outside the helper.
  async function finishLocalMerge(project) {
    const finished = await finishMerge({ project, run, write: ({ event }) => checkWrite(project, event), now });
    if (finished !== null) await afterLocalMerge(project, finished.n, finished.commit);
  }

  // Whether the home's main version is where the helper left it. One that moved outside the helper raises Main moved, which
  // holds the queue until the director decides (spec 5.4). The caller holds the project's lock.
  async function homeMoved(project) {
    await finishLocalMerge(project);
    const adapter = await (await contextFor(project)).adapter();
    const branch = await defaultBranchOf(project, adapter);
    const seen = seenMain(project);
    if (seen === null) {
      keepSeenMain(project, await adapter.branchHead(branch));
      return false;
    }
    const got = await lookAtHead({
      dir: homeDir(project), branch, expected: seen, run, list: 'own',
      record: (card) => raiseCard(project, card, (p, kind, data) => engineWrite(p, kind, data)),
    });
    return got.moved;
  }

  // Keep it on Main moved: the main version as it stands is the one the helper goes by, if nothing moved it since.
  async function localKeepMain(project, { from, to }) {
    const adapter = await (await contextFor(project)).adapter();
    if (seenMain(project) !== from || await adapter.branchHead(await defaultBranchOf(project, adapter)) !== to) return false;
    keepSeenMain(project, to);
    return true;
  }

  // POST /local/undo { project, merge } or { project, moved: true }: a merge taken back out of the main version with a new
  // commit, or what the main version gained outside the helper, each on the signed record of the director's click in the
  // chat (ruling P5-50), which carries on under STOP. Nothing is deleted.
  async function doLocalUndo({ project, merge, moved = false }) {
    if (readProject(project)?.host !== 'local') refuse('This project isn\'t kept on this computer');
    if (movingHome(project)) refuse(MOVING_LINE);
    const adapter = await (await contextFor(project)).adapter();
    const branch = await defaultBranchOf(project, adapter);
    const git = gitRoute({ run });
    return oneAtATime(`merge:${project}`, () => withLocalLock({ dir: projectFolder(project) }, async () => {
      const current = await adapter.branchHead(branch);
      const seen = seenMain(project);
      let commits;
      let click;
      if (moved === true) {
        if (seen === current) refuse('The main version is where the helper last moved it, so there is nothing to undo');
        click = chatClick(project, 'undo-main', (d) => d.from === seen && d.to === current);
        if (click === null) refuse(UNDO_NEEDS_CLICK);
        if (!(await homeGit(project, git).ok(['merge-base', '--is-ancestor', seen, current]))) refuse('The main version\'s history was rewritten, not added to, so it can\'t be undone here: look into it');
        commits = (await homeGit(project, git).must(['rev-list', '--first-parent', `${seen}..${current}`], 'unread')).split('\n').filter(Boolean);
      } else {
        if (typeof merge !== 'string' || !FULL_SHA.test(merge)) refuse('The merge to undo must be written in full');
        if (seen !== null && seen !== current) refuse('The main version moved outside the helper, so that comes first');
        click = chatClick(project, 'undo-merge', (d) => d.merge === merge);
        if (click === null) {
          return { ok: false, refused: UNDO_NEEDS_CLICK, needs: 'card', card: await raiseCard(project, undoCards(merge)[0], (p, kind, data) => engineWrite(p, kind, data)) };
        }
        if (!(await homeGit(project, git).ok(['merge-base', '--is-ancestor', merge, current]))) refuse('That merge is not in the main version');
        commits = [merge];
      }
      const undo = await revertOnHome({ project, branch, commits, folder: recordOf(project).folder, run });
      await (refreshMirror ?? refreshFetchMirror)(project).catch(() => {});
      // Signed and naming the click, so one click undoes once.
      await checkWrite(project, sign(makeEvent({ kind: 'note', data: { lean: 'undo', click: click.id, undo, text: 'A change was taken back out of the main version, on your click. Nothing was deleted.' }, now })));
      return { undo };
    }, { now }));
  }

  // --- undo on every host (design section 8 of the director's way of working) ---
  // The undos the helper made, kept beside the engine's own: [{ merge, pr, head, branch }], the pull request each opened and the
  // commit it kept. The gate reads a pull request as an undo only if it is on this list with that head.
  const undosFile = (project) => path.join(engineDirOf(stateDir(project)), 'undos.json');
  function readUndos(project) {
    try {
      const kept = JSON.parse(fs.readFileSync(undosFile(project), 'utf8'));
      return (Array.isArray(kept?.undos) ? kept.undos : []).filter((u) => u !== null && typeof u === 'object'
        && FULL_SHA.test(u.merge ?? '') && Number.isInteger(u.pr) && FULL_SHA.test(u.head ?? '') && UNDO_BRANCH.test(u.branch ?? ''));
    } catch {
      return [];
    }
  }
  // A pending entry (pr 0: kept before its push) gives way to the entry for the same revert once its pull request is opened.
  const keepUndo = (project, entry) => writeWhole(undosFile(project), { undos: [...readUndos(project).filter((u) => (entry.pr === 0 ? u.head !== entry.head : u.pr !== entry.pr && !(u.pr === 0 && u.head === entry.head))), entry] });

  // The helper's own mirror for an undo: the default branch's history, the revert (the merge's inverse as a three-way merge onto the
  // head, so no file in the mirror is touched), and the push of it.
  // The words that say this computer's git is too old for merge-tree's --merge-base (2.40), or null. A version that can't be read throws.
  async function tooOld(keyed, mirror) {
    const said = await keyed('git', ['--version'], { cwd: mirror, input: '' });
    const found = /git version (\d+)\.(\d+)(?:\.(\d+))?/.exec(said.stdout ?? '');
    if (said.code !== 0 || found === null) throw new Error('reading the version of git failed');
    const [major, minor] = [Number(found[1]), Number(found[2])];
    return major > 2 || (major === 2 && minor >= 40) ? null : `Undo needs git 2.40 or later; this computer has ${found[0].slice('git version '.length)}`;
  }

  function hostedUndoGit(project, ctx, defaultBranch) {
    const mirrored = (fn) => oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, fn));
    return {
      base: () => mirrored(({ must }) => defaultHistory(must, defaultBranch)),
      revert: ({ merge, head }) => mirrored(async ({ mirror, keyed, must }) => {
        const parents = (await must(['rev-list', '--parents', '-n', '1', merge], 'reading the merge\'s parents')).trim().split(/\s+/).slice(1);
        if (parents.length === 0 || parents.length > 2) return { ok: false, reason: 'wide' };
        const old = await tooOld(keyed, mirror);
        if (old !== null) return { ok: false, reason: 'old-git', refused: old };
        const merged = await keyed('git', [...NO_HOOKS, 'merge-tree', '--write-tree', '--no-messages', `--merge-base=${merge}`, head, parents[0]], { cwd: mirror, input: '' });
        // Exit 1 is merge-tree's word for a clash; any other failure is a failure, never read as one.
        if (merged.code === 1) return { ok: false, reason: 'conflict' };
        if (merged.code !== 0) throw new Error('making the revert failed');
        const tree = merged.stdout.split('\n')[0].trim();
        if ((await must(['rev-parse', '--verify', `${head}^{tree}`], 'reading the default branch')).trim() === tree) return { ok: false, reason: 'nothing' };
        const subject = (await must(['log', '--no-walk', '--format=%s', merge], 'reading the merge\'s title')).trim();
        const date = `${Math.floor(now().getTime() / 1000)} +0000`;
        const env = { ...WHEELHOUSE_AUTHOR, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
        const made = await keyed('git', [...NO_HOOKS, 'commit-tree', '--no-gpg-sign', tree, '-p', head, '-m', `Take back: ${subject}`], { cwd: mirror, input: '', env });
        if (made.code !== 0) throw new Error('making the revert\'s commit failed');
        return { ok: true, commit: made.stdout.trim(), subject };
      }),
      // Whether the merge is already out of `head`: taking it out would change nothing. A clash, any other merge-tree failure, an old git or a merge of more than two parents gives false; the plain git reads (and an unreadable version) throw instead, which still never reads as already undone.
      isOut: ({ merge, head }) => mirrored(async ({ mirror, keyed, must }) => {
        const parents = (await must(['rev-list', '--parents', '-n', '1', merge], 'reading the merge\'s parents')).trim().split(/\s+/).slice(1);
        if (parents.length === 0 || parents.length > 2) return false;
        if ((await tooOld(keyed, mirror)) !== null) return false;
        const merged = await keyed('git', [...NO_HOOKS, 'merge-tree', '--write-tree', '--no-messages', `--merge-base=${merge}`, head, parents[0]], { cwd: mirror, input: '' });
        if (merged.code !== 0) return false;
        return (await must(['rev-parse', '--verify', `${head}^{tree}`], 'reading the default branch')).trim() === merged.stdout.split('\n')[0].trim();
      }),
      // The undo's head taken up to the default branch's tip as a merge of it: current if the tip is already in it, else a commit with the
      // head and the tip as parents whose tree is their three-way merge (so the push is a fast-forward of the helper's own branch).
      update: ({ head, base }) => mirrored(async ({ mirror, keyed, must }) => {
        const known = readUndos(project).find((u) => u.head === head);
        if (known === undefined) return { ok: false, reason: 'push', refused: 'the undo is not one the helper made' };
        if ((await keyed('git', ['cat-file', '-e', `${head}^{commit}`], { cwd: mirror, input: '' })).code !== 0) {
          await must(['fetch', '-q', '--no-tags', REMOTE, `+refs/heads/${known.branch}:refs/wheelhouse/undo-head`], 'fetching the undo\'s branch');
          if ((await must(['rev-parse', '--verify', 'refs/wheelhouse/undo-head^{commit}'], 'reading the undo\'s branch')).trim() !== head) return { ok: false, reason: 'push', refused: `the branch ${known.branch} on the host is not the undo the helper made` };
        }
        const inside = await keyed('git', ['merge-base', '--is-ancestor', base, head], { cwd: mirror, input: '' });
        if (inside.code === 0) return { ok: true, current: true };
        if (inside.code !== 1) throw new Error('comparing the undo with the default branch failed');
        const old = await tooOld(keyed, mirror);
        if (old !== null) return { ok: false, reason: 'old-git', refused: old };
        const merged = await keyed('git', [...NO_HOOKS, 'merge-tree', '--write-tree', '--no-messages', head, base], { cwd: mirror, input: '' });
        if (merged.code === 1) return { ok: false, reason: 'conflict' };
        if (merged.code !== 0) throw new Error('bringing the undo up to date failed');
        const date = `${Math.floor(now().getTime() / 1000)} +0000`;
        const env = { ...WHEELHOUSE_AUTHOR, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
        const made = await keyed('git', [...NO_HOOKS, 'commit-tree', '--no-gpg-sign', merged.stdout.split('\n')[0].trim(), '-p', head, '-p', base, '-m', 'Bring the undo up to date with the main version'], { cwd: mirror, input: '', env });
        if (made.code !== 0) throw new Error('making the update\'s commit failed');
        return { ok: true, commit: made.stdout.trim() };
      }),
      push: async ({ branch, commit }) => {
        const mirror = await mirrored(async ({ mirror: dir, keyed }) => {
          const set = await keyed('git', ['update-ref', `refs/heads/${branch}`, commit], { cwd: dir, input: '' });
          if (set.code !== 0) throw new Error('keeping the revert failed');
          return dir;
        });
        try {
          const pushed = await pushFrom({ project, branch, source: mirror, root: mirror, own: true, refspec: branch, defaultBranch }, ctx);
          return pushed.ok ? { ok: true } : { ok: false, refused: pushed.rejected ? `the branch ${branch} is already on the host with other contents` : pushed.refused };
        } finally {
          await oneAtATime(`mirror:${project}`, () => unkeyed('git', ['update-ref', '-d', `refs/heads/${branch}`], { cwd: mirror }));
        }
      },
    };
  }

  // The approval the helper signed for an undo's pull request from the director's click, on any head: the click named the merge, not
  // the head, so a revert brought up to date (the helper's own merge of the main version into its own branch) carries it on.
  function undoApproval(project, merge, pr) {
    const me = computerId();
    const enrolled = readEnrolled();
    return listEvents(stateDir(project), { report: () => {} }).filter((e) => e.kind === 'approval' && e.data?.pr === pr && CLICK_PROOFS.includes(e.data?.proof)
      && e.data?.question === undoLine(merge) && typeof e.data?.click === 'string' && e.computer === me && e.sig?.computer === me && verify(e, enrolled)).at(-1) ?? null;
  }

  // A click the director made for this merge that a revert already in flight used up, whose approval was not yet signed (a stop between
  // the two): it still names the merge, and is carried on to the revert that click began.
  function spentClick(project, merge) {
    const me = computerId();
    const enrolled = readEnrolled();
    const events = listEvents(stateDir(project), { report: () => {} });
    const ownSigned = (e) => e.computer === me && e.sig?.computer === me && verify(e, enrolled);
    const used = new Set(events.filter((e) => e.kind === 'note' && e.data?.lean === 'undo' && typeof e.data?.click === 'string' && ownSigned(e)).map((e) => e.data.click));
    const approved = new Set(events.filter((e) => e.kind === 'approval' && typeof e.data?.click === 'string' && ownSigned(e)).map((e) => e.data.click));
    return events.filter((e) => e.kind === 'action' && e.data?.action === 'undo-merge' && CLICK_PROOFS.includes(e.data?.proof) && e.data?.merge === merge
      && used.has(e.id) && !approved.has(e.id) && ownSigned(e)).at(-1) ?? null;
  }

  // The note that uses a click up, signed and naming it, written before the revert is pushed so one click makes one revert.
  const useChatClick = (project, click, text) => checkWrite(project, sign(makeEvent({ kind: 'note', data: { lean: 'undo', click, text }, now })));
  const useUndoClick = (project, click) => useChatClick(project, click, 'A merge was taken back out of the main version, on your click. Nothing was deleted.');

  // Records the director's approval of an undo's pull request head, from the signed click on the card that names the merge: the
  // helper signs it, so it exists only where the director clicked. An approval already on record for that head stands, and one on
  // record for the same pull request on an earlier head (the revert brought up to date) is carried to the new head, so an undo whose
  // merge was refused (its checks hadn't passed) is carried on without a second click.
  async function approveUndo(project, merge, { pr, head, approval }) {
    const enrolled = ownKeyOnly();
    const views = buildViews(listEvents(stateDir(project), { report: () => {} }), enrolled, { damaged: [], now });
    if (approvalCounts(views.approvals?.[String(pr)]?.[head], head, enrolled)) return true;
    const click = approval?.id ?? undoApproval(project, merge, pr)?.data.click;
    if (typeof click !== 'string') return false;
    await checkWrite(project, sign(makeEvent({ kind: 'approval', data: { pr, commit: head, words: 'Undo', question: undoLine(merge), proof: 'hook-click', click }, now })));
    return true;
  }

  // POST /undo { project, merge } (and /local/undo, which comes here): a merge taken back out of the main version. On a project kept on
  // this computer that is the home's own revert; on GitHub or GitLab it is a revert the helper opens as a pull request and merges
  // through the gate like any merge. The director's click on the undo card in the chat naming the merge is the approval; with none, the answer
  // is the card that asks. The caller's other fields are never read: it can't say the click was made. A revert that clashes with later
  // work pushes nothing and becomes a decision card.
  async function doUndo(body, ctx) {
    const { project, merge, moved } = body ?? {};
    if (readProject(project)?.host === 'local') return doLocalUndo(body);
    if (moved === true) refuse('That undo is only for a project kept on this computer');
    if (typeof merge !== 'string' || !FULL_SHA.test(merge)) refuse('The merge to undo must be written in full');
    if (stopped()) return STOP_REFUSAL;
    // One undo of a project at a time, with the click and the kept revert read inside the lock: two calls on one click make one
    // revert. Its own key, since the merge the undo ends in takes `merge:` itself.
    return oneAtATime(`undo:${project}`, () => undoHosted({ project, merge }, ctx));
  }

  async function undoHosted({ project, merge }, ctx) {
    await lookAtState(ctx, project);
    await lookAtMirror(ctx, project);
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const kept = readUndos(project).filter((u) => u.merge === merge).at(-1) ?? null;
    const fresh = chatClick(project, 'undo-merge', (d) => d.merge === merge);
    const approval = fresh ?? (kept === null ? null : spentClick(project, merge));
    // The id of the card asking, raised once: the state's own record of it, since the writer gives none back.
    const cardOf = async (data) => {
      const raised = await raiseCard(project, data, (p, kind, d) => engineWrite(p, kind, d));
      return raised ?? listEvents(stateDir(project), { report: () => {} }).find((e) => e.kind === 'card' && e.data?.line === data.line && sameCard(e.data, data))?.id ?? null;
    };
    const done = await undoOnHost({
      adapter, git: hostedUndoGit(project, ctx, defaultBranch), merge, approval, defaultBranch, kept,
      // The click is used up as the revert is kept, before it is pushed.
      keep: async (entry) => {
        keepUndo(project, entry);
        if (entry.pr === 0 && fresh !== null) await useUndoClick(project, fresh.id);
      },
      approve: (given) => approveUndo(project, merge, given),
      through: (number) => oneAtATime(`merge:${project}`, () => doMerge({ project, number }, ctx)),
    });
    if (done.ok === true) return done;
    const words = {
      'not-merged': 'That merge is not in the main version',
      wide: 'That merge joins more than two lines of work, so it can\'t be undone here',
      'old-git': done.refused ?? 'Undo needs git 2.40 or later',
      'already-undone': 'That merge has already been undone',
      'nothing-to-undo': 'Taking that merge out would change nothing: it is already out',
      push: done.refused ?? 'The undo\'s branch could not be pushed',
      host: done.refused ?? 'The host would not open the undo',
    };
    if (done.reason === 'needs-approval') return { ok: false, refused: UNDO_NEEDS_CLICK, needs: 'card', card: await cardOf(undoCards(merge)[0]) };
    if (done.reason === 'conflict') {
      return { ok: false, reason: 'conflict', refused: 'The undo clashes with later work, so nothing was changed: it is now a decision for the director', card: await cardOf(undoConflictCard(merge)) };
    }
    return { ok: false, reason: done.reason, refused: words[done.reason] ?? 'The undo could not be made' };
  }

  // The undos still open on GitHub or GitLab, each taken on from where it stopped (its checks pending, or the main version moved on):
  // a kept undo the director's click already approved goes through the same route again, which brings it up to date and merges it
  // once the gate allows. One with no click yet is left to the card that asks.
  let undoRunning = false;
  async function undoRound() {
    // Two rounds never overlap: a round still running is left to finish.
    if (undoRunning) return;
    undoRunning = true;
    try {
      await undoRoundOnce();
    } finally {
      undoRunning = false;
    }
  }

  async function undoRoundOnce() {
    for (const { project, record } of registeredProjects()) {
      if (closing) return;
      if (record?.host === 'local') continue;
      const open = new Map();
      for (const u of readUndos(project)) if (u.pr > 0) open.set(u.merge, u);
      for (const u of open.values()) {
        try {
          if (undoApproval(project, u.merge, u.pr) === null) continue;
          const ctx = await contextFor(project);
          const state = await (await ctx.adapter()).prState(u.pr);
          if (state?.state === 'open') await doUndo({ project, merge: u.merge }, ctx);
        } catch { /* looked at again next time */ }
      }
    }
  }

  // One sweep of the local queue. What was sent back, asked or said is kept for each head, so a change waiting says each once.
  async function sweepLocal(project, dispatcher, write) {
    const ctx = await contextFor(project);
    const adapter = await ctx.adapter();
    const { folder } = recordOf(project);
    const file = path.join(stateDir(project), '..', 'engine', 'local-queue.json');
    let kept = {};
    try { kept = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
    const once = (key) => {
      if (kept[key] === true) return false;
      kept[key] = true;
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 });
      return true;
    };
    const say = (words) => write('note', { about: 'engine', words });
    const sendBack = async (change, reason, work) => {
      if (!once(`sent:${change.n}:${change.head}:${reason}`)) return;
      if (reason === 'red') {
        // The check runner sends a red head back as soon as the result is in: this is for one that never reached it.
        const held = readQueue(project).heads.find((h) => h.commit === change.head);
        if (held?.redFor) return;
        const tail = signedChecks(project).filter((e) => e.data?.commit === change.head).at(-1)?.data?.tail ?? null;
        dispatcher.sentBack(work, 'red', tail);
      } else dispatcher.sentBack(work, reason);
    };
    return localSweep({
      project, now,
      facts: {
        changes: () => localChanges({ project, git: gitRoute({ run }) }).openChanges(),
        ready: () => engineRun.readyAll(project),
        moved: () => homeMoved(project),
        stopped,
        main: async () => {
          const { state } = await adapter.ciState(await adapter.branchHead(await defaultBranchOf(project, adapter)));
          return state === 'failure' ? 'red' : state === 'success' ? 'green' : 'waiting';
        },
        about: async (change) => {
          const call = { kind: 'merge', pr: change.n, sha: change.head };
          const permit = await brokerPermit(project, call);
          const skipped = [];
          listEvents(stateDir(project), { report: () => {}, skipped });
          let needsApproval = true;
          let release;
          try {
            const changes = await readChanges({ project, number: change.n, headSha: change.head, defaultBranch: change.base }, ctx);
            needsApproval = needsApprovalOf({ permit, paths: changes.paths, config: changes.config });
            // The update's own reviewed change takes the update's rule, found as the merge gate finds it (isUpdateChange).
            const enrolled = ownKeyOnly();
            const damaged = [];
            const views = buildViews(listEvents(stateDir(project), { report: () => {}, skipped: damaged }), enrolled, { damaged, now });
            const pins = await isPinsOnlyRelease({ pr: { headRef: change.branch }, changes }, ctx);
            const update = await isUpdateChange({ project, headRef: change.branch, changes, pinsOnly: pins.ok === true, views, enrolled }, ctx);
            if (update.matched) release = { ok: update.ok === true, pinsOnly: pins.ok === true, approved: update.approved === true };
          } catch (error) {
            if (error instanceof LookRefusal) throw error;
          }
          // The broker still asks for every other condition; only the head's signed approval is replaced, and only for the
          // update's own change whose release answer (or pins-only review) is in.
          const decided = skipped.length > 0 ? { allow: false, reason: STATE_DAMAGED }
            : brokerDecision(call, release?.ok === true && release.approved === true ? { ...permit, releaseApproved: true } : permit);
          return {
            ...(release === undefined ? {} : { release }),
            incident: permit.incident,
            check: headReading({ records: signedChecks(project).map((e) => e.data), head: change.head, digest: permit.digest, notCounting: permit.notCounting === true }),
            review: reviewCounts(permit.review, change.head, permit.enrolled),
            clashes: (await adapter.prState(change.n)).mergeable === 'no',
            needsApproval,
            approval: approvalCounts(permit.approval, change.head, permit.enrolled),
            level: permit.level,
            permit: { allow: decided.allow === true, reason: decided.reason, ...(decided.hold === undefined ? {} : { hold: decided.hold }) },
          };
        },
      },
      acts: {
        sendBack,
        async merge(change, marked) {
          const keepHistory = await carriesFolderWork({ project, folder, branch: change.base, change, git: gitRoute({ run }) }).catch(() => false);
          const got = await mergeChange({ project, n: change.n, head: change.head, folder, keepHistory, stopped, run, write: ({ event }) => checkWrite(project, event), now });
          if (got.merged === true) await afterLocalMerge(project, change.n, got.commit);
          else if (got.reason === 'clash') await sendBack(change, 'clash', marked.work);
          else if (once(`said:${change.n}:${change.head}:${got.reason}`)) await say(`Change ${change.n} wasn't added yet: ${got.reason}. It is tried again shortly.`);
        },
        async raise(change, marked) {
          // The update's own change is asked about on the update's card, raised by the update's job, not on this one.
          if (marked.release === true) return;
          // By the run that marked it: work sent back and marked ready again at the same head is asked about afresh.
          const key = `asked:${change.n}:${change.head}:${marked.runId}`;
          if (kept[key] === true) return;
          const level = marked.level === 4 ? 4 : 3;
          const { card } = composeCard({
            kind: 'approval', level, recommend: 'Approve', parked: true,
            what: `Pull request #${change.n} is ${change.title}, ready for you to look at before it is added.`,
            why: `It touches something that takes your say, at level ${level}.`, because: 'its checks passed and its review was clean',
            meanwhile: 'Nothing is added until you approve it.',
            options: [{ label: 'Approve', says: 'It approves the change, and it is added to the product.' }, { label: SEND_BACK, says: PARKED_SEND_BACK_SAYS }],
            ...(level === 4 ? { checks: 'It changes no checks: the change is still checked before it is added.' } : {}),
            target: { pr: change.n, sha: change.head },
          });
          await write('card', card);
          once(key);
        },
        async wait(change, reason) {
          if (reason === 'main-waiting' || reason === 'check-waiting') return;
          if (once(`said:${change.n}:${change.head}:${reason}`)) await say(`Change ${change.n} waits: ${reason}`);
        },
      },
    });
  }

  // What is left to tidy on a project in git alone. A by-hand change that a lane carried on has ended once the main version
  // holds it. A merged change's worktree goes only behind cleanMerged's look: one that holds anything unmerged stays, once said.
  async function tidyLocal(project, engine, write, views) {
    const git = gitRoute({ run });
    const changes = localChanges({ project, git, write: ({ event }) => checkWrite(project, event), now });
    const adapter = await (await contextFor(project)).adapter();
    const main = await defaultBranchOf(project, adapter);
    for (const change of changes.openChanges().filter((c) => HAND_MADE_BRANCH.test(c.branch))) {
      if (await heldByMain({ project, head: change.head, base: main, git })) await changes.closeChange(change.n);
    }
    if (typeof engine.complete !== 'function') return;
    const file = path.join(stateDir(project), '..', 'engine', 'tidied.json');
    let tidied = [];
    try { tidied = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
    const running = (branch) => Object.values(views().runs ?? {}).some((records) => {
      const latest = new Map();
      for (const r of records) if (typeof r?.data?.runId === 'string') latest.set(r.data.runId, { ...latest.get(r.data.runId), ...r.data });
      return [...latest.values()].some((r) => r.branch === branch && r.state !== 'ended');
    });
    const { folder } = recordOf(project);
    for (const change of changes.mergedChanges().filter((c) => !tidied.includes(c.n))) {
      const done = await cleanMerged({ project, folder, change, running, complete: (args) => engine.complete(args), git });
      if (done === 'running') continue;
      if (done === 'kept') await write('note', { about: 'engine', words: `${change.title} was added, but its working folder holds something that wasn't, so that folder was left as it is.` });
      tidied = [...tidied, change.n];
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, `${JSON.stringify(tidied)}\n`, { mode: 0o600 });
    }
  }

  // The work that already carries a change by hand: recorded for `number` at `head`, by the front desk or by the helper.
  const handWorkOf = (project, number, head) => listEvents(stateDir(project), { report: () => {} })
    .find((e) => e.kind === 'work' && e.data?.from?.request === number && e.data.from.sha === head)?.data.id;

  // The change the helper opened for the director's press is carried on by the helper itself, so a weak front desk cannot
  // leave it waiting. In two parts around the tie: `prepareHand` makes the change ready and words its brief (nothing is
  // written yet) and the tie then names that work and the brief's hash, so the press approves that work alone; `finishHand`
  // writes the brief, without following a link, and records the work. A part that cannot go on is said on the Logbook, and
  // the change is then left to the front desk's carry-on, as it always was.
  async function prepareHand(project, { number, head }, ctx) {
    const say = (words) => doWrite({ project, kind: 'note', data: { about: 'engine', words } }, ctx, { own: true }).catch(() => {});
    return oneAtATime(`ready:${project}`, async () => {
      if (stopped()) return null;
      // A tie already names a work for this change: it was carried on, and is not carried on again.
      if (tieNamesWork(listEvents(stateDir(project), { report: () => {} }), number, head, (e) => verify(e, readEnrolled()))) return null;
      const record = recordOf(project);
      if (typeof record.folder !== 'string' || !path.isAbsolute(record.folder) || !fs.existsSync(record.folder)) {
        await say('The changes made by hand could not be carried on yet: the project\'s folder isn\'t on this computer.');
        return null;
      }
      const views = buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
      let git;
      try {
        git = await readyGit(project, record);
      } catch {
        await say('The changes made by hand could not be carried on yet: the project\'s key isn\'t in this computer\'s store.');
        return null;
      }
      const used = (id) => (views.work !== null && typeof views.work === 'object' && Object.hasOwn(views.work, id)) || fs.existsSync(readyRecordFile(project, id));
      const listed = await (await ctx.adapter()).openRequests();
      const adapter = { ...(await ctx.adapter()), openRequests: () => listed };
      const work = await freeWork({ git, remoteUrl: remoteOf(project), base: `carry-on-${number}`, lines: listed.map((r) => r?.branch).filter((b) => typeof b === 'string'), used });
      let made;
      try {
        made = await carryOn({ git, adapter, remoteUrl: remoteOf(project), number, work });
      } catch (error) {
        if (!(error instanceof ReadyRefusal)) throw error;
        await say(`The changes made by hand could not be carried on yet: ${error.message}.`);
        return null;
      }
      // Only the commit the director pressed on, as the tie names it.
      if (made.sha !== head) {
        await dropRef(git, work, made.sha);
        await say('The changes made by hand moved on while they were being carried on, so they were left for the next look.');
        return null;
      }
      await keepReady(project, git, work, { sha: made.sha, ref: made.ref, request: number, branch: made.branch });
      const lineOf = (items, shown) => (items.length === 0 ? '' : `${shown}\n${items.map((i) => `- ${i}`).join('\n')}\n\n`);
      const text = `# Your changes made by hand\n\nYou changed files in your project folder by hand and chose Check and add them.\n\n`
        + lineOf(made.files.slice(0, 20).map((f) => f.path), 'Files changed:') + lineOf(made.commits.slice(0, 20), 'Commits:')
        + `Goal: ${HAND_GOAL}.\n\nDone when:\n${HAND_DONE.map((d) => `- ${d}`).join('\n')}\n`;
      return { work, text, rel: `.wheelhouse/work/${work}.md`, hash: briefHash(text), from: { sha: made.sha, ref: made.ref, request: number }, folder: record.folder };
    });
  }

  async function finishHand(project, plan, ctx) {
    const say = (words) => doWrite({ project, kind: 'note', data: { about: 'engine', words } }, ctx, { own: true }).catch(() => {});
    try {
      writeInside(plan.folder, plan.rel, plan.text);
    } catch (error) {
      await say(`The brief for the changes made by hand could not be written: ${error.message}.`);
      return;
    }
    const data = { id: plan.work, title: 'Your changes made by hand', lane: 'small', visible: true, dependsOn: [], doc: { path: plan.rel, hash: plan.hash }, from: plan.from };
    await doWrite({ project, kind: 'work', data }, ctx, { own: true });
  }

  // The director's Check and add them on the card for changes made by hand (spec 5.4): the folder's work goes to the home by
  // the same push as any other, on a branch of its own that the folder doesn't keep, and waits as a local change. Parted from
  // the main version, it is brought up to date first. The survey lists it, so it is carried on as any request is, with a
  // brief, a review and the checks.
  async function addHandMade(project, tip, { parted, question = null }) {
    const ctx = await contextFor(project);
    const adapter = await ctx.adapter();
    const { folder } = recordOf(project);
    const inFolder = gitRoute({ run })(folder, { reach: 'local', what: 'the project\'s folder' });
    const branch = `feature/by-hand-${tip.slice(0, 12)}`;
    await inFolder.must(['update-ref', `refs/heads/${branch}`, tip], 'The changes could not be set aside to be sent');
    let pushed;
    try {
      pushed = await oneAtATime(`push:${project}`, () => doPush({ project, dir: folder, refspec: branch }, ctx, HAND_PUSH));
    } finally {
      await inFolder.call(['update-ref', '-d', `refs/heads/${branch}`]);
    }
    if (!pushed.ok) return pushed;
    const subjects = await inFolder.must(['log', '--format=%s', '--max-count=20', tip, '--not', `refs/remotes/${FOLDER_REMOTE}/${await defaultBranchOf(project, adapter)}`], 'The changes could not be read');
    const number = (await adapter.openRequests()).find((r) => r.branch === branch)?.number
      ?? (await adapter.openPr({ head: branch, base: await defaultBranchOf(project, adapter), title: 'Changes made by hand in the project folder', body: subjects })).number;
    // The branch must hold exactly what was pressed on before anything is done to it, and exactly the commit the helper's own
    // update returned (or the same one) after: whatever else is there is never tied to the director's answer.
    let expected = tip;
    const heldAt = async () => (await adapter.prState(number)).headSha;
    const wrong = { ok: false, refused: 'The branch for these changes holds something other than what you pressed on, so nothing was tied to it' };
    if (typeof question === 'string' && (await heldAt()) !== tip) return wrong;
    if (parted) {
      const updated = await doUpdateBranch({ project, number }, ctx);
      // One that clashes stays as it is: the lane that carries it on brings it up to date.
      if (!updated.ok && updated.conflicts === undefined) return updated;
      if (updated.ok && updated.updated === true) expected = updated.head;
    }
    if (typeof question === 'string') {
      if ((await heldAt()) !== expected) return wrong;
      // The tie: the director's answer on this card, this change, and the commit checked above. Work of Wheelhouse's own
      // section has no card, so no tie.
      const plan = await prepareHand(project, { number, head: expected }, ctx);
      if ((await heldAt()) !== expected) return wrong;
      await checkWrite(project, makeEvent({ kind: 'by-hand', data: { question, n: number, head: expected, ...(plan === null ? {} : { work: plan.work, doc: plan.hash }) }, now }));
      if (plan !== null) await finishHand(project, plan, ctx);
    }
    const latest = listEvents(stateDir(project), { report: () => {} }).filter((e) => e.kind === 'survey').sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).at(-1);
    const taken = await takeSurvey({ project, run, adapter: () => ctx.adapter(), rules: shapedSurvey({ rules: latest?.data?.rules }).rules });
    await oneAtATime(`state:${project}`, () => recordSurvey({ write: (data) => writeSurvey(project, data, ctx), take: async () => taken }));
    return { ok: true, number };
  }

  // The card router and the dispatcher for one project on the engine (Archon design, sections 7.3, 8 and 10).
  // The check runner of a project whose checks run on this computer (scripts/checks/runner.js). It is made apart from the
  // engine, so a project on Wheelhouse's own engine has its checks run and reported as one on Archon does: `onRed` and
  // `onPassed` tell a dispatcher what happened, and the own engine, which reads the host's status itself, needs neither.
  function makeChecks(project, { onRed = () => {}, onPassed = () => {} } = {}) {
    const views = () => buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
    const write = (kind, data) => engineWrite(project, kind, data);
    const adapterNow = async () => (await contextFor(project)).adapter();
    return checkRunner({
      project, repo: () => readProject(project)?.repo, permissionLink: INSTALLATIONS_PAGE, hostName: () => (readProject(project)?.host === 'gitlab' ? 'GitLab' : 'GitHub'), stopped, now, run: check,
      adapter: {
        setStatus: async (args) => (await adapterNow()).setStatus(args),
        checkContexts: async (sha) => (await adapterNow()).checkContexts(sha),
      },
      facts: () => checksFacts(project),
      // The helper's mirror, with every head of the host's in it; a project in git alone has them all in its home.
      source: async () => {
        if (readProject(project)?.host === 'local') return homeDir(project);
        const got = await (refreshMirror ?? refreshFetchMirror)(project);
        if (got?.ok === false) throw new Error(got.refused);
        return path.join(stateDir(project), '..', 'mirror.git');
      },
      results: () => signedChecks(project).map((e) => e.data),
      write: ({ event }) => checkWrite(project, event),
      onRed, onPassed,
      // A first red the director chose to mend: the same incident as a red main line, which holds other work.
      onFix: async (commit) => {
        if (!openRedMain(views())) await write('incident', redMainIncident({ id: `first-${commit}` }));
      },
      // No queue asks to hold a project in git alone: the check is the main line's CI, and the merge that made the commit is
      // the suspect (spec 7.6).
      onRedMain: async (commit) => {
        if (readProject(project)?.host !== 'local' || openRedMain(views())) return;
        const suspect = localChanges({ project, git: gitRoute({ run }) }).mergedChanges().find((c) => c.mergeCommit === commit)?.n;
        await write('incident', redMainIncident({ commit, suspect }));
      },
      keep: async () => {
        const got = await doKeepCommand({ project }, await contextFor(project));
        if (got?.ok === false) throw new Error(got.refused);
      },
      note: (words) => write('note', { about: 'engine', words }),
      record: (kind, data) => engineWrite(project, kind, data),
      states: () => signedOf(project, 'checks-state').map((e) => e.data),
      card: (data) => write('question', data),
      answerOf: (id) => views().questions?.[id]?.answer?.label ?? null,
      // A fix's work is its incident's, and no piece of the queue: it has ended when the incident has.
      ended: (work) => {
        if (work === COMMAND_WORK) return readCommand(project)?.merged === true;
        if (work === COMPACT_WORK) {
          const kept = readCompact(project);
          return kept?.merged === true && kept.value === chosenWindow(views().settings, { now: now() });
        }
        const seen = views();
        const entry = seen.work?.[work];
        if (!entry) return work.startsWith(`${FIX_LANE}-`) && openRedMain(seen)?.work !== work;
        return seen.reports?.[work]?.data?.outcome === 'merged' || endedBy(seen.reports ?? {}, work, entry.work);
      },
      // The heads of the changes runs opened, as the host has them: the merge queue brings a change up to date itself.
      // A change a session opened (a feature's, carried on from a hand edit or a request) has no run's record: its work is
      // the one whose feature branch it is, so a project whose checks run here checks that head too and reports on it.
      openHeads: async () => {
        const open = await (await adapterNow()).openRequests();
        const features = open.some((r) => !r.fork && typeof r.head === 'string' && !engineRun.openedOf(project, r.number)) ? views().features ?? {} : {};
        return open.flatMap((r) => {
          if (r.fork || typeof r.head !== 'string') return [];
          const opened = engineRun.openedOf(project, r.number);
          if (opened) return [{ head: r.head, work: opened.work }];
          const work = typeof r.branch === 'string' ? Object.keys(features).find((w) => features[w]?.data?.branch === r.branch) : undefined;
          return work === undefined ? [] : [{ head: r.head, work }];
        });
      },
    });
  }

  function engineDesk(project, engine) {
    const views = () => buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now });
    const settings = () => Object.fromEntries(Object.entries(effectiveSettings({ project: views().settings ?? {}, now })).map(([k, v]) => [k, v.value]));
    const files = path.join(stateDir(project), '..', 'engine');
    const write = (kind, data) => engineWrite(project, kind, data);
    const record = registeredProjects().find((p) => p.project === project)?.record;
    const folder = record?.folder;
    let sweepTrouble = null;
    const dispatcher = dispatchRun({
      engine, project, folder, file: path.join(files, 'dispatch.json'), readViews: views, settings, stopped, now, write,
      config: () => engineConfigOf(project, folder),
      start: (args) => engineRun.start(args),
      readyOf: () => engineRun.readyAll(project),
      mainGreen: () => mainGreen(project),
      stoppedRuns: () => stoppedRunsOf(project),
      fixedRuns: () => engineRun.fixedRuns(project),
      prState: async (pr) => {
        try {
          const adapter = await (await contextFor(project)).adapter();
          const { state } = await adapter.prState(pr);
          return ['merged', 'open', 'closed'].includes(state) ? state : null;
        } catch {
          return null;
        }
      },
      designOf: (work) => (typeof folder === 'string' ? approvedDocument({ checkout: folder, views: views(), work }) : null),
      orderOf: (runId) => orderStore(path.join(engineDirOf(stateDir(project)), 'orders')).load(runId),
      repoOf: () => mergeRepoOf(readProject(project)),
      repoName: () => readProject(project)?.repo,
      notReady: (pr) => engineRun.notReady(project, pr),
      openedBy: (runId) => engineRun.openedBy(project, runId),
      queueFolder: () => (queueFolder ?? ownQueueFolder)(project),
      queuePlace: () => queueFolderOf(project),
      branchPaths: async ({ runId, branch }) => {
        const seen = await engine.inspect(runId);
        const adapter = await adapterNow();
        const mainBranch = await defaultBranchOf(project, adapter);
        return pathsSoFar({ folder: seen?.folder, branch: branch ?? seen?.branch, git: gitRoute({ run }), baseCommit: await adapter.branchHead(mainBranch).catch(() => null), mainBranch });
      },
      moving: () => holdsWork(project),
      isLocal: () => readProject(project)?.host === 'local',
      localQueue: async () => {
        try {
          await oneAtATime(`merge:${project}`, () => sweepLocal(project, dispatcher, write));
          sweepTrouble = null;
        } catch (error) {
          const line = error instanceof Error ? error.message : 'the helper didn\'t say why';
          if (line !== sweepTrouble) await write('note', { about: 'engine', words: `Finished work couldn't be added yet: ${line}` }).catch(() => {});
          sweepTrouble = line;
        }
      },
    });
    const runner = engineRunner({
      engine, file: path.join(files, 'router.json'), readViews: views, write, stopped, now, settings, noteSleep: () => sleeping.beat(),
      workOf: (runId) => engineRunOf(project, runId) ?? dispatcher.workOf(runId),
      titleOf: (work) => (work === MERGE_WORK ? 'the changes waiting to be added' : views().work?.[work]?.work?.data?.title ?? work),
      endRun: async (runId) => endRun({ engine, run: { id: runId, folder: (await engine.inspect(runId))?.folder ?? null }, ...engineStopWith }),
      openedOf: (pr) => engineRun.openedOf(project, pr),
      prOf: (runId) => engineRun.openedBy(project, runId),
      keepReviews: (runId) => engineRun.keepTaskReviews(project, runId),
      prTitleOf: async (pr) => (await (await contextFor(project)).adapter().then((adapter) => adapter.prState(pr))).title ?? null,
      release: (work) => dispatcher.release(work),
      admittedTo: (work, key) => dispatcher.admittedTo(work, key),
      retrying: (runId) => dispatcher.retrying(runId),
      retriesAdmitted: () => dispatcher.retriesAdmitted(),
      delivered: (work, key) => dispatcher.delivered(work, key),
      drop: (work, key) => dispatcher.drop(work, key),
      startAdmitted: (args) => dispatcher.startAdmitted(args),
      carryOver: (work, kept) => dispatcher.carryOver(work, kept),
      handBack: (args) => dispatcher.handBack(args),
      takeBack: (args) => dispatcher.takeBack(args),
      notReady: (pr) => dispatcher.notReady(pr),
      localChange: (pr) => dispatcher.localChange(pr),
      endLeft: (folder) => endRun({ engine, run: { folder }, ...engineStopWith }),
      lostCleared: (work, key) => dispatcher.lostCleared(work, key),
      stoppedRuns: () => stoppedRunsOf(project),
    });
    runner.onEnter((args) => dispatcher.enter(args));
    dispatcher.onStarted((runId, carried) => runner.started(runId, carried));
    dispatcher.onWaiting(() => runner.waitingWork());
    dispatcher.onOwed(() => runner.owedWork());
    dispatcher.onReworks(() => runner.reworkWork());
    dispatcher.onCards(() => runner.openCards());
    dispatcher.onParked(() => runner.parkedHeads());
    dispatcher.onLost(() => runner.lostNow());
    runner.onMergeRuled(() => dispatcher.queueDue());
    const adapterNow = async () => (await contextFor(project)).adapter();
    const checks = makeChecks(project, { onRed: (head, work, tail) => dispatcher.sentBack(work, 'red', tail), onPassed: (work) => dispatcher.passed(work) });
    // A project in git alone: its open changes follow their branches, whatever broke off after a push, and its folder is
    // kept in step with its home.
    const inStep = record?.host !== 'local' ? null : (() => {
      const watch = folderWatch({
        project, folder, file: path.join(files, 'folder.json'), stopped, git: gitRoute({ run }),
        branchOf: async () => defaultBranchOf(project, await adapterNow()),
        card: (data) => write('question', data),
        answerOf: (id) => views().questions?.[id]?.answer?.label ?? null,
        stuck: (id) => { const asked = views().questions?.[id]?.question?.data; return asked !== null && typeof asked === 'object' && questionProblem(asked, { recorded: true }) !== null; },
        note: (words) => write('note', { about: 'engine', words }),
        add: (tip, how) => addHandMade(project, tip, how),
        // One whose head the main version already holds has merged, and is not being checked.
        inFlight: async () => {
          const adapter = await adapterNow();
          const mine = (await adapter.openRequests()).filter((q) => HAND_MADE_BRANCH.test(q.branch));
          if (mine.length === 0) return false;
          const main = await defaultBranchOf(project, adapter);
          // Held by the main version by its commits or by its content: a lane that carried the edit on may have squashed it.
          for (const r of mine) {
            const held = isBranchName(main) && await heldByMain({ project, head: r.head, base: main, git: gitRoute({ run }) }).catch(() => false);
            if (!held) return true;
          }
          return false;
        },
      });
      let trouble = null;
      return async () => {
        if (readProject(project)?.host !== 'local' || holdsWork(project)) return;
        try {
          const adapter = await adapterNow();
          for (const { branch } of await adapter.openRequests()) await adapter.followBranch(branch).catch(() => {});
          await oneAtATime(`merge:${project}`, () => withLocalLock({ dir: projectFolder(project) }, () => homeMoved(project), { now }));
          await watch.tick();
          if (!stopped()) await tidyLocal(project, engine, write, views);
          if (backupDue({ project, main: await adapter.branchHead(await defaultBranchOf(project, adapter)), now })) backupSoon(project);
          trouble = null;
        } catch (error) {
          // No card: the spec's list of them is closed, and this one waits on no decision. The Logbook says it once, so a folder
          // that can't stay in step is never silent.
          const line = error instanceof Error ? error.message : 'the helper didn\'t say why';
          if (line !== trouble) await write('note', { about: 'engine', words: `Your project folder couldn't be kept in step: ${line}` }).catch(() => {});
          trouble = line;
        }
      };
    })();
    return { runner, dispatcher, checks, inStep };
  }
  // --- safekeeping (spec 8.2): what would be lost with this computer, for every project, engine or none ---

  const lanesOn = (project) => {
    const latest = new Map();
    for (const e of listEvents(stateDir(project), { report: () => {} })) {
      if (e.kind === 'run' && typeof e.data?.runId === 'string') latest.set(e.data.runId, { ...latest.get(e.data.runId), ...e.data });
    }
    return [...latest.values()].filter((r) => r.state !== 'ended').map((r) => r.branch);
  };
  const lookAtSafekeeping = (project, { force = false } = {}) => oneAtATime(`safekeeping:${project}`, () => {
    const lanes = lanesOn(project);
    return safekeepingTick({
      project, record: readProject(project), git: gitRoute({ run }), now, mirror: fetchMirrorOf(project), force,
      running: (branch) => lanes.includes(branch),
      refresh: () => (refreshMirror ?? refreshFetchMirror)(project),
    });
  });
  let lookingAround = null;
  function safekeepingRound() {
    lookingAround ??= (async () => {
      for (const { project } of registeredProjects()) {
        if (closing || stopped()) break;
        await lookAtSafekeeping(project).catch(() => {});
      }
    })().finally(() => { lookingAround = null; });
    return lookingAround;
  }

  // A press on the Safekeeping row, its signed record held by now. Each act goes by what the last look read, and is looked at again after.
  // Refused under All stop, whose signed acts the desk lets through. Picking a folder waits on the director, so it runs off to
  // the side of the state queue, and what comes of it shows on the row.
  async function doSafekeeping({ project, action }, ctx) {
    if (stopped()) return STOP_REFUSAL;
    const record = recordOf(project);
    const git = gitRoute({ run });
    const branchNow = async () => defaultBranchOf(project, await ctx.adapter());
    const got = await safekeepingAct(action, {
      status: readStatus(project),
      readings: readReadings(project),
      defaultBranch: record.host === 'local' ? null : await branchNow(),
      keepCopy: (copy) => doKeepCopy({ project, ...copy }, ctx),
      askMove: (host) => askMove({ project, host }),
      bringUp: async () => bringFolderUp({ project, folder: record.folder, branch: await branchNow(), git, from: { dir: fetchMirrorOf(project), remote: 'origin' } }),
      backUpNow: () => oneAtATime(`backup:${project}`, () => backUp({ project, git, now })),
      chooseSoon: () => {
        chooseFolder({
          pick: () => pickFolder({ run }),
          choose: (folder) => chooseBackupFolder({ project, folder }),
          noteRefused: (why) => noteBackupFolderRefused(project, why),
          backUpNow: () => oneAtATime(`backup:${project}`, () => backUp({ project, git, now })),
          look: () => lookAtSafekeeping(project),
        }).catch(() => {});
      },
      look: (how) => lookAtSafekeeping(project, how),
      prompt: SAVE_PROMPT,
    });
    await lookAtSafekeeping(project).catch(() => {});
    return got.refused === undefined ? got : { ok: false, refused: got.refused };
  }

  // --- the move to a host (spec 9) ---

  // The project-files change: the merge queue's policy added and `worktree.remote` gone, on one pull request the helper writes
  // and merges itself. The director's click on the move's card stands for it, and protection only comes on after it.
  async function doMoveFiles(project, target) {
    let engine = null;
    try { engine = engineFor(project); } catch { engine = null; }
    if (!engine) return { ok: true };
    const ctx = await contextFor(project);
    const adapter = await ctx.adapter();
    const defaultBranch = await defaultBranchOf(project, adapter);
    const fromMirror = await oneAtATime(`mirror:${project}`, () => inMirror(project, ctx, async ({ must }) => {
      const { head } = await defaultHistory(must, defaultBranch);
      const listed = await must(['ls-tree', '-r', '-z', '--name-only', head, '--', ...ENGINE_FILES], 'reading the project\'s files');
      const config = listed.split('\0').includes(ARCHON_CONFIG_FILE) ? await must(['show', `${head}:${ARCHON_CONFIG_FILE}`], 'reading the project\'s files') : null;
      const dated = (await must(['log', '--no-walk', '--format=%ct', head], 'reading the default branch\'s date')).trim();
      return { head, policy: listed.split('\0').includes(POLICY_FILE), config, at: `${dated} +0000` };
    }));
    const files = {};
    if (!fromMirror.policy) files[POLICY_FILE] = maintainersText([await adapter.login()]);
    const left = fromMirror.config?.replace(new RegExp(`^[ \\t]+remote:[ \\t]*${FOLDER_REMOTE}[ \\t]*\\r?\\n`, 'm'), '') ?? null;
    if (left !== fromMirror.config) files[ARCHON_CONFIG_FILE] = left;
    if (Object.keys(files).length === 0) return { ok: true };
    const branch = `wheelhouse-move-${fromMirror.head.slice(0, 12)}`;
    const title = `Set this project up for ${HOSTS[target.host]}`;
    const made = await ownChange(project, ctx, { branch, base: fromMirror, files, title, defaultBranch });
    if (made.refused) return { ok: false, refused: made.refused };
    const number = (await adapter.openRequests()).find((r) => r.branch === branch)?.number
      ?? (await adapter.openPr({ head: branch, base: defaultBranch, title, body: `Wheelhouse wrote this when the director moved the project to ${HOSTS[target.host]}, and merges it itself.` })).number;
    const merged = await adapter.merge({ number, sha: made.commit });
    if (merged?.merged !== true) return { ok: false, refused: merged?.reason ?? 'the host did not merge the project\'s files' };
    await (refreshMirror ?? refreshFetchMirror)(project).catch(() => {});
    return { ok: true };
  }

  // A local change's review carries to its pull request, as the commit is the same. So does its check, which names that commit,
  // so it isn't run again: it is only told to the host, which has heard nothing of it.
  async function carryChange(project, { n, number, head }) {
    const reviews = signedOf(project, 'review').filter((e) => e.data.pr === n && e.data.commit === head);
    for (const { data } of reviews) await checkWrite(project, sign(makeEvent({ kind: 'review', data: { ...data, pr: number }, now })));
    checksOf(project)?.reportAgain(head);
  }

  function moveWays(project) {
    return {
      running: () => engineRunsAtWork(project),
      // What the helper keeps of the project's old place: its main line's name, and Archon's way to read the host, where it needs one.
      moved: () => {
        defaults.delete(project);
        writeMirrorRule(project);
      },
      connect: (args) => (connectHost ?? hostStep({ run }).forProject)({ ...args, stopped, now, narrow: launchedIn(project) || readProject(project)?.connection?.locked === true, locked: readProject(project)?.connection?.locked === true }),
      adapter: async () => (await contextFor(project)).adapter(),
      reach: (target) => ({ env: directorGitEnv({ host: target.host, base: target.connection?.baseUrl }), reach: reachFor(target.remoteUrl) }),
      write: ({ event }) => checkWrite(project, event),
      carry: (change) => carryChange(project, change),
      carried: (numbers) => engineRun.carryNumbers(project, numbers),
      files: (target) => doMoveFiles(project, target),
      protect: async ({ host, repo }) => {
        if (protectHost !== undefined) return protectHost({ host, repo });
        const api = host === 'gitlab' ? await directorGitlabApi({ run, via }) : undefined;
        const realUsers = launchedIn(project);
        return switchOnAsDirector({ host, repo, run, api, realUsers });
      },
      lock: async () => {
        const ctx = await contextFor(project);
        const got = await routes['/lock/take']({ project }, ctx);
        if (got?.ok !== true) throw new Error(got?.refused ?? 'The lock could not be taken');
      },
    };
  }

  const moves = new Map();
  function moveOf(project) {
    if (!moves.has(project)) {
      moves.set(project, moveWatch({
        project, ways: moveWays(project), now, stopped, run,
        card: (data) => engineWrite(project, 'question', data),
        answerOf: (id) => buildViews(listEvents(stateDir(project), { report: () => {} }), ownKeyOnly(), { now }).questions?.[id]?.answer?.label ?? null,
        note: (words) => engineWrite(project, 'note', { about: 'engine', words }),
      }));
    }
    return moves.get(project);
  }

  // POST /local/move { project, host }: the card that asks. Nothing moves before the director's answer to it.
  async function askMove({ project, host }) {
    if (stopped()) return STOP_REFUSAL;
    if (!Object.hasOwn(HOSTS, host)) refuse('A project moves to GitHub or GitLab');
    if (readProject(project)?.host !== 'local') refuse('This project is already on a host');
    return { ok: true, ...(await moveOf(project).ask(host)) };
  }

  // One look at each project with a move, one project's at a time. A sign-in can wait for minutes, so each runs off to the side.
  const moveLooks = new Map();
  function moveRound() {
    for (const { project } of registeredProjects()) {
      if (readMove(project) === null || moveLooks.has(project)) continue;
      moveLooks.set(project, oneAtATime(`merge:${project}`, () => moveOf(project).tick()).catch(() => {}).finally(() => moveLooks.delete(project)));
    }
    return Promise.all(moveLooks.values());
  }

  // One look for every project on the engine, one at a time.
  let ticking = null;
  function engineTick() {
    ticking ??= (async () => {
      // A project that gained an engine leaves its runner to the engine host's: the old one is ended before either ticks.
      for (const project of handedOver) {
        const at = checkHosts.findIndex((h) => h.project === project);
        if (at !== -1) await checkHosts.splice(at, 1)[0].checks.stop().catch(() => {});
      }
      handedOver.clear();
      for (const { runner, dispatcher, checks, inStep } of engineHosts) {
        if (closing) break;
        await runner.tick().catch(() => {});
        await dispatcher.tick().catch(() => {});
        await inStep?.().catch(() => {});
        await checks.tick().catch(() => {});
      }
      for (const { checks } of checkHosts) {
        if (closing) break;
        await checks.tick().catch(() => {});
      }
    })().finally(() => { ticking = null; });
    return ticking;
  }

  // A late beat of the tick means the computer slept. The span goes on every project's record ahead of the tick, and
  // the runner beats again just before it reads a run's minutes, since a sleep can fall inside a tick already going:
  // `caps` must see the span or cancel the very run it keeps.
  const sleeping = sleepWatch({ now, write: (gap) => Promise.all(engineHosts.map(({ project }) => engineWrite(project, 'slept', gap))) });

  // An agent written by another version takes effect only once launchd loads it again: once, when the helper starts.
  async function renewLoginStart() {
    let got;
    try {
      const entry = renewedEntry({ platform, root: OWN_ROOT, script: HELPER_START_SCRIPT });
      if (entry === null) return;
      got = await reloadLoginStart({ run, entry });
    } catch (error) {
      got = { reloaded: false, why: error.message };
    }
    const words = got.reloaded ? (got.tookOver ? 'Wheelhouse\'s helper was set to start from a temporary copy of Wheelhouse. It now starts from this install, and comes back within a minute if it stops.' : 'Wheelhouse\'s helper now comes back within a minute if it stops.') : `What starts Wheelhouse's helper couldn't be brought up to date: ${got.why}.`;
    await Promise.allSettled(engineHosts.map(({ project }) => engineWrite(project, 'note', { about: 'engine', words })));
  }


  // Waits, too, for work queued after an answer (the mirror's tidy): on Windows a folder
  // a git process is working in can't be removed. Photographing and comparing stop after the
  // picture under way.
  let closed = null;
  function close() {
    closed ??= (async () => {
      closing = true;
      if (stopWatch) clearInterval(stopWatch);
      if (dispatchWatch) clearInterval(dispatchWatch);
      if (safekeepingWatch) clearInterval(safekeepingWatch);
      if (idleWatch) clearInterval(idleWatch);
      await lookingAround?.catch(() => {});
      await sleeping.beat();
      await ticking?.catch(() => {});
      await renewing;
      await engineStopping?.catch(() => {});
      await Promise.race([
        Promise.allSettled([...checkHosts, ...engineHosts].map(({ checks }) => checks.stop())),
        new Promise((resolve) => { setTimeout(resolve, CHECK_END_MS).unref?.(); }),
      ]);
      await Promise.allSettled(engineHosts.map(({ host }) => host.stop()));
      // The engine room's console goes with the helper that keeps it.
      try { room?.stop(); } catch { /* it has gone */ }
      await new Promise((resolve) => {
        server.close(() => {
          if (!pipe) fs.rmSync(address, { force: true });
          resolve();
        });
        server.closeAllConnections?.();
      });
      while (queues.size > 0) await Promise.allSettled([...queues.values()]);
    })();
    return closed;
  }

  // The board's two lines that need the keys folder or a write in the home, which no hook may do: the look at Wheelhouse's own
  // files and the key renewal. The helper works them out and the board reads them from its health answer; kept ten minutes.
  let guardKept = null;
  // The weekly look for a newer release runs in the background and is never waited for: the board reads the
  // answer it kept (scripts/update/board.js), and a look that is slow gives up by itself.
  let looking = false;
  function lookForRelease() {
    if (releaseList === null || looking) return;
    try {
      if (!readLatest({ now }).due) return;
    } catch { return; }
    looking = true;
    lookForLatest({ now, list: releaseList }).catch(() => {}).finally(() => { looking = false; });
  }
  // The look at Wheelhouse's own files follows the plugin folders Claude Code has in use (not the helper's own), and may read
  // the release tag's files; so it runs in the background, and the board reads its last answer. Kept ten minutes, or until
  // the baseline is written by another hand (setup makes it afresh at its health check), when the answer kept is stale.
  let ownKept = null;
  let ownRunning = false;
  const baselineTime = () => {
    try {
      return fs.statSync(ownFilesFile()).mtimeMs;
    } catch {
      return null;
    }
  };
  function ownFilesLines() {
    const at = now().getTime();
    // An answer made before the baseline was written afresh names changes the baseline now holds, so it is not shown again.
    if (ownKept !== null && baselineTime() !== ownKept.baseline) ownKept = null;
    if (!ownRunning && (ownKept === null || at - ownKept.at >= 10 * 60 * 1000)) {
      ownRunning = true;
      (async () => {
        const lines = {};
        try {
          // A helper run from a folder other than the installed plugin (a test, a checkout) looks at that folder only.
          const installed = pluginRoot === OWN_ROOT;
          const where = {
            root: pluginRoot,
            now,
            ...(installed ? { projects: registeredProjects().map(({ record }) => record?.folder).filter(Boolean) } : { claudeHome: path.join(wheelhouseHome(), 'no-claude-home') }),
          };
          const result = await checkOwnFiles(where);
          const line = ownFilesLine(result.changed, { ...where, folders: result.folders.map((f) => f.folder) });
          const named = [line, result.refused].filter((l) => typeof l === 'string');
          if (named.length > 0) lines.ownFilesLine = named.join('. ');
          if (typeof result.calm === 'string') lines.ownFilesCalm = result.calm;
        } catch { /* the look is made again next time */ }
        ownKept = { at: now().getTime(), lines, baseline: baselineTime() };
      })().finally(() => { ownRunning = false; });
    }
    return ownKept?.lines ?? {};
  }
  function guardLines() {
    lookForRelease();
    const at = now().getTime();
    if (guardKept !== null && at - guardKept.at < 10 * 60 * 1000) return { ...guardKept.lines, ...ownFilesLines() };
    const lines = {};
    try {
      const enrolled = readEnrolled();
      const events = registeredProjects().flatMap(({ project }) => listEvents(stateDir(project), { report: () => {} }));
      const due = keyRenewalDue({ events, now: now(), lastRenewal: lastKeyRenewal(enrolled, computerId()) });
      if (due.due) lines.keyRenewal = { due: true, why: due.why };
    } catch { /* as above */ }
    guardKept = { at, lines };
    return { ...lines, ...ownFilesLines() };
  }

  // What keeps the helper from stopping now, in a few plain words, or null when it is idle. Doubt counts as busy.
  function busyWith() {
    try {
      if (setup.busy()) return 'a setup step is running';
      if (queues.size > 0) return 'a push or merge is under way';
      for (const { checks } of checkHosts) if (checks.running()) return 'a check is running';
      for (const { project, dispatcher, checks } of engineHosts) {
        if (checks.running()) return 'a check is running';
        if (engineRunsAtWork(project).length > 0) return 'a build run is going';
      }
      return null;
    } catch {
      return 'it could not tell whether it is idle';
    }
  }

  // Set from the moment the helper has said it will make way, so nothing new starts between that answer and the close:
  // 'update' when an update asked (it finishes what is running first), true when a session of a newer copy asked.
  let retiring = false;
  // The requests being answered now. An update's retire closes only once these have been answered.
  let inflight = 0;
  const UPDATING = 'Wheelhouse is updating; try again in a minute';
  const UPDATE_POLL_MS = 100;

  // Closes the helper once the requests being answered have been answered. A run at work does not hold
  // it: the next helper reads its state from disk. The bound in the retire route is what ends a wait that never ends.
  function closeWhenIdle() {
    const look = () => {
      if (closing || retiring !== 'update') return;
      if (inflight === 0) Promise.resolve().then(() => onStop(close)).catch(() => {});
      else setTimeout(look, UPDATE_POLL_MS);
    };
    look();
  }

  // Runs `fn` once, when the answer has gone or the caller has dropped, whichever comes first.
  function afterAnswer(res, fn) {
    let done = false;
    const once = () => { if (!done) { done = true; fn(); } };
    res.once('finish', once);
    res.once('close', once);
  }

  // What still goes through while the helper makes way for an update: All stop, and lifting it.
  const UPDATE_THROUGH = ['/stop/set', '/cards/hook-click', '/update/status', '/update/answer'];

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://helper');
    inflight += 1;
    res.once('close', () => { inflight -= 1; });
    if (retiring === 'update' && url.pathname === '/helper/retire') {
      // Asked again while making way for an update: the answer is the same, and nothing more is done.
      req.resume();
      return send(res, 200, { ok: true, retired: true });
    }
    const through = retiring === 'update' && !closing && (UPDATE_THROUGH.includes(url.pathname) || url.pathname === '/desk/act');
    if ((closing || retiring) && url.pathname !== '/health' && !through) {
      req.resume();
      return send(res, 200, { ok: false, refused: retiring === 'update' ? UPDATING : 'the helper is making way for a newer one; ask again' });
    }
    if (url.pathname === '/health') {
      const away = awayLog.fresh();
      const roomOpen = room?.line() ?? null;
      const guards = guardLines();
      return send(res, 200, { ok: true, pid: process.pid, ...guards, ...(PLUGIN_VERSION ? { version: PLUGIN_VERSION } : {}), ...(Object.keys(away).length > 0 ? { away } : {}), ...(roomOpen ? { engineRoom: roomOpen } : {}) });
    }
    const route = Object.hasOwn(routes, url.pathname) ? routes[url.pathname] : null;
    if (!route) {
      req.resume();
      return send(res, 404, { ok: false, refused: 'unknown request' });
    }
    if (req.method !== 'POST') {
      req.resume();
      return send(res, 405, { ok: false, refused: 'requests to the helper are POST' });
    }
    const raw = await readBody(req, res);
    if (raw === null) return undefined;
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return send(res, 400, { ok: false, refused: 'the request is not JSON' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return send(res, 400, { ok: false, refused: 'the request must be a JSON object' });
    }
    // The desk's acts that stop things, and lift the stop, go through an update; every other act waits for it.
    if (retiring === 'update' && url.pathname === '/desk/act' && !DESK_STOP_ACTS.includes(body.command)) {
      return send(res, 200, { ok: false, refused: UPDATING });
    }
    if (url.pathname === '/helper/retire') {
      // A session of a newer copy of the plugin asks this helper to make way. It stops only when idle: no setup step, push,
      // merge or engine run under way. Otherwise it says what keeps it, and goes on.
      // An update (`forUpdate: true`) makes way whatever is under way: it refuses new work at once, lets what is running
      // finish, and closes when nothing is. Only the boolean true counts.
      if (body.forUpdate === true) {
        // Only while an update job holds the update lock: any other caller on the socket is refused and nothing changes.
        let held = false;
        try { held = updateHeld() === true; } catch { /* taken as not held */ }
        if (!held) return send(res, 200, { ok: false, refused: 'no update is under way, so the helper is not retired for one' });
        retiring = 'update';
        // The helper makes way for at most updateBoundMs; one that has not closed by then serves normally again.
        const bound = setTimeout(() => { if (!closing) retiring = false; }, updateBoundMs);
        bound.unref?.();
        afterAnswer(res, closeWhenIdle);
        return send(res, 200, { ok: true, retired: true });
      }
      const why = busyWith();
      if (why !== null) return send(res, 200, { ok: true, retired: false, busy: why });
      retiring = true;
      afterAnswer(res, () => { Promise.resolve().then(() => onStop(close)).catch(() => {}); });
      return send(res, 200, { ok: true, retired: true });
    }
    if (url.pathname === '/stop/set') {
      // Anyone may set STOP: a false alarm costs only a pause. No route lifts it but a click on its card in the chat (the prompt record's, or /cards/hook-click). `by: 'prompt'` records that
      // the director's STOP word set it, from a hook that only reads (ruling P5-18), and `by: 'runbook'` the runbook's first
      // step; anything else is the helper.
      // The engine's runs are cancelled after STOP is set, never before: by default the answer doesn't wait for it;
      // `wait: true` (the runbook's first step) waits and says what was cancelled.
      try {
        setStop({ by: body.by === 'prompt' || body.by === 'runbook' ? body.by : 'helper', now });
        const stopping = stopEngines();
        stopping.catch(() => {});
        if (body.wait !== true) return send(res, 200, { ok: true });
        const engine = await stopping.catch(() => null);
        return send(res, 200, engine ? { ok: true, engine: { said: engine.said, cancelled: engine.cancelled, paused: engine.paused, ended: engine.ended, survivors: engine.survivors } } : { ok: true });
      } catch {
        return send(res, 200, { ok: false, refused: 'All stop could not be recorded' });
      }
    }
    if (url.pathname.startsWith('/engine/') || url.pathname.startsWith('/broker/')) {
      // A run's steps know the run, not the project: each route finds the project from the run itself.
      try {
        onArrive(url.pathname);
        return send(res, 200, cleanDeep(await route(body), []));
      } catch (error) {
        return send(res, 200, { ok: false, refused: clean(error instanceof Error ? error.message : '', []) || 'the request failed' });
      }
    }
    if (url.pathname === '/alert') {
      // An alert needs no connection to the host, so a broken sign-in can't stop it: it is answered without the project's context.
      try {
        onArrive(url.pathname);
        return send(res, 200, await doAlert({ project: checkProject(body.project), count: body.count, kind: body.kind }));
      } catch (error) {
        return send(res, 200, { ok: false, refused: clean(error instanceof Error ? error.message : '', []) || 'the request failed' });
      }
    }
    if (url.pathname.startsWith('/setup/') || url.pathname.startsWith('/measures/') || url.pathname.startsWith('/update/')) {
      // Setup's routes and the baseline's have no project, so no project's secrets: their answers
      // are cleaned as the other routes' are, without them. A refusal, and each line status gives
      // (a step that did not finish says why, in an installer's own words), get the key-like scrub
      // too. Nothing here is logged: the baseline's figures go back only in the card.
      try {
        onArrive(url.pathname);
        const answer = cleanDeep(await route(body), []);
        if (typeof answer?.refused === 'string') answer.refused = clean(answer.refused, []) || 'the request failed';
        if (Array.isArray(answer?.lines)) answer.lines = answer.lines.map((line) => `${/^\s*/.exec(String(line))[0]}${clean(line, [])}`);
        // The last uninstall on this computer stops the helper, once the answer giving its end has gone.
        if (url.pathname === '/setup/uninstall/status' && answer?.helperStops === true) {
          res.once('finish', () => { Promise.resolve().then(() => onStop(close)).catch(() => {}); });
        }
        return send(res, 200, answer);
      } catch (error) {
        const message = error instanceof SetupRefusal || error instanceof Error ? error.message : '';
        return send(res, 200, { ok: false, refused: clean(message, []) || 'the request failed' });
      }
    }
    let ctx = null;
    try {
      const runbookRoute = url.pathname.startsWith('/runbook/');
      // runbook.js, a feature session's commands and the front desk run inside the sandbox, which
      // cannot read ~/.wheelhouse: they send their folder, and the project is placed here.
      if ((runbookRoute || FOLDER_ROUTES.includes(url.pathname) || PLACED_ROUTES.includes(url.pathname)) && body.cwd !== undefined) body = placed(body);
      // A data check is ended when the caller gives up: its connection closing before the answer goes out.
      if (url.pathname === '/data/check') {
        const gone = new AbortController();
        res.once('close', () => { if (!res.writableFinished) gone.abort(); });
        body = { ...body, gone: gone.signal };
      }
      // Whether a push was placed by its folder is the helper's to say, never the caller's.
      if (url.pathname === '/push') body = { ...body, byFolder: body.cwd !== undefined };
      // The foreman's commands send their folder, which must be the main checkout (ruling R156).
      if (url.pathname === '/foreman/run') body = { ...body, project: placeMainCheckout(body.folder) };
      if (url.pathname.startsWith('/profile/')) {
        ctx = await profileContext();
      } else {
        const project = checkProject(body.project);
        ctx = await contextFor(project, { fallBack: runbookRoute || FALL_BACK_ROUTES.includes(url.pathname) });
      }
      onArrive(url.pathname); // for tests: the request is about to enter its queue
      const answer = await route(body, ctx);
      return send(res, 200, cleanDeep(answer, ctx.secrets));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'the request failed';
      // Every merge answer carries what was found in the changed files: nothing, when it failed first.
      const found = url.pathname === '/merge' ? { guardrailPaths: [], criticalAreas: [] } : {};
      // A push's code and the card it raised (lock.js carries them) go on in the answer, so a caller keys on them, not on the words.
      const carried = Object.fromEntries(['code', 'needs', 'card'].filter((k) => typeof error?.carry?.[k] === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(error.carry[k])).map((k) => [k, error.carry[k]]));
      return send(res, 200, { ok: false, refused: clean(message, ctx?.secrets ?? []) || 'the request failed', ...found, ...carried });
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, { ok: false, refused: 'the helper could not answer' });
    });
  });
  try {
    await new Promise((resolve, reject) => {
      const onError = async (error) => {
        if (error.code !== 'EADDRINUSE') return reject(error);
        // Another helper may have started between the probe and now: ask again,
        // and never remove what it made.
        const again = await probe(address);
        reject(new Error(again === 'helper' ? ALREADY : 'The helper\'s address is in use, so the helper was not started'));
      };
      server.once('error', onError);
      server.listen(address, () => {
        server.off('error', onError);
        resolve();
      });
    });
    if (!pipe) {
      try { fs.chmodSync(address, 0o600); } catch { /* not supported here */ }
    }
  } finally {
    releaseStart();
  }
  startEngineHosts();
  const renewing = renewLoginStart();
  // The watcher's keep-alive: each project's watcher is started again when it has stopped. The configuration is read from the
  // project's folder, for whether the project is set up; no shape is read from it (every project is Shape 1).
  async function watcherRound() {
    const projects = registeredProjects();
    const folders = new Map(projects.map(({ project, record }) => [project, record?.folder]));
    await keepAllAlive({
      projects: [...folders.keys()],
      skip: (project) => uninstallProgress(folders.get(project))?.state === 'running',
      clientFor: (project) => ({
        config: async () => {
          const file = path.join(String(folders.get(project)), ...CONFIG_FILE.split('/'));
          return fs.existsSync(file) ? { ok: true, config: JSON.parse(fs.readFileSync(file, 'utf8')) } : { ok: false };
        },
      }),
      pluginRoot,
    });
  }
  // The hourly sign-in look (builders design, section 10.2): while a fact stands, one tiny session a hour checks again, because the
  // director may sign in without telling Wheelhouse. A passing check clears the fact; the waker sends the held wakes on its next tick.
  // Loaded when first needed, so a helper with no fact never reads it.
  let signInLook = null;
  async function signInRound() {
    if (signInLook === null) {
      const { makeHourlyRecheck } = await import('../setup/builder-sign-in.js');
      const { storedLaunch } = await import('../lib/launch-stored.js');
      signInLook = makeHourlyRecheck({ home: wheelhouseHome, now, launchFor: () => storedLaunch(), ...(signInCheck ? { check: signInCheck } : {}) });
    }
    return signInLook();
  }
  const safekeepingWatch = setInterval(() => { safekeepingRound().catch(() => {}); moveRound().catch(() => {}); watcherRound().catch(() => {}); undoRound().catch(() => {}); signInRound().catch(() => {}); }, dispatchMs);
  safekeepingWatch.unref?.();

  // A throwaway home's helper stops an hour after the last session of its home (design 12A.2), by its own normal close, as
  // the watcher does. The default home's helper never does. A missing or unreadable session time is no reason: only a time
  // read twice, a moment apart, as older than the hour stops it. The next session's keep-alive starts a helper again. It
  // stops only when nothing keeps it (busyWith); doubt counts as busy.
  const servedHome = wheelhouseHome();
  let idleLooking = false;
  const idleRound = async () => {
    if (idleLooking || closing || retiring) return;
    idleLooking = true;
    try {
      if (!throwawayIdle(servedHome, { now })) return;
      await new Promise((resolve) => { setTimeout(resolve, idleConfirmMs).unref?.(); });
      if (closing || retiring || !throwawayIdle(servedHome, { now }) || busyWith() !== null) return;
      retiring = true;
      Promise.resolve().then(() => onStop(close)).catch(() => {});
    } catch { /* it carries on */ } finally { idleLooking = false; }
  };
  const idleWatch = setInterval(() => { idleRound().catch(() => {}); }, idleLookMs);
  idleWatch.unref?.();

  // `engine.start` is the helper's own way to start a run (the dispatcher's): no route starts one.
  return { address, close, engine: { start: (args) => engineRun.start(args), tick: () => engineTick() }, safekeeping: { tick: () => safekeepingRound() }, watcher: { tick: () => watcherRound() }, move: { tick: () => moveRound() }, undo: { tick: () => undoRound() }, signIn: { tick: () => signInRound() }, idle: { tick: () => idleRound() } };
}
