// scripts/state/events.js
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { computerId, stateDir } from '../lib/paths.js';
import { sign, verify } from './signing.js';
import { scanContent } from './secret-scan.js';
import { briefProblem, briefWords } from './brief.js';
import { canonicalJson } from '../lib/canonical.js';
import { settingsLine } from '../lib/settings-card.js';
import { RELEASE_LABEL, RELEASE_TAG, releaseLine, UPDATE_LABEL, updateLine, keepControlLine, approvalLine, setLineOf, CODE_ALPHABET, SETUP_TITLES, SETUP_LABEL, CONFIRM_ALL_LABEL, BASELINE_LABEL, baselineLine, TRUST_LABEL, trustLine, TAKEOVER_LABEL, takeOverLine, seatTakeOverLine, SEAT_SESSION, isSeatSince, APP_ID, pairLine, unpairLine, UNINSTALL_LABEL, uninstallLine, isLineName } from './card-lines.js';
import { carriesFigures, CARRIES_BASELINE } from '../lib/measures-clicks.js';
import { LANES, FEATURE_STEPS, PAUSED_FOR, REPORT_OUTCOMES, SLUG, UUID, HASH, mayReplace } from '../lib/build-loop.js';
import { CARD, CARD_KINDS, PUT_OFF } from '../lib/front-desk.js';
import { SETUP_QUESTION_ID } from '../lib/setup-clicks.js';
import { SEND_BACK } from '../lib/calm-words.js';
import { LEVELS } from '../crew/levels.js';
import { WHERE } from '../cards/answered.js';
import { isModelName } from '../gate/guardrails.js';
import { AGENT_KINDS } from '../decisions/line.js';

// The most lines a note left at the helm may run to.
export const HELM_NOTE_LINES = 5;

export const PLAIN_KINDS = [
  'request', 'ruling', 'level', 'glossary', 'idea', 'rejection', 'card', 'card-answer',
  'setting', 'dispatch', 'merge', 'note', 'blocker', 'risk', 'decision',
  'work', 'feature', 'question', 'report', 'incident', 'amendment', 'reversal', 'asked', 'gate-asks',
  'lineage-hold', 'lineage-lift', 'activity', 'control-file-lift', 'survey', 'column-ready', 'premium-rest', 'chat-steer',
  'run', 'ask', 'cost', 'preview', 'lesson', 'incident-closed', 'reproduced', 'brief', 'slept', 'agent-call', 'self-merged', 'watch', 'aside-overlap', 'question-closed',
  'helm', 'helm-ended', 'helm-note', 'start-failing',
];
// `control-file` is the watcher's own finding (ruling P7-33): signed, so no session can write one. So is `usage-card`,
// the front desk's session start's offer (design section 14.6): a click on its card's switch is the director's
// confirmation of the change, so only an offer this computer's hook signed counts.
// `premium-card` is the helper's offer of the premium model's card (design section 14.6), signed the same way: a click on
// one of its Allow options is the director's confirmation of the premium setting it names. So is `premium-check`, the
// helper's own reading of what Claude Code's premium alias stands for after the director's Yes (/premium/check): the
// premium pin is the model it names, so only a check this computer's helper signed counts. And `premium-failed`, the
// helper's own reading that the premium model's evaluation failed for a Yes, which brings the director its card.
// `provenance` is the helper's record of what built the pull requests of a branch (design section 22, R147): signed, so
// the merge gate reads it from the state rather than from the pull request's body, which names nothing that built it.
// `check` is the helper's result of a project's tests on this computer (local checks, spec 4.3): signed, so the permit
// reads a run that happened, never a status anyone could post. `checks-state` says whether the project's tests count, which
// lets merges pass with none, and `checks-found` is the command the finder found, which a check runs: both the helper's.
// `change` is a local change as it stands (spec 7.1), the helper's too: it names the head the local queue merges.
// `decision-answer` is the director's own typed reply to a decision shown as a chat message (scripts/decisions/answer.js):
// the question, its number, the letter chosen (or `own` for their own words) and their words. Signed, so only the prompt
// hook of a front-desk session the director typed in can make one; nothing an agent writes counts.
// `data-route-approved` is the director's one approval of a read-only route to a project's real data, naming the one command
// that may run on it (scripts/host/data-route.js). Signed, so only the director's own word makes one; the helper alone
// reads it, and no agent can write one. A caller can't send one through /state/record either (checkRecord): a process with
// this computer's key could otherwise mint it. Only the helper, from the director's own words, will record it.
// `by-hand` ties the director's answer on the card for changes made by hand to the one local change the helper opened for it,
// at the commit that was pressed on: signed, so only the helper's own tie lets that answer approve work (scripts/state/views.js).
export const PROTECTED_KINDS = ['confirmation', 'approval', 'review', 'action', 'shown', 'control-file', 'usage-card', 'premium-card', 'premium-check', 'premium-failed', 'provenance', 'check', 'checks-state', 'checks-found', 'change', 'by-hand', 'decision-answer', 'data-route-approved'];
// Plain kinds only the helper itself records, from what it read itself: no caller writes one
// through /state/write. The survey (design section 15, ruling A1) is taken and recorded in the
// helper, when setup finishes and when it is taken again. A column-ready record (design section 14.6) is the
// evaluation's, through the helper's own writer (/state/column-ready, which reads and checks the evaluation's records
// itself), so no session can mark a Thoroughness column ready.
// The engine's records are the helper's too: it writes `run`, `ask`, `cost` and `preview` from what the engine reports.
// `incident-closed` is the helper's own reading that a red-main incident is over (the main line's checks green again).
// `reproduced` is the helper's own keeping of a bug's reproduction, read from the engine's record of the bug lane's steps.
// An incident's fields that make it a red main line's (scripts/engine/fix-main.js): only the helper's card router writes
// them, since such an incident holds all work and names the pull request the director is told to undo.
export const RED_MAIN_FIELDS = ['kind', 'suspect', 'work'];
export const RED_MAIN_OWN = 'only the helper records a red main line\'s incident';

export const HELPER_ONLY_KINDS = ['survey', 'column-ready', 'run', 'ask', 'cost', 'preview', 'incident-closed', 'reproduced', 'check', 'checks-state', 'checks-found', 'change', 'by-hand', 'slept', 'self-merged'];
const KINDS = new Set([...PLAIN_KINDS, ...PROTECTED_KINDS]);

const ACTIONS = ['lift-stop', 'runbook', 'ci-push', 'approve-work', 'answer', 'amend', 'lift-incident', 'incident-fix', 'setup', 'setup-answer', 'confirm-all', 'baseline', 'trust', 'take-over', 'seat-take-over', 'pair-client', 'unpair-client', 'uninstall', 'keep-main', 'keep-control-files', 'undo-merge', 'undo-main', 'alerts-keep', 'safekeeping', 'send-back', 'approve-release', 'update-helper-answer', 'update-click', 'confirm-settings'];
// The fields each action carries beyond the card's question and the label clicked.
const ACTION_OWN = {
  'lift-stop': [],
  runbook: ['step', 'sha'],
  'ci-push': ['branch', 'sha'],
  'approve-work': ['work', 'lane', 'hash', 'shownFirst'],
  answer: ['questionId', 'questionHash'],
  amend: ['work', 'hash'],
  'lift-incident': ['incident'],
  'incident-fix': ['incident', 'pr'],
  // A setup step's click: the run the card was shown for (so a click on one folder's card can't
  // stand for another's), the step and the full SHA-256 of the list of changes its card showed.
  setup: ['runId', 'step', 'hash'],
  // The director's answer to a question a setup step asked (ruling R30): the run and step it was
  // asked for, the question's id within the step, and the option clicked as `label` or, on a card
  // that takes one, the text typed as `text`; the other is null.
  'setup-answer': ['runId', 'step', 'questionId', 'text'],
  // The director's Confirm all on setup's card of the rules found in a project (ruling R35): the
  // full hash of the list the card's line names, and the ids of the rulings the click recorded from
  // it, one per rule listed, each confirmed by its own confirmation.
  'confirm-all': ['hash', 'ids'],
  // The baseline card's click: the full hash of the figures it read back. Its question is the
  // card's set line alone, so the click carries no figure. It is kept in
  // <wheelhouseHome()>/measures/clicks/ and never written to the state (writeEvent refuses it).
  baseline: ['hash'],
  // The director's Trust it on a trust card (ruling R80): the other computer's id, when its key was
  // added to the profile, the key's fingerprint and its full SHA-256 (ruling R107). Its question is
  // the card's set line alone. It is kept in <wheelhouseHome()>/trust/ and never written to the
  // state (writeEvent refuses it).
  trust: ['computer', 'at', 'fingerprint', 'keyHash'],
  // The director's Take over here (design section 9): the computer that held the lock and the counter it held it
  // at, as the card showed them. The helper takes the lock only while it still stands so.
  'take-over': ['holder', 'counter'],
  // The director's Take over here on the card that offers the First Mate's seat (one-First-Mate design, section 6.4): the
  // window session that held the seat and since when, as the card showed them. The prompt hook moves the seat only while it
  // still stands so. A separate action, so the helper's lock take-over never reads it.
  'seat-take-over': ['session', 'since'],
  // A later app paired with the desk, or unpaired (spec 5.3): its id and its key's twelve-character fingerprint.
  'pair-client': ['client', 'fingerprint'],
  'unpair-client': ['client', 'fingerprint'],
  // The director's Remove it on uninstall's card (ruling R90): the project its line names (the
  // project's slug, or the folder's own name when none is registered there) and the full SHA-256 of
  // the list uninstall puts back. Its question is the card's set line alone. It is kept in
  // <wheelhouseHome()>/setup/clicks/, as a setup click is, where the helper reads it.
  uninstall: ['project', 'hash'],
  // The director's Keep it, on a Lean project's card about a main version moved outside the
  // helper (ruling P5-27 f): the main version the record held and the one the store holds, each in full.
  'keep-main': ['from', 'to'],
  // The director's Send it back on a pull request left to them (delegated decisions design, section 8.1): its number and
  // its head in full, as the card's set line names them, which the runner holds to what it parked.
  'send-back': ['pr', 'sha'],
  // The director's Approve on the card for a Wheelhouse release that is not pins-only (update design, section 6.2): the
  // release's tag and its commit in full, as the card's set line names them. Only the release's reviewed change counts it.
  'approve-release': ['previous', 'release', 'commit'],
  // The director's answer to the card about an old helper that did not make way for an update: the card's id, which names the
  // process it asks about, so an answer to an earlier helper's card is no answer to a later one's.
  'update-helper-answer': ['card'],
  // The director's click on the Update card (update design, section 4), Update or Not now: the full hash of the plan the card
  // showed, the release the computer is on and the one it moves to, and whether the move is an update or a put-back.
  'update-click': ['hash', 'from', 'to', 'put'],
  // The director's Confirm on the card keeping a feature's files that steer agents as they are
  // (ruling P7-31): the work, and the full hash of the watcher's finding the card's line names.
  'keep-control-files': ['work', 'hash'],
  // The director's Confirm on the card for the computer's git settings after a push was refused because
  // they changed: the full hash of the settings' fingerprint the card named. The helper records them as they read at the click.
  'confirm-settings': ['hash'],
  // The director's Undo on a Lean project's card asking to undo a merge (ruling P5-50: undo
  // is a runbook step): the merge, in full.
  'undo-merge': ['merge'],
  // The director's Undo it on the card about a main version moved outside the helper: the
  // main version the record held and the one the store holds, each in full.
  'undo-main': ['from', 'to'],
  // A button on the Safekeeping row (spec 8.2): which one, by its word. The pane's press alone makes it.
  // The director's Yes on the card asking to keep or forget a phone-alert channel: the step and the full hash of the request the
  // card's line names. Only the helper's own request for that step and hash is carried out on it.
  'alerts-keep': ['step', 'hash'],
  safekeeping: ['press'],
};
// Every action may also name its `proof` (ruling P5-23): `hook-click` when the helper signed it from a click a hook that only
// reads saw in the chat. Claude Code's prompt record names none. An approval and a confirmation, which have no shape of their own
// here, may name one too; the gate and the audit report judge what it names.
const ACTION_KEYS = ['action', 'question', 'label', 'proof', ...new Set(Object.values(ACTION_OWN).flat())];
// Labels that ask for more, put the card off or hand the front desk the director's own words: a click on one is never an answer.
const NOT_AN_ANSWER = PUT_OFF;

const isSlug = (x) => typeof x === 'string' && SLUG.test(x);
const isText = (x) => typeof x === 'string' && x !== '';
const isPlain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

// What a click that sets something going must carry (design section 9).
function checkAction(data) {
  const bad = (why) => { throw new Error(`An action event ${why}`); };
  if (!data || typeof data !== 'object' || Array.isArray(data)) bad('needs data');
  if (Object.keys(data).some((k) => !ACTION_KEYS.includes(k))) bad('has a field it should not');
  if (!ACTIONS.includes(data.action)) bad('names an action Wheelhouse does not know');
  // A setup answer typed in has no label: its own check below asks for one of the two.
  const labelled = typeof data.label === 'string' || (data.action === 'setup-answer' && data.label === null);
  if (typeof data.question !== 'string' || !labelled) bad('needs the question and the label');
  if (data.proof !== undefined && !isText(data.proof)) bad('has a proof that is not text');
  // A field that belongs to another action is refused here, before the action's own checks.
  const own = ACTION_OWN[data.action];
  if (Object.keys(data).some((k) => !['action', 'question', 'label', 'proof'].includes(k) && !own.includes(k))) {
    // The runbook's older message about a branch stays what it was.
    if (!(data.action === 'runbook' && data.branch !== undefined)) bad('carries a field that belongs to another action');
  }
  if (data.action === 'runbook') {
    if (!Number.isInteger(data.step) || data.step < 1 || data.step > 5) bad('needs a runbook step from 1 to 5');
    if (data.branch !== undefined) bad('has a branch it should not');
    if (data.sha !== undefined && !/^[0-9a-f]{12}$/.test(data.sha)) bad('has a commit that is not twelve hex characters');
    if (data.step === 3 && data.sha === undefined) bad('needs the commit for step 3');
  } else if (data.action === 'ci-push') {
    if (typeof data.branch !== 'string' || data.branch === '') bad('needs a branch');
    if (typeof data.sha !== 'string' || !/^[0-9a-f]{40}$/.test(data.sha)) bad('needs the full commit');
    if (data.step !== undefined) bad('has a step it should not');
  } else if (data.action === 'approve-work') {
    if (!isSlug(data.work)) bad('needs the work, named by a short slug');
    if (!LANES.includes(data.lane)) bad('needs the work\'s lane');
    if (typeof data.hash !== 'string' || !HASH.test(data.hash)) bad('needs the hash of the document approved');
    if (typeof data.shownFirst !== 'boolean') bad('needs to say whether the director is to see it before it merges');
  } else if (data.action === 'answer') {
    if (typeof data.questionId !== 'string' || !questionIdOf(data.questionId)) bad('needs the question it answers');
    if (typeof data.questionHash !== 'string' || !HASH.test(data.questionHash)) bad('needs the hash of the question it answers');
    if (NOT_AN_ANSWER.includes(data.label)) bad('has a label that is not an answer');
  } else if (data.action === 'safekeeping') {
    if (!isSlug(data.press)) bad('needs the button pressed, named by a short slug');
  } else if (data.action === 'amend') {
    if (!isSlug(data.work)) bad('needs the work, named by a short slug');
    if (typeof data.hash !== 'string' || !HASH.test(data.hash)) bad('needs the hash of the change');
  } else if (data.action === 'lift-incident') {
    if (!isSlug(data.incident)) bad('needs the incident, named by a short slug');
  } else if (data.action === 'incident-fix') {
    if (!isSlug(data.incident)) bad('needs the incident, named by a short slug');
    if (!Number.isInteger(data.pr) || data.pr < 1) bad('needs the pull request number');
  } else if (data.action === 'setup') {
    if (typeof data.runId !== 'string' || !/^run-[0-9a-f]{10}$/.test(data.runId)) bad('needs the setup run its card was shown for');
    if (!Object.hasOwn(SETUP_TITLES, data.step) || !Number.isInteger(data.step)) bad(`needs a setup step from 1 to ${Object.keys(SETUP_TITLES).length}`);
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the list of changes its card showed');
    if (data.label !== SETUP_LABEL) bad(`needs the ${SETUP_LABEL} label`);
  } else if (data.action === 'setup-answer') {
    if (typeof data.runId !== 'string' || !/^run-[0-9a-f]{10}$/.test(data.runId)) bad('needs the setup run its card was asked for');
    // Step 0 is the one card's and the redo cards' (scripts/setup/choices.js, design section 15.1).
    if (!(data.step === 0 || Object.hasOwn(SETUP_TITLES, data.step)) || !Number.isInteger(data.step)) bad(`needs a setup step from 0 to ${Object.keys(SETUP_TITLES).length}`);
    if (typeof data.questionId !== 'string' || !SETUP_QUESTION_ID.test(data.questionId)) bad('needs the id of the question it answers');
    const given = (x) => typeof x === 'string' && x !== '';
    const one = (given(data.label) && data.text === null) || (data.label === null && given(data.text));
    if (!one) bad('needs a label or a typed text, one of them, with the other null');
    if (NOT_AN_ANSWER.includes(data.label)) bad('has a label that is not an answer');
  } else if (data.action === 'confirm-all') {
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the list of rules its card showed');
    if (!Array.isArray(data.ids) || data.ids.length === 0 || !data.ids.every(isText) || new Set(data.ids).size !== data.ids.length) {
      bad('needs the ids of the rulings it confirmed, each once');
    }
    if (data.label !== CONFIRM_ALL_LABEL) bad(`needs the ${CONFIRM_ALL_LABEL} label`);
  } else if (data.action === 'baseline') {
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the figures its card read back');
    if (data.label !== BASELINE_LABEL) bad(`needs the ${BASELINE_LABEL} label`);
    if (data.question !== baselineLine(data.hash)) bad('carries only the baseline card\'s set line as its question');
  } else if (data.action === 'trust') {
    if (typeof data.computer !== 'string' || !/^[0-9a-f]{8}$/.test(data.computer)) bad('needs the id of the computer it trusts');
    if (typeof data.at !== 'string' || Number.isNaN(Date.parse(data.at))) bad('needs when that computer\'s key was added');
    if (typeof data.fingerprint !== 'string' || !/^[0-9a-f]{12}$/.test(data.fingerprint)) bad('needs the fingerprint of the key it trusts');
    if (typeof data.keyHash !== 'string' || !/^[0-9a-f]{64}$/.test(data.keyHash) || !data.keyHash.startsWith(data.fingerprint)) {
      bad('needs the full hash of the key it trusts, which its fingerprint starts');
    }
    if (data.label !== TRUST_LABEL) bad(`needs the ${TRUST_LABEL} label`);
    if (data.question !== trustLine(data.computer, data.at, data.fingerprint)) bad('carries only the trust card\'s set line as its question');
  } else if (data.action === 'pair-client' || data.action === 'unpair-client') {
    if (typeof data.client !== 'string' || !APP_ID.test(data.client) || typeof data.fingerprint !== 'string' || !/^[0-9a-f]{12}$/.test(data.fingerprint)) bad('needs the app\'s id and its key\'s twelve-character fingerprint');
    const line = data.action === 'pair-client' ? pairLine(data.client, data.fingerprint) : unpairLine(data.client, data.fingerprint);
    if (data.question !== line) bad('carries only its card\'s set line as its question');
  } else if (data.action === 'take-over') {
    if (typeof data.holder !== 'string' || !/^[0-9a-f]{8}$/.test(data.holder)) bad('needs the id of the computer that holds the lock');
    if (!Number.isInteger(data.counter) || data.counter < 1) bad('needs the counter the lock was held at');
    if (data.label !== TAKEOVER_LABEL) bad(`needs the ${TAKEOVER_LABEL} label`);
    if (data.question !== takeOverLine(data.holder, data.counter)) bad('carries only the take-over card\'s set line as its question');
  } else if (data.action === 'seat-take-over') {
    if (typeof data.session !== 'string' || !SEAT_SESSION.test(data.session)) bad('needs the session that holds the First Mate\'s seat');
    if (!isSeatSince(data.since)) bad('needs the time the seat was taken, as the card showed it');
    if (data.label !== TAKEOVER_LABEL) bad(`needs the ${TAKEOVER_LABEL} label`);
    if (data.question !== seatTakeOverLine(data.session, data.since)) bad('carries only the seat take-over card\'s set line as its question');
  } else if (data.action === 'uninstall') {
    if (!isLineName(data.project)) bad('needs the project it removes Wheelhouse from');
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the list its card showed');
    if (data.label !== UNINSTALL_LABEL) bad(`needs the ${UNINSTALL_LABEL} label`);
    if (data.question !== uninstallLine(data.project, data.hash)) bad('carries only uninstall\'s card\'s set line as its question');
  } else if (data.action === 'send-back') {
    if (!Number.isInteger(data.pr) || data.pr < 1) bad('needs the pull request number');
    if (typeof data.sha !== 'string' || !/^[0-9a-f]{40}$/.test(data.sha)) bad('needs the commit in full');
    if (data.label !== SEND_BACK) bad(`needs the ${SEND_BACK} label`);
    if (setLineOf(data.question) !== approvalLine(data.pr, data.sha)) bad('carries the approval line for its pull request and commit as its question\'s one set line');
  } else if (data.action === 'approve-release') {
    if (typeof data.release !== 'string' || !RELEASE_TAG.test(data.release)) bad('needs the release, named by a plain tag');
    if (typeof data.previous !== 'string' || !RELEASE_TAG.test(data.previous)) bad('needs the release the project is on, named by a plain tag');
    if (typeof data.commit !== 'string' || !/^[0-9a-f]{40}$/.test(data.commit)) bad('needs the release\'s commit in full');
    if (data.label !== RELEASE_LABEL) bad(`needs the ${RELEASE_LABEL} label`);
    if (setLineOf(data.question) !== releaseLine(data.previous, data.release, data.commit)) bad('carries the release line for its tags and commit as its question\'s one set line');
  } else if (data.action === 'update-click') {
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the plan its card showed');
    if (![data.from, data.to].every((x) => typeof x === 'string' && RELEASE_TAG.test(x))) bad('needs the release the computer is on and the one it moves to, named by plain tags');
    if (data.put !== 'release' && data.put !== 'undo') bad('needs to say whether it is an update or a put-back');
    if (data.label !== UPDATE_LABEL && data.label !== 'Not now') bad(`needs the ${UPDATE_LABEL} or Not now label`);
    if (setLineOf(data.question) !== updateLine(data.from, data.to, data.put, data.hash)) bad('carries the Update line for its move and plan as its question\'s one set line');
  } else if (data.action === 'update-helper-answer') {
    if (typeof data.card !== 'string' || !/^update-helper-[A-Za-z0-9.-]{1,80}$/.test(data.card)) bad('needs the id of the helper card it answers');
    if (!['Stop it', 'Leave it', 'Wait longer'].includes(data.label)) bad('needs one of the helper card\'s labels');
  } else if (data.action === 'keep-main') {
    if (!['from', 'to'].every((k) => typeof data[k] === 'string' && /^[0-9a-f]{40}$/.test(data[k]))) bad('needs the main version\'s commits it keeps, from and to, in full');
    if (data.label !== 'Keep it') bad('needs the Keep it label');
  } else if (data.action === 'keep-control-files') {
    if (!isSlug(data.work)) bad('needs the work, named by a short slug');
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of what the watcher found');
    if (data.label !== 'Confirm') bad('needs the Confirm label');
    if (setLineOf(data.question) !== keepControlLine(data.work, data.hash)) bad('carries the Keep line for its work and hash as its question\'s one set line');
  } else if (data.action === 'confirm-settings') {
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the settings it confirms');
    if (data.label !== 'Confirm') bad('needs the Confirm label');
    if (!data.question.split('\n').includes(settingsLine(data.hash))) bad('carries the settings line for its hash in its question');
  } else if (data.action === 'undo-merge') {
    if (typeof data.merge !== 'string' || !/^[0-9a-f]{40}$/.test(data.merge)) bad('needs the merge it undoes, in full');
    if (data.label !== 'Undo') bad('needs the Undo label');
  } else if (data.action === 'alerts-keep') {
    if (!['keep-ntfy', 'keep-telegram', 'forget-ntfy', 'forget-telegram'].includes(data.step)) bad('needs the step it confirms');
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the request it confirms');
    if (data.label !== 'Yes') bad('needs the Yes label');
    if (!data.question.split('\n').includes(`Phone alerts: ${data.step} ${data.hash.slice(0, 12)}`)) bad('carries the alerts line for its step and hash in its question');
  } else if (data.action === 'undo-main') {
    if (!['from', 'to'].every((k) => typeof data[k] === 'string' && /^[0-9a-f]{40}$/.test(data[k]))) bad('needs the main version\'s commits it undoes, from and to, in full');
    if (data.label !== 'Undo it') bad('needs the Undo it label');
  } else if (data.step !== undefined || data.branch !== undefined || data.sha !== undefined) {
    bad('carries no step, branch or commit');
  }
}

// The work a question id names (`q-<work>-<n>`), or null when it is not one.
function questionIdOf(id) {
  const m = /^q-([a-z0-9-]+)-([0-9]+)$/.exec(id);
  return m && isSlug(m[1]) ? { work: m[1], n: Number(m[2]) } : null;
}

// What the build loop's plain records must carry. Each guards the shape; what the
// records mean is read from them by the views and by the foreman.
const PLAIN_SHAPES = {
  // The director's request to see more or less of one piece's crew (crew visibility design, section 6.2): `level` is one of
  // the watchCrew levels. A request, not a decision: it never reaches the decision log.
  watch: { must: ['work', 'level'], may: [] },
  // A worktree aside's branch overlaps live crew pieces (scripts/hooks/aside-overlap.js): its branch, the pieces and files it clashes
  // on, and when. The board shows it; no card, since the director was told in the window that made the overlap.
  'aside-overlap': { must: ['branch', 'pieces', 'files', 'at'], may: [] },
  // The director's helm of a feature piece (crew visibility design, 9.1, 9.2): taken, handed back, and a note left for the
  // piece's crew. Requests, not decisions: none reaches the decision log. `at` is when, as an ISO time.
  helm: { must: ['work', 'at'], may: ['fromStart'] },
  'helm-ended': { must: ['work', 'at'], may: ['why'] },
  'helm-note': { must: ['work', 'text'], may: [] },
  // Words typed into a front end without a First Mate (a later UI), queued for the First Mate's next
  // turn and shown as waiting (spec 5.2); `via` names the front end.
  request: { must: ['words', 'via'], may: [] },
  // A project's standing brief (scripts/state/brief.js): no brief until the director's signed click confirms it.
  brief: { must: ['for', 'now', 'noGos', 'examples', 'facts', 'words'], may: [] },
  // A pick in the chat of Suggest a change… on a build's question: the card's id, for its score, and never the words.
  'chat-steer': { must: ['card'], may: [] },
  // `from`: the ready-made change the work starts from (ruling P4): its commit, the ref that keeps
  // it (`refs/wheelhouse/from/<id>`) and, when it carries on a pull request, that request's number.
  work: { must: ['id', 'title', 'lane', 'visible', 'dependsOn'], may: ['doc', 'place', 'parent', 'from', 'level'] },
  feature: { must: ['work', 'step'], may: ['worktree', 'branch', 'session', 'plan', 'files', 'brief', 'slice', 'pausedFor'] },
  // `checks`: what answering it does to the checks, one line, for a level 4 question's card.
  // `joins`: the open question whose card answers this one too (scripts/state/joiners.js).
  question: { must: ['id', 'work', 'what', 'why', 'options', 'recommendation', 'level'], may: ['commands', 'checks', 'engine', 'joins', 'about', 'replaces', 'because', 'holds', 'meanwhile', 'stage'] },
  report: { must: ['work', 'outcome', 'summary', 'rulings'], may: ['pr', 'provenance'] },
  // A red-main incident (design on Archon, section 7.7) names its kind, the pull request the merge queue suspects
  // (or null) and the fix's work; the helper opens and closes it, and the director never needs to.
  incident: { must: ['id', 'what'], may: ['kind', 'suspect', 'work'] },
  amendment: { must: ['work', 'change', 'hash'], may: ['doc'] },
  // `event`: the id of the record a card without a set line was made from (a lineage hold), so it is made once.
  // `parts`: the card's parts as the composer gives them; `revises`: the id of the card a revised proposal replaces;
  // `joiners`: the questions its answer also answers, each piece named on the card; `saidBefore`: the answer it says was given before.
  card: { must: ['question', 'header', 'options', 'kind', 'level'], may: ['descriptions', 'line', 'code', 'recommend', 'importance', 'topic', 'concepts', 'event', 'parts', 'revises', 'joiners', 'saidBefore'] },
  // A click on a card's option: the card by its id or its question, and the label chosen. A click in an agent's
  // chat (ruling P5-17) also names the card's `hash`, the `commit` it approves when it approves one, and its
  // `proof`; a Lean record's line moved up (lean-record.js) names its tier, proof, who and whether it was a click.
  // `label` must be there but may be null: a Lean line with no choice has none. Every writer gives one.
  // Suggest a change… at Lean (ruling P5-27 k) carries the director's own words as `text`.
  // `where`: the place a plain answer was given: the panel, the chat or a reply code (scripts/cards/answered.js).
  'card-answer': { must: ['label'], may: ['question', 'card', 'hash', 'commit', 'proof', 'tier', 'by', 'clicked', 'source', 'text', 'where'] },
  // The director undid something decided at level 2.
  reversal: { must: ['topic', 'what'], may: ['of'] },
  // The cards a visit handed out, by their card events' ids, so a card shown and dismissed is not offered again.
  asked: { must: ['cards'], may: [] },
  // The click the merge gate waits for (ruling R117): the director's approval of a pull request's
  // head, or their CI push of the update merge `sha` to `branch`, made from the head `from` when the
  // host gave it (ruling F78), so a pushed update can be told from one not yet pushed. Recorded by
  // the foreman's merge.
  'gate-asks': { must: ['work', 'ask', 'sha'], may: ['pr', 'branch', 'from'] },
  // A session start held the project's edits and commands because the installed upstream skills
  // differ from Wheelhouse's manifest (ruling R146): when, and which upstreams and paths. An
  // upstream of null is the manifest itself, which could not be read. The front desk's card. An agent's starter
  // raises one too, for its own hold (rulings P8-13, P8-23), with `why` when the hold is not about kits (a new version
  // of the agent that hasn't passed the safety checks): one line, which the card says in place of the kits; and with
  // `lifts`, one line saying what lifts that hold (ruling P8-32), which the card says in place of the session start's.
  'lineage-hold': { must: ['at', 'mismatches'], may: ['why', 'lifts'] },
  // The hold file of the project is gone, so the cards of the holds it names (`holds`, their event
  // ids) are closed: recorded once for each standing hold, by a session start or the mod's tick.
  'lineage-lift': { must: ['at', 'holds'], may: [] },
  // What a background session did, summed from its whole output once the run ends (ruling P7-4): its session id
  // (null when the run gave none), the role it ran as, how many times it used each tool, the commands it ran (each
  // cut short, at most ACTIVITY_COMMANDS, a line the secret scan flags already replaced by a note naming the
  // pattern) and its refusals, each the tool and the kind (a guard's, a rule's, no rule's, or other) with the rule
  // when one was named. The whole output is kept in the project's activity folder on this computer, not in the state.
  activity: { must: ['session', 'role', 'tools', 'commands', 'refusals'], may: ['work', 'usage', 'at'] },
  // The watcher held a feature's wakes because of the files in its folder that steer agents (rulings P7-13, P7-31):
  // the work, why (`changed`: some are new or changed since the folder was made, named in `paths`, at most
  // CONTROL_PATHS; `no-record`: there is no record of them to compare with; `too-many`: the folder has too many files
  // to check), when, and the full hash of what was found, which the card's Keep line names. The front desk's card.
  'control-file': { must: ['work', 'why', 'paths', 'hash', 'at'], may: [] },
  // The feature's agent files match their record again, so its standing control-file records are closed, with their cards.
  'control-file-lift': { must: ['work', 'at'], may: [] },
  // What a project already held when setup finished (design section 15, ruling A1; plan ruling
  // P1), as scripts/survey/look.js's surveyOf gives it, with `again: true` when it was taken again
  // because the last one couldn't reach the host (ruling P3). Each part is checked as the survey
  // makes it, and at most as many as it looks at.
  survey: { must: ['v', 'hostReached', 'requests', 'pushed', 'local', 'more', 'instructions', 'scheduled', 'secrets', 'rules'], may: ['again'] },
  // A Thoroughness column passed its evaluation (design section 14.6, "Settled for the builder"): the column (Lean,
  // Lightest, or the premium model's own pass), the pins it ran on (`tiers.pins`, each a model name or null) and the
  // evaluation's records. It counts only while the configuration's pins are the ones it ran on (views.js, readyColumns).
  // `commit` is the plugin's commit the counted run was made on (one counted run is one commit), as the helper records it.
  'column-ready': { must: ['column', 'pins', 'records'], may: ['commit'] },
  // The front desk's session start offered a usage card (design section 14.6, "The usage nudge"): which (`nudge`,
  // `lightest`, `up` or `return`), when, the allowance week it belongs to (`reset`, the time the weekly allowance
  // resets), the Thoroughness level in force (`from`), the one the card offered (`to`), and the full hash of the card
  // as composed (`hash`: its text, header and options), so a click counts only on that very card. What a week has
  // offered is read from these, so no card is offered twice in a week and a return card knows the level before.
  'usage-card': { must: ['card', 'at', 'reset', 'from', 'to', 'hash'], may: [] },
  // The helper offered the premium model's card (design section 14.6): when (`at`, the time its line names), the premium
  // setting in force then (`from`: off, or within-plan when the card offers paid credits on top), and the full hash of
  // the card as composed, so a click counts only on that very card.
  'premium-card': { must: ['at', 'from', 'hash'], may: [] },
  // The helper asked Claude Code what its premium alias stands for, after the director's Yes (design section 14.6,
  // "Offered only where the account has it"): the premium setting the Yes made (`setting`, its event's id), the model
  // the alias named (`model`, or null when it named none), and whether that is a premium model the account has
  // (`found`: false when the alias named nothing, or named the most capable model, as it does on an account without one).
  'premium-check': { must: ['setting', 'model', 'found'], may: [] },
  // The premium model's evaluation failed for a Yes (design section 14.6, "What the Yes starts"), as the helper read
  // the evaluation's records itself: the premium setting the Yes made, the model it ran on, and the trials that failed
  // (at most FAILED_NAMED, each a scenario and trial in plain words). It brings the director one card.
  'premium-failed': { must: ['setting', 'model', 'failed'], may: [] },
  // A premium wake was refused for a usage limit or billing (design section 14.6, "When it can't be used"), as the
  // watcher read its output: why (`limit` or `billing`), when, until when the premium model rests, and the feature
  // whose wake it was. Its wake runs again on the most capable model, and the board says so in one line meanwhile.
  'premium-rest': { must: ['why', 'at', 'until'], may: ['work'] },
  // A piece whose session start failed three times in a row the same way (builders design, section 10.2): the piece, the kind
  // of failure (a sign-in kind or `other`) and how many starts failed. The watcher holds the piece's starts until it is told.
  'start-failing': { must: ['work', 'kind', 'starts'], may: [] },
  // The engine's records (design on Archon, sections 4.2 and 10). A run of a work on an engine: its state
  // (`started`, `paused` or `ended`), and when it ended, its branch, pull request and outcome.
  run: { must: ['work', 'lane', 'engine', 'runId', 'state'], may: ['branch', 'pr', 'outcome', 'resume', 'failure', 'step', 'level'] },
  // A span the computer slept, as the helper measured it: it doesn't count as running.
  slept: { must: ['from', 'to'], may: [] },
  // A change that merged by itself (design section 8 of the director's way of working), for the daily digest: the helper's own
  // record, written after the merge. `reason` is `internal` (nothing users see, nothing at the director's level) or
  // `decision-records` (the helper's own batch); `paths` is how many files it changed.
  'self-merged': { must: ['pr', 'commit', 'reason'], may: ['work', 'title', 'paths'] },
  // An ask a run raised: `id` is stable, so the same ask seen again is not written twice. `kind` says what sort of
  // ask it is, `level` which of the decision levels it comes at.
  ask: { must: ['id', 'runId', 'work', 'kind', 'level', 'options'], may: ['topic', 'recommend', 'preview', 'setLine', 'resetAt'] },
  // What a run cost. `dollars` and `premiumRequests` are null when not known; unknown is never written as 0.
  cost: { must: ['runId', 'work', 'tokens', 'dollars', 'premiumRequests', 'minutes', 'source', 'byRole'], may: ['floorDollars', 'kinds'] },
  // A preview of a work's head: the folder it was made in and its pages.
  preview: { must: ['work', 'head', 'folder', 'pages'], may: [] },
  // A lesson a work taught, for the next run to read.
  lesson: { must: ['work', 'text'], may: [] },
  // A call a session made on its own side of the decision line (design section 5 of the director's way of working), from its
  // decision log: when it was logged (`at`), what it decided, the options it saw, why, and its kind (one of the agents').
  // Unsigned: it informs the digest and the director's pull-back, and decides nothing.
  // `key`: the call's stable key (a hash of its line), so a call sent twice is read once.
  'agent-call': { must: ['work', 'at', 'decided', 'options', 'why', 'kind'], may: ['key', 'where'] },
  // A foreman's own question closed unanswered, because what it asked about has moved on (the work was restarted, say): the
  // question's id and why. Only an unanswered question of the foreman's own is closed by it (the views).
  'question-closed': { must: ['id', 'why'], may: [] },
  // The end of a red-main incident: the incident and why it ended.
  'incident-closed': { must: ['incident', 'why'], may: [] },
  // A bug's reproduction, kept once for its work: the commit that proved it red, its done check and its test files.
  reproduced: { must: ['work', 'runId', 'commit', 'check'], may: ['files'] },
};
// The lanes a run may be of: the First Mate's, a feature's slices and the helper's own fix for a red main line.
const RUN_LANES = Object.freeze([...LANES, 'slice', 'fix-main']);
export const INCIDENT_KINDS = Object.freeze(['red-main']);
export const RUN_STATES = Object.freeze(['started', 'paused', 'ended']);
export const ASK_KINDS = Object.freeze(['question', 'approval', 'blocked', 'usage-limit', 'trouble']);
export const COST_SOURCES = Object.freeze(['reported', 'estimated', 'unknown']);
// The most trials a premium-failed record names.
export const FAILED_NAMED = 10;
// The columns a column-ready record may name, the pins it may carry, and the most records it lists.
// The usage cards a usage-card record may name, and the Thoroughness levels it may carry.
export const USAGE_CARDS = Object.freeze(['nudge', 'lightest', 'up', 'return']);
const USAGE_LEVELS = Object.freeze(['lightest', 'lean', 'balanced', 'thorough']);
// The switch each usage card offers (scripts/routing/nudge.js): the nudge Lean from Balanced or Thorough, the second
// card Lightest from Lean, the upward card Thorough from below it, and a return card the level before, not the one in force.
const USAGE_FITS = Object.freeze({
  nudge: (from, to) => to === 'lean' && (from === 'balanced' || from === 'thorough'),
  lightest: (from, to) => to === 'lightest' && from === 'lean',
  up: (from, to) => to === 'thorough' && from !== 'thorough',
  return: (from, to) => from !== to,
});
// The premium settings a premium card may be offered from: off (its full card) or within the plan (paid credits on top).
export const PREMIUM_FROM = Object.freeze(['off', 'within-plan']);
export const READY_COLUMNS = Object.freeze(['lightest', 'lean', 'premium']);
export const PIN_NAMES = Object.freeze(['mostCapable', 'midSized', 'premium']);
export const READY_RECORDS = 50;
// The most paths a control-file record names.
export const CONTROL_PATHS = 50;
export const CONTROL_WHY = Object.freeze(['changed', 'no-record', 'too-many']);
// The most commands an activity record lists, and the kinds of refusal it names.
export const ACTIVITY_COMMANDS = 50;
export const REFUSAL_KINDS = Object.freeze(['guard', 'rule', 'no-rule', 'other']);
const UPSTREAM_NAME = /^[a-z0-9-]{1,64}$/;
// The most a lineage hold's `why` may be.
export const HOLD_WHY_CHARS = 300;
// The most its `lifts` may be.
export const HOLD_LIFTS_CHARS = 400;
const GATE_ASKS = ['approval', 'ci-push'];
// The most a survey holds of each part, as scripts/survey/look.js looks at them (the host lists at
// most 100 requests), and the longest text it keeps: of a title, subject, heading, name or time
// (SURVEY_TEXT), of a file's path (SURVEY_PATH) and of a rule's words (SURVEY_WORDS).
export const SURVEY_MOST = { requests: 100, lines: 200, files: 200, sections: 200, rules: 500 };
export const SURVEY_TEXT = 200;
export const SURVEY_PATH = 400;
export const SURVEY_WORDS = 1000;
const SURVEY_HEAD = /^[0-9a-f]{40,64}$/;
// Whether `x` is an object with exactly the keys named.
const keysAre = (x, keys) => isPlain(x) && Object.keys(x).length === keys.length && keys.every((k) => Object.hasOwn(x, k));
const count = (x) => Number.isInteger(x) && x >= 0;
const lineNumber = (x) => Number.isInteger(x) && x >= 1;
const shortText = (x) => typeof x === 'string' && x.length <= SURVEY_TEXT;
const surveyPath = (x) => isText(x) && x.length <= SURVEY_PATH;

// Names in a sentence: "a, b and c".
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''));

function checkPlain(kind, data) {
  const bad = (why) => { throw new Error(`A ${kind} event ${why}`); };
  if (!isPlain(data)) bad('needs data');
  const { must, may } = PLAIN_SHAPES[kind];
  const stray = Object.keys(data).filter((k) => !must.includes(k) && !may.includes(k));
  // Named, with the fields the kind takes, so a session can put the record right at once (scenario 36).
  const takes = `It takes ${listed(must)}${may.length ? `, and may take ${listed(may)}` : ''}`;
  if (stray.length) bad(`has a field it should not: ${stray.join(', ')}. ${takes}`);
  // Every field missing, named at once, with the fields the kind takes.
  const missing = must.filter((k) => data[k] === undefined);
  if (missing.length) bad(`needs its ${listed(missing)}. ${takes}`);
  const text = (k) => { if (!isText(data[k])) bad(`needs ${k} to be text`); };
  const optionalText = (k) => { if (data[k] !== undefined && !isText(data[k])) bad(`has a ${k} that is not text`); };
  const slug = (k) => { if (!isSlug(data[k])) bad(`needs ${k} to be a short slug (lower-case letters, digits and hyphens, at most 40)`); };
  const pr = () => { if (data.pr !== undefined && (!Number.isInteger(data.pr) || data.pr < 1)) bad('has a pull request number that is not one'); };
  // The levels a `watch` record may name are the `watchCrew` setting's own, from the leaf module.
  if (kind === 'watch') {
    slug('work');
    if (!LEVELS.includes(data.level)) bad(`needs its level to be ${LEVELS.slice(0, -1).join(', ')} or ${LEVELS.at(-1)}`);
    return;
  }
  if (kind === 'aside-overlap') {
    text('branch');
    for (const k of ['pieces', 'files']) if (!Array.isArray(data[k]) || !data[k].every(isText)) bad(`needs ${k} to be a list of text`);
    if (typeof data.at !== 'string' || Number.isNaN(Date.parse(data.at))) bad('needs at to be a time');
    return;
  }
  if (kind === 'helm' || kind === 'helm-ended') {
    slug('work');
    text('at');
    if (kind === 'helm' && data.fromStart !== undefined && typeof data.fromStart !== 'boolean') bad('has a fromStart that is not true or false');
    if (kind === 'helm-ended') optionalText('why');
    return;
  }
  if (kind === 'helm-note') {
    slug('work');
    text('text');
    if (data.text.split('\n').length > HELM_NOTE_LINES) bad(`needs its text to be at most ${HELM_NOTE_LINES} lines`);
    return;
  }
  if (kind === 'brief') {
    const problem = briefProblem(data);
    if (problem !== null) bad(problem);
    if (data.words !== briefWords(data)) bad('needs its words to be the version mark of its lines');
    return;
  }
  if (kind === 'work') {
    slug('id');
    if (UUID.test(data.id)) bad('needs its id to be the work\'s slug, not an event id');
    text('title');
    if (!LANES.includes(data.lane)) bad('needs its lane to be quick, small, feature or bug');
    if (typeof data.visible !== 'boolean') bad('needs visible to be true or false');
    if (!Array.isArray(data.dependsOn) || !data.dependsOn.every(isSlug)) bad('needs dependsOn to be a list of work ids');
    if (data.dependsOn.some((d) => UUID.test(d))) bad('needs dependsOn to name each work by the slug it was recorded under, not an event id');
    // The work's decision level, which the build engine's permit reads (level 4 waits for the director's approval).
    if (data.level !== undefined && ![1, 2, 3, 4].includes(data.level)) bad('has a level that is not 1, 2, 3 or 4');
    if (data.doc !== undefined && !(isPlain(data.doc) && Object.keys(data.doc).length === 2 && isText(data.doc.path) && typeof data.doc.hash === 'string' && HASH.test(data.doc.hash))) {
      bad('has a doc that is not a path and a hash');
    }
    if (data.place !== undefined && !Number.isFinite(data.place)) bad('has a place that is not a number');
    if (data.parent !== undefined) slug('parent');
    if (data.from !== undefined) {
      const f = data.from;
      if (!(isPlain(f) && Object.keys(f).every((k) => ['sha', 'ref', 'request'].includes(k))
        && typeof f.sha === 'string' && /^[0-9a-f]{40}$/.test(f.sha)
        && f.ref === `refs/wheelhouse/from/${data.id}`
        && (f.request === undefined || (Number.isInteger(f.request) && f.request >= 1)))) {
        bad('has a from that is not a full commit, its refs/wheelhouse/from/<id> ref and the request it carries on');
      }
      // Ready-made work is always shown to the director first, so it waits for their approval
      // whatever its lane (scripts/foreman/queue.js).
      if (data.visible !== true) bad('starts from a ready-made change, so it must be shown to the director first (visible true)');
    }
  } else if (kind === 'feature') {
    slug('work');
    if (!FEATURE_STEPS.includes(data.step)) bad('needs its step to be one the build loop knows');
    for (const k of ['worktree', 'branch', 'session', 'plan', 'brief']) optionalText(k);
    if (data.files !== undefined && !(Array.isArray(data.files) && data.files.every(isText))) bad('has files that are not a list of paths');
    if (data.pausedFor !== undefined && !(data.step === 'paused' && PAUSED_FOR.includes(data.pausedFor))) bad('has a pausedFor that is not why a paused feature waits');
    if (data.slice !== undefined) {
      const s = data.slice;
      if (!(isPlain(s) && Object.keys(s).length === 2 && Number.isInteger(s.n) && Number.isInteger(s.m) && s.n >= 1 && s.n <= s.m)) bad('has a slice that is not n of m');
    }
  } else if (kind === 'self-merged') {
    if (!Number.isInteger(data.pr) || data.pr < 1) bad('needs the pull request number');
    if (typeof data.commit !== 'string' || !FULL_COMMIT.test(data.commit)) bad('needs the full commit');
    if (!['internal', 'decision-records'].includes(data.reason)) bad('needs reason to be internal or decision-records');
    if (data.work !== undefined) slug('work');
    if (data.title !== undefined && !(isText(data.title) && data.title.length <= 200)) bad('needs title to be text of at most 200 characters');
    if (data.paths !== undefined && !(Number.isInteger(data.paths) && data.paths >= 0)) bad('needs paths to be a count');
  } else if (kind === 'slept') {
    for (const k of ['from', 'to']) if (typeof data[k] !== 'string' || Number.isNaN(Date.parse(data[k]))) bad(`needs ${k} to be a time`);
    if (Date.parse(data.from) >= Date.parse(data.to)) bad('needs to end after it starts');
  } else if (kind === 'run') {
    slug('work');
    if (!RUN_LANES.includes(data.lane)) bad('needs its lane to be quick, small, feature, bug, slice or fix-main');
    for (const k of ['engine', 'runId']) text(k);
    for (const k of ['branch', 'outcome', 'failure', 'step']) optionalText(k);
    if (!RUN_STATES.includes(data.state)) bad('needs its state to be started, paused or ended');
    if (data.resume !== undefined && !(Number.isInteger(data.resume) && data.resume >= 1)) bad('needs resume to be a whole number from 1');
    if (data.level !== undefined && data.level !== null && data.level !== 'sandbox') bad('needs level to be sandbox or null');
    pr();
  } else if (kind === 'ask') {
    slug('work');
    for (const k of ['id', 'runId']) text(k);
    if (!ASK_KINDS.includes(data.kind)) bad('needs its kind to be question, approval, blocked, usage-limit or trouble');
    if (![1, 2, 3, 4].includes(data.level)) bad('needs its level to be 1, 2, 3 or 4');
    for (const k of ['topic', 'recommend', 'setLine', 'resetAt']) optionalText(k);
    if (!Array.isArray(data.options) || !data.options.every((o) => isPlain(o) && isText(o.label) && (o.says === undefined || typeof o.says === 'string'))) bad('needs options, each with a label');
    if (data.preview !== undefined && !(isPlain(data.preview) || isText(data.preview))) bad('has a preview that is not text or a record');
  } else if (kind === 'cost') {
    slug('work');
    text('runId');
    if (!COST_SOURCES.includes(data.source)) bad('needs its source to be reported, estimated or unknown');
    const figure = (k, whole) => data[k] === null || (typeof data[k] === 'number' && Number.isFinite(data[k]) && data[k] >= 0 && (!whole || Number.isInteger(data[k])));
    if (!figure('tokens', true) || !figure('dollars') || !figure('premiumRequests') || !figure('minutes')) bad('needs tokens, dollars, premiumRequests and minutes to be a number or null');
    // A figure that is not known stays null; it is never written as 0.
    if (data.source === 'unknown' && (data.dollars !== null || data.premiumRequests !== null || data.tokens === 0)) bad('has a source that is unknown, so its dollars and premiumRequests must be null and its tokens not 0');
    if (!isPlain(data.byRole)) bad('needs byRole to be a record');
    if (data.floorDollars !== undefined && !(typeof data.floorDollars === 'number' && Number.isFinite(data.floorDollars) && data.floorDollars >= 0)) bad('has floorDollars that is not a number');
    if (data.kinds !== undefined && !(isPlain(data.kinds) && ['input', 'output', 'cacheRead', 'cacheWrite'].every((k) => data.kinds[k] === null || (Number.isInteger(data.kinds[k]) && data.kinds[k] >= 0)))) bad('has kinds that are not its input, output, cacheRead and cacheWrite tokens');
  } else if (kind === 'preview') {
    slug('work');
    for (const k of ['head', 'folder']) text(k);
    if (!Array.isArray(data.pages) || !data.pages.every(isText)) bad('needs pages to be a list of paths');
  } else if (kind === 'lesson') {
    slug('work');
    text('text');
  } else if (kind === 'agent-call') {
    slug('work');
    for (const k of ['decided', 'why']) text(k);
    if (!ISO_TIME.test(data.at)) bad('needs at to be a time such as 2026-11-08T01:00:00.000Z');
    if (!Array.isArray(data.options) || data.options.length < 2 || !data.options.every(isText)) bad('needs options to be a list of two or more');
    if (data.key !== undefined && !(typeof data.key === 'string' && /^[0-9a-f]{24}$/.test(data.key))) bad('needs key to be 24 hex characters');
    if (data.where !== undefined && data.where !== 'helm') bad('needs where to be helm or left out');
    // A call the director made at the helm may be of a director's kind: it was theirs, asked and answered at once.
    if (data.where === 'helm') text('kind');
    else if (!AGENT_KINDS.includes(data.kind)) bad(`needs kind to be one of ${AGENT_KINDS.join(', ')}: any other kind is the director's to decide`);
  } else if (kind === 'question') {
    slug('work');
    const named = typeof data.id === 'string' ? questionIdOf(data.id) : null;
    if (!named || named.work !== data.work) bad('needs its id to be q-<work>-<n>');
    for (const k of ['what', 'why', 'recommendation']) text(k);
    const options = data.options;
    // A decision's option may also say what it costs and whether it can be undone (design section 6.2).
    if (!Array.isArray(options) || options.length === 0 || !options.every((o) => isPlain(o) && Object.keys(o).every((k) => ['label', 'says', 'cost', 'undo'].includes(k))
      && isText(o.label) && typeof o.says === 'string' && ['cost', 'undo'].every((k) => o[k] === undefined || isText(o[k])))) {
      bad('needs options, each with a label and what it says');
    }
    for (const k of ['because', 'holds', 'meanwhile', 'stage']) if (data[k] !== undefined && !isText(data[k])) bad(`has a ${k} that is not text`);
    if (![1, 2, 3, 4].includes(data.level)) bad('needs its level to be 1, 2, 3 or 4');
    // A build-command question names the commands it asks for.
    if (data.commands !== undefined && !(Array.isArray(data.commands) && data.commands.length > 0 && data.commands.every(isText))) {
      bad('has commands that are not a list of commands');
    }
    if (data.checks !== undefined && (!isText(data.checks) || /[\r\n\v\f\u0085\u2028\u2029]/.test(data.checks))) bad('has checks that are not one line of text');
    if (data.joins !== undefined && (typeof data.joins !== 'string' || !questionIdOf(data.joins) || data.joins === data.id || data.level !== 3 || data.commands !== undefined)) {
      bad('joins a card only at level 3, by another question\'s id');
    }
    // The foreman marks a question about work that could not start, or a pull request that was not merged, so a wake that finds
    // the same refusal again raises no second one.
    if (data.about !== undefined && data.about !== 'start' && data.about !== 'merge') bad('is about something other than a start or a merge');
    // A question the foreman records again, changed, takes the place of the earlier one: it names the first id it was recorded under.
    if (data.replaces !== undefined) {
      if (typeof data.replaces !== 'string' || !mayReplace(data.id, data.replaces) || data.replaces === data.id) bad('replaces only a feature\'s own question of its own work, with one of the foreman\'s ids');
    }
    // A question from the build engine names the run and the ask its answer goes back to, and each option's id there.
    if (data.engine !== undefined) {
      const e = data.engine;
      if (!(isPlain(e) && isText(e.runId) && isText(e.ask) && isPlain(e.options) && Object.values(e.options).every(isText))) bad('has an engine part that is not its run, its ask and its options');
    }
  } else if (kind === 'report') {
    slug('work');
    if (!REPORT_OUTCOMES.includes(data.outcome)) bad('needs its outcome to be merged, closed or blocked');
    pr();
    text('summary');
    if (!Array.isArray(data.rulings) || !data.rulings.every((x) => typeof x === 'string')) bad('needs its rulings to be a list of text');
    if (data.provenance !== undefined && !isPlain(data.provenance)) bad('has a provenance that is not an object');
  } else if (kind === 'incident') {
    slug('id');
    text('what');
    if (data.kind !== undefined && !INCIDENT_KINDS.includes(data.kind)) bad('has a kind that is not red-main');
    if (data.suspect !== undefined && data.suspect !== null && !(Number.isInteger(data.suspect) && data.suspect >= 1)) bad('has a suspect that is not a pull request\'s number');
    if (data.work !== undefined) slug('work');
  } else if (kind === 'question-closed') {
    slug('id');
    text('why');
  } else if (kind === 'incident-closed') {
    slug('incident');
    text('why');
  } else if (kind === 'reproduced') {
    slug('work');
    text('runId');
    if (typeof data.commit !== 'string' || !/^[0-9a-f]{40}$/.test(data.commit)) bad('needs the commit that proved it red');
    const { check } = data;
    const keys = isPlain(check) ? Object.keys(check).sort().join(',') : '';
    if (!((keys === 'test' && isText(check.test)) || (keys === 'command,expect' && isText(check.command) && check.expect === 0))) bad('needs its check to be a test, or a command that ends 0');
    if (data.files !== undefined && !(Array.isArray(data.files) && data.files.every(isText))) bad('has files that are not a list of paths');
  } else if (kind === 'amendment') {
    slug('work');
    text('change');
    if (typeof data.hash !== 'string' || !HASH.test(data.hash)) bad('needs the hash of the changed document');
    if (data.doc !== undefined) text('doc');
  } else if (kind === 'card') {
    // The question and its header as AskUserQuestion takes them; composing keeps them within CARD's limits.
    text('question');
    text('header');
    if (!CARD_KINDS.includes(data.kind)) bad('needs its kind to be one the First Mate knows');
    if (!Array.isArray(data.options) || data.options.length < 2 || data.options.length > CARD.options || !data.options.every(isText)) {
      bad(`needs two to ${CARD.options} options, each text`);
    }
    if (![1, 2, 3, 4].includes(data.level)) bad('needs its level to be 1, 2, 3 or 4');
    if (data.descriptions !== undefined && !(Array.isArray(data.descriptions) && data.descriptions.length === data.options.length && data.descriptions.every(isText))) {
      bad('has descriptions that are not one text for each option');
    }
    for (const k of ['line', 'code']) if (data[k] !== undefined && data[k] !== null && !isText(data[k])) bad(`has a ${k} that is neither text nor null`);
    if (data.importance !== undefined && !Number.isFinite(data.importance)) bad('has an importance that is not a number');
    optionalText('topic');
    optionalText('recommend');
    optionalText('event');
    optionalText('revises');
    if (data.joiners !== undefined && !(Array.isArray(data.joiners) && data.joiners.every(isText))) bad('has joiners that are not a list of question ids');
    optionalText('saidBefore');
    // The card's parts, as the composer gives them (scripts/cards/compose.js): the pane draws them and the chat's text is built from them.
    if (data.parts !== undefined && !(isPlain(data.parts) && ['ask', 'what', 'why', 'meanwhile'].every((k) => isText(data.parts[k])) && Array.isArray(data.parts.options))) {
      bad('has parts that are not a question, what, why, meanwhile and options');
    }
    if (data.concepts !== undefined && !(Array.isArray(data.concepts) && data.concepts.every(isText))) bad('has concepts that are not a list of text');
  } else if (kind === 'card-answer') {
    if (data.where !== undefined && !WHERE.includes(data.where)) bad(`needs where to be one of ${WHERE.join(', ')}`);
  } else if (kind === 'reversal') {
    text('topic');
    text('what');
    optionalText('of');
  } else if (kind === 'asked') {
    if (!Array.isArray(data.cards) || data.cards.length === 0 || data.cards.length > CARD.questions || !data.cards.every(isText)) {
      bad(`needs cards to be a list of one to ${CARD.questions} card ids`);
    }
  } else if (kind === 'gate-asks') {
    slug('work');
    // A CI push may be asked of a branch before its pull request exists (the feature's first push), so it may name no pull request; an approval always names one.
    if (!(data.ask === 'ci-push' && data.pr === undefined) && (!Number.isInteger(data.pr) || data.pr < 1)) bad('needs the pull request number');
    if (!GATE_ASKS.includes(data.ask)) bad('needs ask to be approval or ci-push');
    if (typeof data.sha !== 'string' || !/^[0-9a-f]{40}$/.test(data.sha)) bad('needs the full commit');
    if (data.ask === 'ci-push' && !isText(data.branch)) bad('needs the branch the CI push is for');
    if (data.ask !== 'ci-push' && data.branch !== undefined) bad('has a branch it should not');
    if (data.from !== undefined && (data.ask !== 'ci-push' || typeof data.from !== 'string' || !/^[0-9a-f]{40}$/.test(data.from))) {
      bad('has a from that is not the full head a CI push\'s update was made from');
    }
  } else if (kind === 'lineage-hold') {
    if (typeof data.at !== 'string' || Number.isNaN(Date.parse(data.at))) bad('needs at to be a time');
    const one = (m) => isPlain(m) && Object.keys(m).length === 2 && isText(m.path)
      && (m.upstream === null || (typeof m.upstream === 'string' && UPSTREAM_NAME.test(m.upstream)));
    if (!Array.isArray(data.mismatches) || data.mismatches.length === 0 || !data.mismatches.every(one)) {
      bad('needs mismatches, each an upstream (or null) and a path');
    }
    if (data.why !== undefined && !(isText(data.why) && data.why.length <= HOLD_WHY_CHARS && !/[\r\n]/.test(data.why))) {
      bad(`has a why that is not one line of at most ${HOLD_WHY_CHARS} characters`);
    }
    if (data.lifts !== undefined && !(isText(data.lifts) && data.lifts.length <= HOLD_LIFTS_CHARS && !/[\r\n]/.test(data.lifts))) {
      bad(`has a lifts that is not one line of at most ${HOLD_LIFTS_CHARS} characters`);
    }
  } else if (kind === 'lineage-lift') {
    if (typeof data.at !== 'string' || Number.isNaN(Date.parse(data.at))) bad('needs at to be a time');
    if (!Array.isArray(data.holds) || data.holds.length === 0 || !data.holds.every(isText)) bad('needs holds, the ids of the holds it lifts');
  } else if (kind === 'control-file' || kind === 'control-file-lift') {
    slug('work');
    if (typeof data.at !== 'string' || Number.isNaN(Date.parse(data.at))) bad('needs at to be a time');
    if (kind === 'control-file') {
      if (!CONTROL_WHY.includes(data.why)) bad(`needs why to be ${CONTROL_WHY.join(', ')}`);
      if (!(Array.isArray(data.paths) && data.paths.length <= CONTROL_PATHS && data.paths.every(isText))) bad(`needs paths to be a list of at most ${CONTROL_PATHS} paths`);
      if ((data.why === 'changed') !== (data.paths.length > 0)) bad('names paths when, and only when, some are new or changed');
      if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of what was found');
    }
  } else if (kind === 'activity') {
    if (data.session !== null && !isText(data.session)) bad('needs session to be the session\'s id or null');
    text('role');
    if (!isPlain(data.tools) || !Object.values(data.tools).every((n) => Number.isInteger(n) && n >= 0)) bad('needs tools to be a count for each tool');
    if (!Array.isArray(data.commands) || data.commands.length > ACTIVITY_COMMANDS || !data.commands.every(isText)) {
      bad(`needs commands to be a list of at most ${ACTIVITY_COMMANDS} commands`);
    }
    const refusal = (r) => isPlain(r) && isText(r.tool) && REFUSAL_KINDS.includes(r.kind)
      && Object.keys(r).every((k) => ['tool', 'kind', 'rule'].includes(k)) && (r.rule === undefined || isText(r.rule));
    if (!Array.isArray(data.refusals) || !data.refusals.every(refusal)) bad('needs refusals, each a tool and the kind of refusal');
    if (data.work !== undefined) slug('work');
    if (data.usage !== undefined && !isPlain(data.usage)) bad('has a usage that is not an object');
    if (data.at !== undefined && (typeof data.at !== 'string' || Number.isNaN(Date.parse(data.at)))) bad('has an at that is not a time');
  } else if (kind === 'usage-card') {
    if (!USAGE_CARDS.includes(data.card)) bad(`needs card to be ${listed([...USAGE_CARDS])}`);
    for (const k of ['at', 'reset']) if (typeof data[k] !== 'string' || Number.isNaN(Date.parse(data[k]))) bad(`needs ${k} to be a time`);
    for (const k of ['from', 'to']) if (!USAGE_LEVELS.includes(data[k])) bad(`needs ${k} to be a Thoroughness level`);
    if (!USAGE_FITS[data.card]?.(data.from, data.to)) bad(`offers a switch from ${data.from} to ${data.to}, which a ${data.card} card never offers`);
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the card as composed');
  } else if (kind === 'premium-card') {
    if (typeof data.at !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/.test(data.at)) bad('needs at to be the time its line names');
    if (!PREMIUM_FROM.includes(data.from)) bad(`needs from to be ${listed([...PREMIUM_FROM])}`);
    if (typeof data.hash !== 'string' || !/^[0-9a-f]{64}$/.test(data.hash)) bad('needs the full hash of the card as composed');
  } else if (kind === 'premium-check') {
    if (typeof data.setting !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(data.setting)) bad('needs setting to be the id of the premium setting it checks for');
    if (data.model !== null && !isModelName(data.model)) bad('needs model to be a model name or null');
    if (typeof data.found !== 'boolean') bad('needs found to be true or false');
    if (data.found === true && data.model === null) bad('can\'t have found a model it doesn\'t name');
  } else if (kind === 'premium-failed') {
    if (typeof data.setting !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(data.setting)) bad('needs setting to be the id of the premium setting its Yes made');
    if (!isModelName(data.model)) bad('needs model to be a model name');
    if (!Array.isArray(data.failed) || data.failed.length === 0 || data.failed.length > FAILED_NAMED || !data.failed.every((f) => typeof f === 'string' && f !== '' && f.length <= 200)) {
      bad(`needs failed to be a list of 1 to ${FAILED_NAMED} trials`);
    }
  } else if (kind === 'premium-rest') {
    if (data.why !== 'limit' && data.why !== 'billing') bad('needs why to be limit or billing');
    for (const k of ['at', 'until']) if (typeof data[k] !== 'string' || Number.isNaN(Date.parse(data[k]))) bad(`needs ${k} to be a time`);
    if (data.work !== undefined && (typeof data.work !== 'string' || !/^[a-z0-9-]{1,40}$/.test(data.work))) bad('has a work that is not a work id');
  } else if (kind === 'start-failing') {
    if (typeof data.work !== 'string' || !/^[a-z0-9-]{1,40}$/.test(data.work)) bad('needs work to be a work id');
    if (!['not-signed-in', 'blocked', 'no-program', 'other'].includes(data.kind)) bad('needs kind to be not-signed-in, blocked, no-program or other');
    if (!Number.isInteger(data.starts) || data.starts < 1) bad('needs starts to be a whole number of 1 or more');
  } else if (kind === 'column-ready') {
    if (!READY_COLUMNS.includes(data.column)) bad(`needs column to be ${listed(READY_COLUMNS.map(String))}`);
    const pins = data.pins;
    if (!isPlain(pins) || !Object.keys(pins).every((k) => PIN_NAMES.includes(k)) || !Object.values(pins).every((m) => m === null || isModelName(m))) {
      bad(`needs pins, each of ${listed([...PIN_NAMES])} a model name or null`);
    }
    if (!Array.isArray(data.records) || data.records.length > READY_RECORDS || !data.records.every(isText)) bad(`needs records to be a list of at most ${READY_RECORDS} names`);
    if (data.commit !== undefined && (typeof data.commit !== 'string' || !/^[0-9a-f]{7,40}$/.test(data.commit))) bad('has a commit that is not a commit\'s hash');
  } else if (kind === 'survey') {
    const list = (x, most, one) => Array.isArray(x) && x.length <= most && x.every(one);
    if (data.v !== 1) bad('needs v to be 1');
    if (typeof data.hostReached !== 'boolean') bad('needs hostReached to be true or false');
    if (data.again !== undefined && data.again !== true) bad('has an again that is not true');
    const request = (r) => keysAre(r, ['number', 'title', 'draft']) && lineNumber(r.number) && shortText(r.title) && typeof r.draft === 'boolean';
    if (!list(data.requests, SURVEY_MOST.requests, request)) bad(`needs requests, at most ${SURVEY_MOST.requests}, each a number, a title and whether it is a draft`);
    const item = (i) => keysAre(i, ['name', 'head', 'commits', 'subject', 'at']) && isText(i.name) && shortText(i.name)
      && typeof i.head === 'string' && SURVEY_HEAD.test(i.head) && lineNumber(i.commits) && shortText(i.subject)
      && shortText(i.at) && (i.at === '' || !Number.isNaN(Date.parse(i.at)));
    for (const k of ['pushed', 'local']) {
      if (!list(data[k], SURVEY_MOST.lines, item)) bad(`needs ${k}, at most ${SURVEY_MOST.lines}, each a name, its head, its commits, a subject and when`);
    }
    if (!(keysAre(data.more, ['pushed', 'local']) && typeof data.more.pushed === 'boolean' && typeof data.more.local === 'boolean')) {
      bad('needs more to say, for pushed and local, whether there were more than were looked at');
    }
    const ins = data.instructions;
    const section = (x) => keysAre(x, ['heading', 'line']) && shortText(x.heading) && lineNumber(x.line);
    if (!(keysAre(ins, ['files', 'sections']) && list(ins.files, SURVEY_MOST.files, surveyPath) && list(ins.sections, SURVEY_MOST.sections, section))) {
      bad('needs instructions to be the files found and the sections of CLAUDE.md, each a heading and its line');
    }
    if (!count(data.scheduled)) bad('needs scheduled to be a count');
    if (!count(data.secrets)) bad('needs secrets to be a count');
    const rule = (r) => keysAre(r, ['words', 'source']) && isText(r.words) && r.words.length <= SURVEY_WORDS && keysAre(r.source, ['file', 'line']) && surveyPath(r.source.file) && lineNumber(r.source.line);
    if (!list(data.rules, SURVEY_MOST.rules, rule)) bad('needs rules, each its words and where it was found');
  }
}

// What a review must carry: the pull request and the commit. The gate reads the
// verdict and the commit strictly; this guards the shape only. The strict shape
// (a full 40-hex commit, CLEAN or FINDINGS, a count) is built in
// scripts/hooks/report-check.js, and the gate's readers check the commit and
// verdict themselves.
function checkReview(data) {
  const bad = (why) => { throw new Error(`A review event ${why}`); };
  if (!data || typeof data !== 'object' || Array.isArray(data)) bad('needs data');
  if (!Number.isInteger(data.pr) || data.pr < 1) bad('needs a pull request number');
  if (typeof data.commit !== 'string' || data.commit === '') bad('needs the commit');
  if (data.verdict !== undefined && typeof data.verdict !== 'string') bad('has a verdict that is not text');
  if (data.findings !== undefined && (!Number.isInteger(data.findings) || data.findings < 0)) bad('has a count of findings that is not a count');
  if (data.blocking !== undefined && (data.verdict !== 'FINDINGS' || !Number.isInteger(data.findings) || !Number.isInteger(data.blocking) || data.blocking < 0 || data.blocking > data.findings)) bad('has a count of blocking findings that is not a count within the findings');
  for (const k of ['check', 'claudeCode', 'model']) if (data[k] !== undefined && typeof data[k] !== 'string') bad(`has a ${k} that is not text`);
  // A review the helper signs from the engine's record names where it read it (Archon design, section 7.5).
  const fromEngine = ['engine', 'runId', 'step', 'digest'].filter((k) => data[k] !== undefined);
  if (fromEngine.length > 0) {
    if (data.engine !== 'archon') bad('names an engine that is not Archon');
    if (typeof data.runId !== 'string' || data.runId === '') bad('from the engine needs its run');
    if (typeof data.step !== 'string' || data.step === '') bad('from the engine needs its step');
    if (typeof data.digest !== 'string' || !/^[0-9a-f]{64}$/.test(data.digest)) bad('from the engine needs the pack\'s digest');
  }
}

// What a provenance record must carry: the branch its pull requests come from and what built them.
function checkProvenance(data) {
  const bad = (why) => { throw new Error(`A provenance event ${why}`); };
  if (!data || typeof data !== 'object' || Array.isArray(data)) bad('needs data');
  if (typeof data.branch !== 'string' || !/^[A-Za-z0-9._/-]{1,200}$/.test(data.branch)) bad('needs the branch');
  if (!data.provenance || typeof data.provenance !== 'object' || Array.isArray(data.provenance)) bad('needs what built it');
  // Wheelhouse's own update (update design, section 6.2): the release and its commit, no session and no model, and only on
  // the release's or the undo's branch, which names that same commit.
  if (Object.hasOwn(data.provenance, 'update')) {
    const u = data.provenance.update;
    if (Object.keys(data.provenance).length !== 1) bad('from an update carries nothing else');
    if (!isPlain(u) || Object.keys(u).sort().join() !== 'commit,release') bad('from an update needs its release and its commit');
    if (typeof u.commit !== 'string' || !/^[0-9a-f]{40}$/.test(u.commit)) bad('from an update needs the commit in full');
    if (typeof u.release !== 'string' || !RELEASE_TAG.test(u.release)) bad('from an update needs the release, named by a plain tag');
    if (data.branch !== `wheelhouse-release-${u.commit}` && data.branch !== `wheelhouse-undo-${u.commit}`) bad('from an update belongs to the release\'s or the undo\'s branch');
  }
}

// The words a check ends in, and what it must carry: the whole commit, its command's digest (none where the project has
// no command), the minutes it took, and the end of its output.
export const CHECK_RESULTS = ['passed', 'failed', 'timed-out', 'could-not-run', 'not-counted'];
const CHECK_KEYS = ['commit', 'command', 'result', 'minutes', 'tail', 'clean'];
function checkCheck(data) {
  const bad = (why) => { throw new Error(`A check event ${why}`); };
  if (!isPlain(data)) bad('needs data');
  if (Object.keys(data).some((k) => !CHECK_KEYS.includes(k))) bad('has a field it should not');
  if (typeof data.commit !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(data.commit)) bad('needs the whole commit');
  if (data.command !== null && !(typeof data.command === 'string' && /^[0-9a-f]{64}$/.test(data.command))) bad('needs its command\'s digest');
  if (!CHECK_RESULTS.includes(data.result)) bad('needs a result Wheelhouse knows');
  if (typeof data.minutes !== 'number' || !Number.isFinite(data.minutes) || data.minutes < 0) bad('needs its minutes');
  if (typeof data.tail !== 'string' || data.tail.length > 4096) bad('needs the end of its output, 4 KB at most');
  if (data.clean !== undefined && data.clean !== true) bad('says it ran clean or says nothing');
}

// A local change as it stands (spec 7.1). `rev` counts its records, so the newest is known whatever the clock did.
export const CHANGE_STATES = ['open', 'merged', 'closed'];
const CHANGE_KEYS = ['n', 'rev', 'branch', 'base', 'title', 'body', 'state', 'head', 'mergeCommit'];
const FULL_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
function checkChange(data) {
  const bad = (why) => { throw new Error(`A change event ${why}`); };
  if (!isPlain(data) || Object.keys(data).length !== CHANGE_KEYS.length || CHANGE_KEYS.some((k) => !Object.hasOwn(data, k))) bad('needs its fields and no others');
  if (!Number.isInteger(data.n) || data.n < 1 || !Number.isInteger(data.rev) || data.rev < 1) bad('needs its number and its count');
  if (['branch', 'base', 'title'].some((k) => typeof data[k] !== 'string' || data[k] === '') || typeof data.body !== 'string') bad('needs its branches and its words');
  if (!CHANGE_STATES.includes(data.state)) bad('needs a state Wheelhouse knows');
  if (typeof data.head !== 'string' || !FULL_COMMIT.test(data.head)) bad('needs the whole commit');
  if (data.state === 'merged' ? !(typeof data.mergeCommit === 'string' && FULL_COMMIT.test(data.mergeCommit)) : data.mergeCommit !== null) bad('names a merge only once merged');
}

// The change the helper opened for the card on changes made by hand: the card's question, the change's number and the commit
// pressed on.
function checkByHand(data) {
  const bad = (why) => { throw new Error(`A by-hand event ${why}`); };
  // The helper's own carry-on names the work it records and its brief's hash, so only that work is approved by the press.
  const keys = isPlain(data) ? Object.keys(data).sort().join() : '';
  if (keys !== 'head,n,question' && keys !== 'doc,head,n,question,work') bad('needs its question, its change and its commit, and at most the work and brief the helper made for it');
  if (keys !== 'head,n,question' && !(typeof data.work === 'string' && /^[a-z0-9][a-z0-9-]{0,62}$/.test(data.work) && typeof data.doc === 'string' && /^[0-9a-f]{64}$/.test(data.doc))) bad('needs a work id and the hash of its brief');
  if (typeof data.question !== 'string' || !/^q-by-hand-[1-9][0-9]*$/.test(data.question)) bad('needs the by-hand card\'s question');
  if (!Number.isInteger(data.n) || data.n < 1) bad('needs the change\'s number');
  if (typeof data.head !== 'string' || !FULL_COMMIT.test(data.head)) bad('needs the whole commit');
}

// Whether a project's tests count, and why (spec 4.5).
function checkChecksState(data) {
  const fits = data?.state === 'counting' ? data.why === 'passed' : data?.state === 'not-counting' && ['nothing-found', 'director'].includes(data.why);
  if (!isPlain(data) || !fits || Object.keys(data).length !== 2) throw new Error('A checks-state event needs a state and why it holds');
}

// The command the finder found, as the guardrail file would hold it.
function checkChecksFound(data) {
  const command = (c) => typeof c === 'string' && c.trim() !== '' && c.length <= 500 && !/[\r\n]/.test(c);
  if (!isPlain(data) || !command(data.testCommand) || !(data.prepare === null || command(data.prepare)) || typeof data.why !== 'string') throw new Error('A checks-found event needs its command, its prepare or null, and why');
}

// The director's typed reply to a decision: the decision's question as the state holds it, its number, the letter they
// chose (A to D) or `own` when they answered in their own words, the label of the option that letter stands for (empty for
// their own words), those words (empty when the letter stood alone) and
// the place, the chat or a piece's helm. `private: true` follows a letter the director marked "private".
function checkDecisionAnswer(data) {
  const bad = (why) => { throw new Error(`A decision-answer event ${why}`); };
  const keys = isPlain(data) ? Object.keys(data).sort().join() : '';
  // A letter may be followed by "private" (design section 6.6): the answer is then kept in the private record alone.
  const marked = keys === 'label,n,option,private,question,where,words';
  if (keys !== 'label,n,option,question,where,words' && !marked) bad('needs its question, number, label, option, words and where');
  if (marked && (data.private !== true || data.label === 'own')) bad('may be marked private only with a letter, and only as true');
  if (typeof data.question !== 'string' || data.question === '') bad('needs the decision\'s question');
  if (!Number.isInteger(data.n) || data.n < 1) bad('needs the decision\'s number');
  if (typeof data.label !== 'string' || !/^(?:[A-D]|own)$/.test(data.label)) bad('needs its label to be A to D, or own');
  if (typeof data.option !== 'string' || data.option.length > 200) bad('needs the label of the option chosen, of at most 200 characters');
  if ((data.label === 'own') !== (data.option === '')) bad('needs an option for a letter and none for the director\'s own words');
  if (typeof data.words !== 'string' || data.words.length > 2000) bad('needs words, empty when there are none, of at most 2000 characters');
  if (data.label === 'own' && data.words.trim() === '') bad('needs the director\'s words when it is their own');
  if (data.where !== 'chat' && data.where !== 'helm') bad('needs where to be chat or helm');
}

// The director's approval of a read-only route to the project's real data: the one command that may run on it.
function checkDataRouteApproved(data) {
  const bad = (why) => { throw new Error(`A data-route-approved event ${why}`); };
  if (!isPlain(data) || Object.keys(data).join() !== 'command') bad('needs only the command');
  if (typeof data.command !== 'string' || data.command.trim() === '' || data.command.length > 500 || /[\r\n]/.test(data.command)) bad('needs the data command, on one line of at most 500 characters');
}

// What a shown record must carry: the reply code, the question put to the director
// and the labels of the options offered (two to six).
function checkShown(data) {
  const bad = (why) => { throw new Error(`A shown event ${why}`); };
  if (!data || typeof data !== 'object' || Array.isArray(data)) bad('needs data');
  if (typeof data.code !== 'string' || data.code.length !== 4 || [...data.code].some((c) => !CODE_ALPHABET.includes(c))) {
    bad('needs a code of four letters or digits from the code alphabet');
  }
  if (typeof data.question !== 'string' || data.question === '') bad('needs the question');
  if (!Array.isArray(data.options) || data.options.length < 2 || data.options.length > 6) bad('needs two to six options');
  if (data.options.some((o) => typeof o !== 'string' || o === '')) bad('has an option that is not text');
}

export function makeEvent({ kind, data, now = () => new Date() }) {
  if (!KINDS.has(kind)) throw new Error('Unknown event kind');
  if (kind === 'action') checkAction(data);
  if (kind === 'review') checkReview(data);
  if (kind === 'shown') checkShown(data);
  if (kind === 'provenance') checkProvenance(data);
  if (kind === 'check') checkCheck(data);
  if (kind === 'checks-state') checkChecksState(data);
  if (kind === 'checks-found') checkChecksFound(data);
  if (kind === 'change') checkChange(data);
  if (kind === 'by-hand') checkByHand(data);
  if (kind === 'decision-answer') checkDecisionAnswer(data);
  if (kind === 'data-route-approved') checkDataRouteApproved(data);
  if (Object.hasOwn(PLAIN_SHAPES, kind)) checkPlain(kind, data);
  const event = {
    v: 1,
    id: crypto.randomUUID(),
    at: now().toISOString(),
    computer: computerId(),
    kind,
    data,
  };
  return PROTECTED_KINDS.includes(kind) ? sign(event) : event;
}

// The kinds a confirmation can make take effect (design section 9).
export const CONFIRMABLE_KINDS = ['ruling', 'level', 'setting', 'brief'];

// The sha256 of an event's canonical JSON without its signature: what a
// confirmation names, so it confirms that exact event and no other.
export function eventHash(event) {
  const { sig, ...unsigned } = event ?? {};
  return crypto.createHash('sha256').update(canonicalJson(unsigned)).digest('hex');
}

// The sha256 of a record's data in canonical JSON: what an answer names, so it answers the question as shown.
export function dataHash(data) {
  return crypto.createHash('sha256').update(canonicalJson(data)).digest('hex');
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

// Why a signed record sent to be recorded is refused, or null when it may be: it must be a whole
// event of a signed kind, signed by an enrolled computer and made on this one, of a kind a caller
// may send (the helper makes the premium model's records and provenance itself), and no other event
// in the state (`held`, the events with its id) may carry its id. The helper's /state/record and the
// desk's signed evidence both check a record this way.
export function checkRecord(event, { enrolled, held = [], computer = computerId() } = {}) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return 'the record must be an event';
  if (!PROTECTED_KINDS.includes(event.kind)) return 'only a signed kind is recorded this way';
  if (typeof event.id !== 'string' || typeof event.at !== 'string' || !ISO_TIME.test(event.at)) return 'the record is not a whole event';
  if (!verify(event, enrolled)) return 'the record is not signed by an enrolled computer';
  if (event.sig.computer !== computer || event.computer !== computer) return 'only this computer\'s own signed records are taken';
  if (event.kind === 'premium-card') return 'only the helper offers the premium model\'s card';
  if (event.kind === 'premium-check') return 'only the helper checks the premium model';
  if (event.kind === 'premium-failed') return 'only the helper records the premium model\'s evaluation failing';
  if (event.kind === 'provenance') return 'only the helper records what built a pull request';
  if (event.kind === 'check' || event.kind === 'checks-state' || event.kind === 'checks-found') return 'only the helper records a check';
  if (event.kind === 'change') return 'only the helper records a local change';
  if (event.kind === 'by-hand') return 'only the helper records the change it opened for changes made by hand';
  if (event.kind === 'data-route-approved') return 'only the helper records the approval of a route to the real data';
  if (event.kind === 'shadow') return 'only the helper records a seal';
  if (event.kind === 'match') return 'only the helper records a close match';
  if (held.some((e) => canonicalJson(e) !== canonicalJson(event))) return 'another event in the state carries this record\'s id, so it was not recorded';
  return null;
}

// The kind and data of a confirmation of `event`, for makeEvent to sign.
export function confirmationFor(event) {
  if (!CONFIRMABLE_KINDS.includes(event?.kind)) throw new Error('Only a ruling, a level, a setting or a brief can be confirmed');
  return { kind: 'confirmation', data: { confirms: event.id, confirmsHash: eventHash(event) } };
}

// events/<YYYY>/<MM>/<at, colons as hyphens>_<computer>_<kind>_<4 hex from the id>.json
export function eventPath(event) {
  const [year, month] = event.at.split('-');
  const tail = String(event.id).replace(/[^0-9a-f]/gi, '').padEnd(4, '0').slice(0, 4).toLowerCase();
  const name = `${event.at.replaceAll(':', '-')}_${event.computer}_${event.kind}_${tail}.json`;
  return path.join('events', year, month, name);
}

// Makes the folder and returns the ones it had to make, deepest first.
function madeFolders(folder) {
  const made = [];
  for (let at = folder; !fs.existsSync(at); at = path.dirname(at)) made.push(at);
  fs.mkdirSync(folder, { recursive: true });
  return made;
}

// Removes those folders if nothing is left in them.
function removeEmpty(folders) {
  for (const folder of folders) {
    try {
      fs.rmdirSync(folder);
    } catch {
      return;
    }
  }
}

// Every string a value holds, keys included, at any depth.
function stringsIn(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      stringsIn(v, out);
    }
  }
  return out;
}

// Whether an event carries the baseline card, its click or the private note's figures: they stay
// in <wheelhouseHome()>/measures/ and never enter the state or the profile. A record reads as the
// baseline card by any of its fixed words however written, or by its header with the figures; it
// holds the figures while they wait, in date at `now`, for the director's click
// (scripts/lib/measures-clicks.js).
export function carriesBaseline(event, { now = () => new Date() } = {}) {
  const data = event?.data;
  if (event?.kind === 'action' && data?.action === 'baseline') return true;
  if (data?.kind === 'baseline') return true;
  return carriesFigures(stringsIn(data).join('\n'), data?.header, { now });
}

// The words the state refuses a trust click with: it is kept on the computer it trusts on.
export const TRUST_KEPT_HERE = 'A trust click is kept on the computer it was made on, never in the state';

// Writes the event into a private record and commits it there; nothing is pushed (design section
// 24.1). `dir` names another record of events, such as the settings'; by default the project's.
// Every event is put through the secret scan first. An event carrying the baseline card is refused.
export async function writeEvent({ project, event, env, dir = stateDir(project), now = () => new Date() }) {
  if (!KINDS.has(event.kind)) throw new Error('Unknown event kind');
  if (carriesBaseline(event, { now })) throw new Error(CARRIES_BASELINE);
  if (event.kind === 'action' && event.data?.action === 'trust') throw new Error(TRUST_KEPT_HERE);
  if (PROTECTED_KINDS.includes(event.kind) && !event.sig) {
    throw new Error(`A ${event.kind} event must be signed before it is written`);
  }
  const relative = eventPath(event);
  const file = path.join(dir, relative);
  const made = madeFolders(path.dirname(file));
  try {
    fs.writeFileSync(file, `${JSON.stringify(event, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    removeEmpty(made);
    if (error.code === 'EEXIST') throw new Error(`The event file ${path.basename(file)} already exists`);
    throw error;
  }
  // The file's text and every decoded string in it: a key after a newline or
  // tab sits behind \n or \t in the file.
  let found;
  try {
    found = scanContent(fs.readFileSync(file, 'utf8'));
  } catch {
    found = ['unreadable'];
  }
  if (found.length > 0) {
    fs.rmSync(file, { force: true });
    removeEmpty(made);
    const names = found.join(', ');
    throw new Error(`The event file ${path.basename(file)} was refused because it matched: ${names}`);
  }
  // Read where a write commits, not when the module loads: a reader of events never runs git.
  const { git } = await import('./git.js');
  const added = await git(dir, ['add', '--', relative], env);
  const committed = added.code === 0 && (await git(dir, ['commit', '-m', `${event.kind} ${event.id}`, '--', relative], env)).code === 0;
  if (!committed) {
    await git(dir, ['reset', '-q', '--', relative], env);
    fs.rmSync(file, { force: true });
    removeEmpty(made);
    throw new Error(`The event file ${path.basename(file)} could not be committed`);
  }
  return { path: file, pushed: false };
}

const reported = new Set();

function jsonFiles(folder) {
  let entries;
  try {
    entries = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    const full = path.join(folder, e.name);
    if (e.isDirectory()) return jsonFiles(full);
    return e.name.endsWith('.json') ? [full] : [];
  });
}

export function listEvents(dir, { report = (msg) => console.warn(msg), skipped = [] } = {}) {
  const events = [];
  for (const file of jsonFiles(path.join(dir, 'events'))) {
    try {
      const event = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!event || typeof event.id !== 'string' || typeof event.at !== 'string' || typeof event.kind !== 'string') {
        throw new Error('not an event');
      }
      events.push(event);
    } catch {
      skipped.push(file);
      if (!reported.has(file)) {
        reported.add(file);
        report(`Skipped a damaged event file: ${file}`);
      }
    }
  }
  return events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
