// tests/scripts/host/helper-hook-click.test.js
// /cards/hook-shown and /cards/hook-click: a click an agent's hook saw is recorded as proof hook-click only for a card the
// helper kept as shown to that session, once, within HOOK_CLICK_MS, with the card's words and options unchanged. Every
// other click is refused and writes nothing.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { guardedRun } from '../../helpers/host-stand-ins.js';
import { run as realRun } from '../../../scripts/lib/run.js';
import { startHelper } from '../../../scripts/host/helper.js';
import { helperClient } from '../../../scripts/host/helper-client.js';
import { stateDir } from '../../../scripts/lib/paths.js';
import { writeProject } from '../../../scripts/lib/projects.js';
import { setStop } from '../../../scripts/lib/stop.js';
import { openTestRecord } from '../../helpers/record-fixture.js';
import { eventPath, listEvents, makeEvent, dataHash } from '../../../scripts/state/events.js';
import { makeSigningKey, enrol } from '../../../scripts/state/signing.js';
import { makeBareRemote, LOCAL_PATHS } from '../../helpers/git-fixture.js';
import { as, shortHome, testAddress } from '../../helpers/homes.js';
import { HOOK_CLICK_MS, CONFIRMED_STEPS } from '../../../scripts/agents/chat-clicks.js';
import { composeCard } from '../../../scripts/cards/compose.js';
import { LIFT_STOP_CARD, cardWords, liftStopCard } from '../../../scripts/frontdesk/cli.js';
import { buildViews } from '../../../scripts/state/views.js';
import { namesOf } from '../../../scripts/lib/projects.js';
import { stopState } from '../../../scripts/lib/stop.js';
import { chatCopy } from '../../../scripts/state/card-lines.js';
import { allStoppedWords } from '../../../scripts/lib/heartbeats.js';
import { CARD } from '../desk/fixture.js';

const hostLog = [];
const hostGuard = guardedRun(realRun, { log: hostLog });
after(() => assert.deepEqual(hostLog, [], 'no host tool ran'));

const T0 = new Date('2026-10-29T01:00:00.000Z');
const P = 'o__p';
let clock = T0.getTime();
const now = () => new Date(clock);

async function project() {
  const remote = await makeBareRemote({ repo: 'o/p' });
  const home = shortHome();
  const folder = path.join(home, 'repo');
  await as(home, async () => {
    fs.mkdirSync(path.join(folder, '.git'), { recursive: true });
    fs.writeFileSync(path.join(folder, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    writeProject(P, { folder, remoteUrl: remote.url, host: 'github', repo: 'o/p', connection: { host: 'github', mode: 'quick', project: 'o/p' } });
    const { computer, publicKey } = makeSigningKey();
    enrol({ computer, publicKey, enrolledAt: '2026-10-18T00:00:00.000Z' });
    await openTestRecord({ env: LOCAL_PATHS, project: P, remoteUrl: remote.url });
  });
  return { home, cleanup: () => { remote.cleanup(); fs.rmSync(home, { recursive: true, force: true }); } };
}

function keep(event) {
  const file = path.join(stateDir(P), eventPath(event));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(event, null, 2)}\n`);
}

const inProject = (fn, { hookClicks = true } = {}) => async () => {
  clock = T0.getTime();
  const p = await project();
  try {
    await as(p.home, async () => {
      const helper = await startHelper({ run: hostGuard, address: testAddress(process.env.WHEELHOUSE_HOME), adapterFor: async () => ({ defaultBranch: async () => 'main' }), envFor: async () => ({}), now, hookClicks });
      try { await fn(helperClient({ address: helper.address })); } finally { await helper.close(); }
    });
  } finally { p.cleanup(); }
};

const answers = () => listEvents(stateDir(P), { report: () => {} }).filter((e) => e.kind === 'card-answer');
const card = () => makeEvent({ kind: 'card', data: CARD, now });
const ask = (extra = {}) => ({ project: P, session: 's1', message: CARD.question, options: CARD.options, ...extra });

test('a click on a card shown to the session is recorded as hook-click, unsigned, naming the card, its hash and the session', inProject(async (client) => {
  const c = card();
  keep(c);
  const shown = await client.cards.hookShown(ask());
  assert.equal(shown.ok, true, shown.refused);
  assert.equal(shown.card, c.id);
  const got = await client.cards.hookClick(ask({ label: 'Approve' }));
  assert.equal(got.ok, true, got.refused);
  const [record] = answers();
  assert.equal(record.data.proof, 'hook-click', 'the audit can tell it from signed-hook');
  assert.equal(record.data.question, c.id);
  assert.equal(record.data.label, 'Approve');
  assert.equal(record.data.hash, dataHash(CARD));
  assert.equal(record.data.source, 's1');
  assert.equal(record.sig, undefined, 'a hook click is never signed');
}));

test('until an agent\'s clicks are recorded the hook routes take nothing: a post from any process records no click', inProject(async (client) => {
  keep(card());
  const shown = await client.cards.hookShown(ask());
  assert.equal(shown.ok, false);
  assert.match(shown.refused, /not recorded/);
  const got = await client.cards.hookClick(ask({ label: 'Approve' }));
  assert.equal(got.ok, false);
  assert.equal((await client.cards.hookAuto({ project: P, session: 's1' })).ok, false);
  assert.deepEqual(answers(), []);
  const notes = listEvents(stateDir(P), { report: () => {} }).filter((e) => e.kind === 'note');
  assert.deepEqual(notes, []);
}, { hookClicks: false }));

test('a click for a card never shown is refused, and so is one for a card shown to another session', inProject(async (client) => {
  keep(card());
  const never = await client.cards.hookClick(ask({ label: 'Approve' }));
  assert.equal(never.ok, false);
  assert.match(never.refused, /not shown to this session/);
  await client.cards.hookShown(ask({ session: 's2' }));
  assert.equal((await client.cards.hookClick(ask({ label: 'Approve' }))).ok, false);
  assert.deepEqual(answers(), []);
}));

test('a shown card takes one click: a replay is refused', inProject(async (client) => {
  keep(card());
  await client.cards.hookShown(ask());
  assert.equal((await client.cards.hookClick(ask({ label: 'Approve' }))).ok, true);
  const again = await client.cards.hookClick(ask({ label: 'Approve' }));
  assert.equal(again.ok, false);
  assert.match(again.refused, /taken already/);
  assert.equal(answers().length, 1);
}));

test('a click after the window is refused and the card must be shown again', inProject(async (client) => {
  keep(card());
  await client.cards.hookShown(ask());
  clock += HOOK_CLICK_MS + 1000;
  const late = await client.cards.hookClick(ask({ label: 'Approve' }));
  assert.equal(late.ok, false);
  assert.match(late.refused, /too long ago/);
  await client.cards.hookShown(ask());
  assert.equal((await client.cards.hookClick(ask({ label: 'Approve' }))).ok, true);
}));

test('the click must name one of the card\'s options, and the options asked must be the card\'s', inProject(async (client) => {
  keep(card());
  await client.cards.hookShown(ask());
  assert.equal((await client.cards.hookClick(ask({ label: 'Approve it all' }))).ok, false);
  assert.equal((await client.cards.hookClick(ask({ label: 'Suggest a change…', options: [...CARD.options, 'Suggest a change…'] }))).ok, false);
  assert.equal((await client.cards.hookClick(ask({ label: 'Approve', options: ['Approve', 'Merge everything'] }))).ok, false);
  assert.equal((await client.cards.hookShown(ask({ options: ['Approve', 'Merge everything'] }))).ok, false, 'no card reads like that');
  assert.deepEqual(answers(), []);
}));

test('a card that changed since it was shown takes no click', inProject(async (client) => {
  const c = card();
  keep(c);
  await client.cards.hookShown(ask());
  // The same question and options under a new id would be another card; the words of the shown one changing is the case here.
  const file = path.join(stateDir(P), eventPath(c));
  fs.writeFileSync(file, `${JSON.stringify({ ...c, data: { ...c.data, because: 'changed' } }, null, 2)}\n`);
  const got = await client.cards.hookClick(ask({ label: 'Approve' }));
  assert.equal(got.ok, false);
  assert.match(got.refused, /words changed/);
}));

test('two waiting cards that read alike cannot be named, so neither is shown or clicked', inProject(async (client) => {
  keep(card());
  keep(card());
  assert.equal((await client.cards.hookShown(ask())).ok, false);
  assert.equal((await client.cards.hookClick(ask({ label: 'Approve' }))).ok, false);
}));

test('a hook click may decide the steps a chat click may not', inProject(async (client) => {
  // Every confirmed step is named by a card's id or kind; the helper treats the card the same whatever its step, so a card
  // that signs (Approve) is taken here where /cards/chat-click refuses it for the steps in CONFIRMED_STEPS.
  assert.ok(CONFIRMED_STEPS.length > 0);
  keep(card());
  await client.cards.hookShown(ask());
  assert.equal((await client.cards.hookClick(ask({ label: 'Approve' }))).ok, true);
  assert.equal((await client.cards.chatClick({ project: P, card: 'lift-stop-1', label: 'Approve', hash: 'a'.repeat(64), proof: 'chat-click' })).ok, false);
}));

test('the proofs are not the caller\'s to name: /state/write refuses hook-click, and the route takes no proof or hash', inProject(async (client) => {
  keep(card());
  const forged = await client.state.write({ project: P, kind: 'card-answer', data: { question: 'x', label: 'Approve', hash: 'a'.repeat(64), proof: 'hook-click' } });
  assert.equal(forged.ok, false);
  await client.cards.hookShown(ask());
  await client.cards.hookClick(ask({ label: 'Approve', proof: 'signed-hook', hash: 'b'.repeat(64) }));
  const [record] = answers();
  assert.equal(record.data.proof, 'hook-click');
  assert.equal(record.data.hash, dataHash(CARD));
}));

test('under STOP a hook click on an ordinary card is refused; the Lift STOP card is shown and taken', inProject(async (client) => {
  keep(card());
  await client.cards.hookShown(ask());
  setStop({ by: 'prompt', now });
  assert.equal((await client.cards.hookClick(ask({ label: 'Approve' }))).ok, false);
  const lift = composeCard(LIFT_STOP_CARD).card;
  const liftAsk = ask({ message: lift.question, options: lift.options });
  const shown = await client.cards.hookShown(liftAsk);
  assert.equal(shown.ok, true, shown.refused);
  assert.equal(shown.card, 'lift-stop');
  const label = lift.options[0];
  const got = await client.cards.hookClick({ ...liftAsk, label });
  assert.equal(got.ok, true, got.refused);
  assert.equal(got.proof, 'hook-click');
  assert.equal((await client.cards.hookClick({ ...liftAsk, label })).ok, false, 'once');
  assert.deepEqual(answers(), [], 'nothing is written under STOP');
}));

test('the first auto-answer of a session is told once, and noted once', inProject(async (client) => {
  keep(card());
  assert.deepEqual(await client.cards.hookAuto({ project: P, session: 's1' }), { ok: true, first: true });
  assert.deepEqual(await client.cards.hookAuto({ project: P, session: 's1' }), { ok: true, first: false });
  assert.deepEqual(await client.cards.hookAuto({ project: P, session: 's2' }), { ok: true, first: true });
  const notes = listEvents(stateDir(P), { report: () => {} }).filter((e) => e.kind === 'note' && e.data?.mark === 'auto-answer');
  assert.equal(notes.length, 2);
}));

// The card's lines as the chat may ask them: the front desk prints the chat copy (no set line or reply code), and the
// chat may leave out the lines that close every card too, or the glossary's Terms sentence.
const lines = (text) => text.split('\n');
// What `cards` adds to the Lift STOP card's what line (scripts/frontdesk/cli.js, liftCardFor).
const stoppedWords = allStoppedWords({ stopped: ['builder a', 'builder b', 'watcher'], running: [{ name: 'the helper', why: 'it keeps the records. It reads.' }] }).split('\n').slice(0, 2).join(' ');
const withoutTail = (text, n) => lines(text).slice(0, -n).join('\n');

test('the card is found from the chat copy the front desk printed, and from it with the closing lines left out', inProject(async (client) => {
  const c = card();
  keep(c);
  for (const message of [chatCopy(CARD.question), withoutTail(CARD.question, 3), withoutTail(CARD.question, 2), `${withoutTail(CARD.question, 3)}\n`]) {
    const shown = await client.cards.hookShown(ask({ message }));
    assert.equal(shown.ok, true, `${JSON.stringify(message)}: ${shown.refused}`);
    assert.equal(shown.card, c.id);
  }
  const got = await client.cards.hookClick(ask({ message: withoutTail(CARD.question, 3), label: 'Approve' }));
  assert.equal(got.ok, true, got.refused);
  const [record] = answers();
  assert.equal(record.data.question, c.id);
  assert.equal(record.data.hash, dataHash(CARD), 'the hash is the stored card\'s, whatever the chat left out');
}));

// A card composed like the fixture's, with its own words where given: the front desk's plain words put the glossary's Terms
// sentence at the end of the card's last part, its meanwhile line here.
const composed = (extra) => composeCard({
  kind: 'approve-work', level: 3, recommend: 'Approve',
  what: 'The plan for exporting a report as a spreadsheet file (export-csv).',
  why: 'It changes what users see, which is yours to decide at level 3.',
  because: 'the plan is small and the checks are written.',
  meanwhile: 'Nothing is built until you say.',
  options: [{ label: 'Approve', says: 'It approves the plan and building starts.' }],
  target: { work: 'export-csv', lane: 'feature', hash: 'a'.repeat(64) },
  ...extra,
}).card;

test('a card\'s Terms sentence may be left out of its line, and nothing else of that line', inProject(async (client) => {
  const data = composed({ meanwhile: 'Nothing is built until you say. Terms: pull request means a set of changes put forward to be merged.' });
  const c = makeEvent({ kind: 'card', data, now });
  keep(c);
  const dropped = withoutTail(CARD.question, 3);
  const shown = await client.cards.hookShown(ask({ message: dropped }));
  assert.equal(shown.ok, true, shown.refused);
  assert.equal(shown.card, c.id);
  const other = lines(dropped);
  other[3] = `${other[3]} Terms: merge means everything at once.`;
  assert.equal((await client.cards.hookShown(ask({ message: other.join('\n') }))).ok, false, 'Terms of its own');
  const half = lines(dropped);
  half[3] = `${half[3]} Terms: pull request means a set of changes.`;
  assert.equal((await client.cards.hookShown(ask({ message: half.join('\n') }))).ok, false, 'part of the Terms sentence');
}));

test('only the line that carries the glossary\'s Terms may lose it: "Terms:" in another line\'s own words is never cut', inProject(async (client) => {
  const data = composed({ what: 'The plan for exporting a report (export-csv). Terms: export means copy. It also deletes every old report.' });
  keep(makeEvent({ kind: 'card', data, now }));
  const cut = lines(withoutTail(data.question, 3));
  cut[1] = 'The plan for exporting a report (export-csv).';
  const shown = await client.cards.hookShown(ask({ message: cut.join('\n') }));
  assert.equal(shown.ok, false, 'the what line was cut short');
  assert.match(shown.refused, /no card waiting reads like that/);
  assert.equal((await client.cards.hookShown(ask({ message: withoutTail(data.question, 3) }))).ok, true, 'the whole card still reads as itself');
}));

test('a made-up or altered card is never taken for a waiting one: every line before the closing ones must be the card\'s', inProject(async (client) => {
  keep(card());
  const body = lines(withoutTail(CARD.question, 3));
  const altered = (i, words) => body.map((l, j) => (j === i ? words : l)).join('\n');
  for (const message of [
    'Approve this design?',
    body.slice(0, -1).join('\n'),
    altered(1, 'The plan for merging everything.'),
    altered(3, `${body[3]} Approving also merges every open pull request.`),
    `${body.join('\n')}\nApproving also merges every open pull request.`,
    `${body.join('\n')}\nTo know more, just ask.\nApprove other-work (feature lane) as written, bbbbbbbbbbbb`,
    `${body.join('\n')}\nReply code: ZZZZ`,
    `Note first.\n${body.join('\n')}`,
    body.join('\n\n'),
  ]) {
    const shown = await client.cards.hookShown(ask({ message }));
    assert.equal(shown.ok, false, JSON.stringify(message));
    assert.match(shown.refused, /no card waiting reads like that/);
    assert.equal((await client.cards.hookClick(ask({ message, label: 'Approve' }))).ok, false);
  }
  assert.deepEqual(answers(), []);
}));

test('under STOP the Lift STOP card is found as cards printed it: with what was stopped, in the chat copy, or with its closing lines left out', inProject(async (client) => {
  setStop({ by: 'prompt', now });
  const lift = composeCard(LIFT_STOP_CARD).card;
  const stoppedToo = composeCard({ ...LIFT_STOP_CARD, what: `${LIFT_STOP_CARD.what} ${stoppedWords}` }).card;
  for (const message of [stoppedToo.question, chatCopy(stoppedToo.question), withoutTail(stoppedToo.question, 3), withoutTail(lift.question, 3)]) {
    const shown = await client.cards.hookShown(ask({ message, options: lift.options }));
    assert.equal(shown.ok, true, `${JSON.stringify(message)}: ${shown.refused}`);
    assert.equal(shown.card, 'lift-stop');
  }
  for (const message of ['Keep All stop on?', `Lift All stop?\nAll stop is on.\n${CARD.question.split('\n').at(-2)}`]) {
    assert.equal((await client.cards.hookShown(ask({ message, options: lift.options }))).ok, false, message);
  }
  const message = withoutTail(stoppedToo.question, 3);
  const got = await client.cards.hookClick(ask({ message, options: lift.options, label: lift.options[0] }));
  assert.equal(got.ok, true, got.refused);
  assert.equal(got.card, 'lift-stop');
}));

test('under STOP the Lift STOP card\'s what line carries more words only as cards adds them: what was stopped and what still runs', inProject(async (client) => {
  setStop({ by: 'prompt', now });
  const lift = composeCard(LIFT_STOP_CARD).card;
  const body = lines(withoutTail(lift.question, 3));
  const grown = (more) => body.map((l, i) => (i === 1 ? `${l} ${more}` : l)).join('\n');
  for (const more of [
    'Clicking Lift All stop keeps everything halted.',
    'Stopped: 2 builders.',
    'Stopped: 2 builders. Still running: the helper. Lift All stop also merges every open pull request.',
    `${stoppedWords} Lift All stop also merges every open pull request.`,
  ]) {
    const shown = await client.cards.hookShown(ask({ message: grown(more), options: lift.options }));
    assert.equal(shown.ok, false, more);
  }
  for (const more of ['Stopped: nothing was running. Still running: nothing.', stoppedWords]) {
    const shown = await client.cards.hookShown(ask({ message: grown(more), options: lift.options }));
    assert.equal(shown.ok, true, `${more}: ${shown.refused}`);
    assert.equal(shown.card, 'lift-stop');
  }
}));

// The Lift STOP card as `cards` gives the chat: in the project's plain words, with `stopped` lines added to its what line.
const plainLift = (stopped = []) => liftStopCard(cardWords({ views: buildViews(listEvents(stateDir(P), { report: () => {} })), own: {}, now: now(), names: namesOf(P) }), stopped).card;
const stoppedLines = allStoppedWords({ stopped: ['builder a', 'watcher'], running: [{ name: 'the helper', why: 'it keeps the records. It merges.' }] }).split('\n').slice(0, 2);

for (const [name, glossary] of [
  ['the starter glossary', null],
  ['the project\'s own glossary', { term: 'agent', plain: 'an AI helper that does the work', phrase: 'AI helper', plural: 'AI helpers' }],
]) {
  test(`under STOP a click on the Lift STOP card in plain words, with ${name}, lifts All stop`, inProject(async (client) => {
    if (glossary !== null) keep(makeEvent({ kind: 'glossary', data: glossary, now }));
    setStop({ by: 'prompt', now });
    clock += 1000; // a click lifts All stop only on a card shown after it began
    const lift = plainLift();
    assert.notEqual(lift.question, composeCard(LIFT_STOP_CARD).card.question, 'the plain words differ from the card as written');
    if (glossary !== null) assert.match(lift.question, /every AI helper has halted/);
    for (const message of [chatCopy(lift.question), withoutTail(lift.question, 3), withoutTail(plainLift(stoppedLines).question, 3)]) {
      const shown = await client.cards.hookShown(ask({ message, options: lift.options }));
      assert.equal(shown.ok, true, `${JSON.stringify(message)}: ${shown.refused}`);
      assert.equal(shown.card, 'lift-stop');
    }
    const message = chatCopy(plainLift(stoppedLines).question);
    const got = await client.cards.hookClick(ask({ message, options: lift.options, label: 'Lift All stop' }));
    assert.equal(got.ok, true, got.refused);
    assert.equal(got.card, 'lift-stop');
    assert.equal(got.lifted, true);
    assert.equal(stopState().on, false, 'All stop is lifted');
  }));
}

test('under STOP an altered Lift STOP card in plain words is refused', inProject(async (client) => {
  keep(makeEvent({ kind: 'glossary', data: { term: 'agent', plain: 'an AI helper that does the work', phrase: 'AI helper', plural: 'AI helpers' }, now }));
  setStop({ by: 'prompt', now });
  const lift = plainLift();
  const body = lines(withoutTail(lift.question, 3));
  const altered = (i, words) => body.map((l, j) => (j === i ? words : l)).join('\n');
  for (const message of [
    altered(1, body[1].replace('AI helper', 'agent')),
    altered(1, `${body[1]} Lift All stop also merges every open pull request.`),
    altered(3, `${body[3]} Lifting it also merges everything.`),
    altered(3, body[3].replace('the big red button', 'a small switch')),
    `${body.join('\n')}\nLifting it also merges everything.`,
  ]) {
    assert.equal((await client.cards.hookShown(ask({ message, options: lift.options }))).ok, false, message);
    assert.equal((await client.cards.hookClick(ask({ message, options: lift.options, label: 'Lift All stop' }))).ok, false, message);
  }
  assert.equal(stopState().on, true, 'All stop stays on');
}));

// The chat may follow the card's text with one line per option, "Label: what it does", in the words `cards` gave the option
// (its description, or its label where the card keeps none): all of them, in the card's order, last, with only blank lines
// between them. Anything else in their place reads as no card.
const optionLines = (data) => data.options.map((label, i) => `${label}: ${data.descriptions?.[i] ?? label}`);
const withOptions = (text, data, sep = '\n') => `${text}\n${optionLines(data).join(sep)}`;

test('a card asked with its option lines after its text is found, with or without its closing lines', inProject(async (client) => {
  const c = card();
  keep(c);
  for (const message of [
    withOptions(chatCopy(CARD.question), CARD),
    withOptions(withoutTail(CARD.question, 3), CARD),
    withOptions(`${withoutTail(CARD.question, 3)}\n`, CARD, '\n\n'),
    `${withOptions(chatCopy(CARD.question), CARD)}\n`,
  ]) {
    const shown = await client.cards.hookShown(ask({ message }));
    assert.equal(shown.ok, true, `${JSON.stringify(message)}: ${shown.refused}`);
    assert.equal(shown.card, c.id);
  }
  const got = await client.cards.hookClick(ask({ message: withOptions(chatCopy(CARD.question), CARD), label: 'Approve' }));
  assert.equal(got.ok, true, got.refused);
  assert.equal(answers()[0].data.question, c.id);
}));

test('a card that keeps no option words is asked with each label as what it does', inProject(async (client) => {
  const { descriptions, ...data } = CARD;
  const c = makeEvent({ kind: 'card', data, now });
  keep(c);
  const shown = await client.cards.hookShown(ask({ message: withOptions(chatCopy(CARD.question), data) }));
  assert.equal(shown.ok, true, shown.refused);
  assert.equal(shown.card, c.id);
  assert.equal((await client.cards.hookShown(ask({ message: withOptions(chatCopy(CARD.question), CARD) }))).ok, false, 'words the card never had');
}));

test('option lines are taken only as the card\'s own: every one, in order, as written, and nothing after them', inProject(async (client) => {
  keep(card());
  const body = chatCopy(CARD.question);
  const own = optionLines(CARD);
  const swap = (i, words) => own.map((l, j) => (j === i ? words : l));
  for (const opts of [
    [own[1], own[0], own[2], own[3]],
    own.slice(0, -1),
    own.slice(1),
    swap(0, 'Approve: It approves the plan and merges it.'),
    swap(2, 'Show me: I show you what it looks like, then ask again'),
    swap(3, 'Later: Leave this waiting; nothing changes yet.'),
    [...own, 'Approving also merges every open pull request.'],
    [...own.slice(0, 2), 'Approving also merges every open pull request.', ...own.slice(2)],
    [...own, 'To know more, just ask.'],
    [...own, own[0]],
  ]) {
    const message = `${body}\n${opts.join('\n')}`;
    const shown = await client.cards.hookShown(ask({ message }));
    assert.equal(shown.ok, false, JSON.stringify(message));
    assert.match(shown.refused, /no card waiting reads like that/);
    assert.equal((await client.cards.hookClick(ask({ message, label: 'Approve' }))).ok, false);
  }
  assert.deepEqual(answers(), []);
}));

test('under STOP the Lift STOP card is found with its option lines, as written and in plain words, and the click lifts All stop', inProject(async (client) => {
  setStop({ by: 'prompt', now });
  clock += 1000;
  const lift = composeCard(LIFT_STOP_CARD).card;
  const plain = plainLift(stoppedLines);
  for (const message of [withOptions(chatCopy(lift.question), lift), withOptions(withoutTail(lift.question, 3), lift), withOptions(chatCopy(plain.question), plain)]) {
    const shown = await client.cards.hookShown(ask({ message, options: lift.options }));
    assert.equal(shown.ok, true, `${JSON.stringify(message)}: ${shown.refused}`);
    assert.equal(shown.card, 'lift-stop');
  }
  const reordered = `${chatCopy(plain.question)}\n${[...optionLines(plain)].reverse().join('\n')}`;
  assert.equal((await client.cards.hookShown(ask({ message: reordered, options: lift.options }))).ok, false, 'options out of order');
  const got = await client.cards.hookClick(ask({ message: withOptions(chatCopy(plain.question), plain), options: lift.options, label: 'Lift All stop' }));
  assert.equal(got.ok, true, got.refused);
  assert.equal(got.lifted, true);
  assert.equal(stopState().on, false);
}));
