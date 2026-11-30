// tests/skills/foreman.test.js
// The foreman's playbook (build-loop design, sections 2, 8, 11 and 12): its
// front matter, its first command exactly as the allow rules match it, every
// later command copied from the wake (ruling R96), only commands and flags its
// scripts take, the lines it relies on printed by those scripts, no model and
// no other skill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as actMain } from '../../scripts/foreman/act.js';
import { FOREMAN_SKILL, foremanCommands, foremanTools } from '../../scripts/foreman/tools.js';
import { main as wakeMain } from '../../scripts/foreman/wake.js';
import { FOREMAN_PROMPT_LEAD } from '../../scripts/foreman/start.js';
import { PROMPTS } from '../../scripts/watcher/waker.js';
import { frontDeskCommand } from '../../scripts/protection/settings.js';
import { BUILD_QUESTION_LABELS } from '../../scripts/protection/windows-builds.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = 'skills/foreman/SKILL.md';
const raw = fs.readFileSync(path.join(ROOT, FILE), 'utf8').replaceAll('\r\n', '\n');
const source = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const WAKE_JS = source('scripts/foreman/wake.js');
const ACT_JS = source('scripts/foreman/act.js');
const ROOT_VARIABLE = '${CLAUDE_PLUGIN_ROOT}';

function frontOf(text) {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(m, `${FILE} starts with front matter`);
  const front = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z-]+):[ \t]*(.*)$/.exec(line);
    if (kv) front[kv[1]] = kv[2].trim();
  }
  return { front, body: m[2] };
}

// The subcommands a script's usage line lists, from its own refusal.
async function subcommands(main, argv, options) {
  let said = '';
  const code = await main(argv, { ...options, out: () => {}, err: (t) => { said += t; } });
  assert.equal(code, 1);
  const m = /^Commands: (.*)$/m.exec(said);
  assert.ok(m, said);
  return new Set(m[1].replace(/, each .*$/, '').split(',').map((part) => part.trim().split(/\s+/)[0]).filter((w) => /^[a-z][a-z-]*$/.test(w)));
}

// The flags act.js parses for each command.
function actFlags() {
  const out = {};
  for (const m of ACT_JS.matchAll(/flagsOf\(rest, \[([^\]]*)\], '([a-z-]+)'\)/g)) {
    out[m[2]] = new Set([...m[1].matchAll(/'([a-z-]+)'/g)].map((x) => x[1]));
  }
  return out;
}

// The skill's sections by heading.
function sections(body) {
  const out = {};
  let name = '';
  for (const line of body.split('\n')) {
    const h = /^## (.*)$/.exec(line);
    if (h) name = h[1];
    else out[name] = `${out[name] ?? ''}${line}\n`;
  }
  return out;
}

const { front, body } = frontOf(raw);

test('the foreman skill is named foreman and is used on the wake line and the long session\'s start', () => {
  assert.equal(front.name, 'foreman');
  assert.deepEqual(Object.keys(front).sort(), ['allowed-tools', 'description', 'name']);
  assert.match(front.description, /^Use when /);
  assert.ok(front.description.length <= 500, 'a short description');
  // Both shapes' first prompts begin with the line the description names, and Shape 1's names this skill (R98).
  assert.ok(front.description.includes(`"${FOREMAN_PROMPT_LEAD}"`), front.description);
  assert.ok(PROMPTS.foreman('w.json').startsWith(FOREMAN_PROMPT_LEAD));
  assert.ok(PROMPTS.foreman('w.json').includes(FOREMAN_SKILL));
  assert.ok(foremanTools('/plugin', { platform: 'linux' }).includes(`Skill(${FOREMAN_SKILL})`));
  assert.equal(FOREMAN_SKILL.split(':')[1], front.name);
  // The path comment straight after the front matter.
  assert.ok(body.startsWith(`<!-- ${FILE} -->\n`), 'the path comment follows the front matter');
});

test('the skill types only its first command itself, exactly as the allow rules match it, and copies the rest from the wake (R96)', () => {
  const expected = foremanCommands('/plugin', { platform: 'linux' });
  // The body names it in general words: the Wheelhouse command the session start named, its script replaced
  // and its quotes single, which is the command exactly as the allow rules match it.
  assert.deepEqual([...body.matchAll(/`(node '[^`']*')/g)].map((m) => m[1]), ['node \'<path>\'']);
  assert.match(body, /`node '<path>' read <file>`, where `<path>` is the path in the Wheelhouse command the session start named, with `scripts\/foreman\/wake\.js` in place of `scripts\/frontdesk\/cli\.js`\. Keep the single quotes\./);
  assert.equal(frontDeskCommand('/plugin', { platform: 'linux' }).replace('scripts/frontdesk/cli.js', 'scripts/foreman/wake.js').replaceAll('"', '\''), expected.wake);
  // Its one allowed tool is that command, as a rule Claude Code's own substitution of the plugin's folder fills in
  // (front matter is Claude Code's packaging, so it keeps the variable).
  assert.equal(front['allowed-tools'].replaceAll(ROOT_VARIABLE, '/plugin'), `Bash(${expected.wake}:*)`);
  // act's path is never written here: it is copied from the wake's own line.
  assert.doesNotMatch(raw, /scripts\/foreman\/act\.js/);
  assert.match(body, /`Run wake as: …`/);
  assert.match(body, /`Run act as: …`/);
  assert.ok(WAKE_JS.includes('`Run wake as: ${commands.wake}`') && WAKE_JS.includes('`Run act as: ${commands.act}`'));
  // Nothing else is run: no git, npm, gh, glab or shell command.
  assert.doesNotMatch(body, /`(git|npm|gh|glab|cd|rm|bash|sh|node -e) /);
});

test('every act and wake command the skill names is one the scripts have, and every Next the wake prints is an act command', async () => {
  const act = await subcommands(actMain, [], { client: {} });
  const wake = await subcommands(wakeMain, ['nothing'], { project: 'p', client: {} });
  assert.ok(act.size >= 10 && wake.has('read') && wake.has('done'));

  const actNamed = new Set([...raw.matchAll(/(?:`|Next: )act ([a-z][a-z-]*)/g)].map((m) => m[1]));
  const wakeNamed = new Set([...raw.matchAll(/(?:`|' )(?:wake )?(read|done|measures) </g)].map((m) => m[1]));
  for (const sub of actNamed) assert.ok(act.has(sub), `act ${sub} is one of ${[...act].join(', ')}`);
  for (const sub of wakeNamed) assert.ok(wake.has(sub), `wake ${sub} is one of ${[...wake].join(', ')}`);
  assert.ok(['start', 'ask'].every((sub) => actNamed.has(sub)));
  assert.match(raw, /`wake done <file> --acted`/);
  assert.match(raw, /`wake done <file> --idle`/);

  // The skill runs whatever the wake says next, so each of those is an act command.
  const next = new Set([...WAKE_JS.matchAll(/Next: act ([a-z][a-z-]*)/g)].map((m) => m[1]));
  assert.ok(next.size >= 8, [...next].join(', '));
  for (const sub of next) assert.ok(act.has(sub), `wake.js prints Next: act ${sub}`);
  // The queue's build and resume lines print their verb.
  assert.ok(WAKE_JS.includes("const verb = step === 'paused' ? 'resume' : 'build';") && WAKE_JS.includes('Next: act ${verb} ${id}'));
  assert.ok(act.has('build') && act.has('resume'));
});

test('each flag the skill gives is one act.js parses for that command', () => {
  const flags = actFlags();
  assert.ok(flags.start.has('goal') && flags.ask.has('what'), 'act.js parses its flags as the test reads them');
  const parts = sections(body);
  const flagsIn = (text) => [...text.matchAll(/--([a-z][a-z-]*)/g)].map((m) => m[1]);
  const start = flagsIn(parts['Starting work']);
  const ask = flagsIn(parts['Asking the director']);
  assert.ok(start.length >= 6 && ask.length >= 5);
  for (const flag of start) assert.ok(flags.start.has(flag), `act start takes --${flag}`);
  for (const flag of ask) assert.ok(flags.ask.has(flag), `act ask takes --${flag}`);
  assert.deepEqual(flagsIn(parts['At each wake']).sort(), ['acted', 'idle']);
  for (const [name, text] of Object.entries(parts)) {
    // The Desktop route's flags are wait-wake.js's own, and act start's --foreman-session.
    const allowed = name === 'On the Desktop route' ? ['take', 'finish', 'ended', 'session', 'foreman-session'] : ['acted', 'idle'];
    if (!['Starting work', 'Asking the director', 'At each wake'].includes(name)) {
      for (const flag of flagsIn(text)) assert.ok(allowed.includes(flag), `${name}: --${flag}`);
    }
    if (name === 'On the Desktop route') assert.ok(flags.start.has('foreman-session'));
  }
});

test('the lines the skill acts on are ones the scripts print', () => {
  for (const said of ['Ask the director: act ask', 'Next: act start ', 'which says: ', 'Hold: ', '- ruling ', 'It is an extra plan of ']) {
    assert.ok(WAKE_JS.includes(said), `wake.js prints "${said}"`);
  }
  assert.match(body, /Ask the director: act ask/);
  assert.match(body, /"which says: …"/);
  assert.match(body, /`Hold:` line/);
  // Under a hold plan-ready is still run: it records the plan and waits (R95), and the wake says so.
  assert.match(body, /`Hold:` line[^\n]*Still run `act plan-ready`/);
  assert.ok(WAKE_JS.includes("It waits: ${wait}`}. Next: act plan-ready ${work}"));
  // A refusal that needs nothing says so; the skill keys on those words.
  assert.match(body, /"Nothing to do"/);
  assert.ok(ACT_JS.includes('Nothing to do until it is over'));
  // Shape 2's START line, as the waker prints it.
  assert.ok(source('scripts/watcher/waker.js').includes('print(`START feature ${work} ${worktree}`)'));
  assert.match(body, /`START feature W <worktree>`/);
});

test('the skill reads again after a close, runs every amendment, and quotes document text so nothing in it runs (I3, I4, M6)', () => {
  // act close's last line, which no wake follows, sends the foreman back to wake read.
  assert.ok(ACT_JS.includes("'A slot or a dependency may be free: run wake read again.'"));
  assert.match(body, /When `act close` says a slot or a dependency may be free, run `wake read <file>` again/);
  // Each amended line names its amendment's hash, and every one is run.
  assert.ok(WAKE_JS.includes('Next: act amend ${work} ${d.hash}'));
  assert.match(body, /Several `act amend` lines each name their own amendment: run every one\./);
  // Every example puts its text in single quotes, and says why.
  assert.doesNotMatch(body, /--(goal|done|what|why|option) "/);
  assert.match(body, /`act start W --goal '<one line>' --done '<line>'`/);
  assert.match(body, /`act ask W --what '…' --why '…' --option '<label>=<says>'`/);
  assert.match(body, /single quotes, never double:[^\n]*nothing such as `\$\(…\)` or a backtick runs/);
  // During an incident bug work goes on (R101), as the wake says.
  assert.ok(WAKE_JS.includes('Bug work still starts and builds'));
  assert.match(body, /`Hold:` line[^\n]*During an incident bug work still starts and builds/);
});

test('the skill names no model and starts no other skill', () => {
  assert.doesNotMatch(raw, /\b(opus|sonnet|haiku|fable|claude-[a-z0-9-]+|gpt-[0-9a-z.-]+)\b/i);
  assert.equal(front.model, undefined);
  assert.doesNotMatch(raw, /\b(superpowers|mattpocock-skills|anthropic-skills|wheelhouse|feature-dev):[a-z]/i);
  assert.doesNotMatch(raw, /\bSkill tool\b|\binvoke\b|writing-plans|brainstorming|subagent/i);
});

test('the foreman offers the Unattended card at most once a day, after the question', () => {
  const part = sections(body)['Build-command questions'];
  assert.ok(part, 'the skill has a section on build-command questions');
  const flat = part.replace(/\s+/g, ' ');
  // A build-command question is recorded like any other, and becomes a card with its three options.
  assert.match(flat, /`act question`/);
  for (const label of Object.values(BUILD_QUESTION_LABELS)) assert.ok(flat.includes(`- **${label}:**`), label);
  assert.ok(flat.includes('for as long as this lasts, the Crew member can do whatever your account can'));
  // The card names the commands from the question's commands, with its what beside them.
  assert.match(flat, /names the commands from the question's `commands`, with its `what` beside them/);
  // Not now holds the feature and puts it in the next briefing.
  assert.match(flat, /\*\*Not now:\*\*[^.]*the feature waits[^.]*next briefing/);
  // The offer is act question's, after the question, once a day, never in its place; never the foreman's own.
  assert.match(flat, /third build-command question that day[^.]*`act question` offers the Unattended card/);
  assert.match(flat, /once that day/);
  assert.match(flat, /after the question, never in its place/);
  assert.match(flat, /You never offer the Unattended card yourself/);
  assert.ok(ACT_JS.includes("'Offered the director the Unattended card for build commands on this computer.'"));
  assert.ok(flat.includes('"Offered the director the Unattended card"'));
});

test('the skill says what to do when a document changed since its approval', () => {
  assert.match(body, /\*\*A document changed since its approval:\*\* the wake prints the `act ask` command; run it as printed\. After the director answers, run the `act` command their option names\./);
  assert.ok(WAKE_JS.includes('Ask the director in this one command: '));
});

test('the skill makes the drift card the one exception to waiting or dropping at a start question', () => {
  assert.match(body, /wait, or drop the work\. The exception is the card for a document changed since its approval, which the wake's command puts with its own options\./);
});

test('the Desktop loop names the offer, Auto, nesting from the probe, stop_session on STOP and pause, archive_session on remove or merge, and its exits', () => {
  const [, desktop] = /## On the Desktop route\n([\s\S]*?)(?=\n## |$)/.exec(raw) ?? [];
  assert.ok(desktop, 'a section for the Desktop route');
  for (const word of ['start_session', 'initiation: offer', 'Auto', 'send_message', 'stop_session', 'archive_session', 'Run wait as', '--take', '--finish', '--ended']) {
    assert.ok(desktop.includes(word), `the Desktop route names ${word}`);
  }
  for (const exit of ['wakes: <n>', 'no wake', 'route changed', 'all stop', 'another foreman']) assert.ok(desktop.includes(exit), `the exit "${exit}"`);
  assert.match(desktop, /nest/i);
  assert.match(desktop, /Builders now start in the background; this session can be closed/);
  // Offers carry nothing from a wake: the title and prompt are `act start`'s own.
  assert.match(desktop, /Desktop offer: /);
  assert.match(desktop, /act builder-started/);
  // A builder that stopped at the folder check is not waited on: the piece waits for a restart with the worktree switch on.
  assert.match(desktop, /isn't a linked worktree[^\n]*waits for a restart with the worktree switch on/);
  // The commands the section names are ones the scripts have.
  assert.doesNotMatch(desktop, /`(git|npm|gh|glab|cd|rm|bash|sh|node -e) /);
});

test('the skill\'s Desktop commands exist: wait-wake takes --take, --finish and --ended, and act has builder-started', async () => {
  const wait = source('scripts/foreman/wait-wake.js');
  for (const flag of ['--take', '--finish', '--ended', '--session', '--project']) assert.ok(wait.includes(`'${flag}'`) || wait.includes(`${flag}`), flag);
  const act = await subcommands(actMain, [], { client: {} });
  assert.ok(act.has('builder-started'));
  assert.match(ACT_JS, /'foreman-session'/);
});

test('the Desktop loop resumes a stopped builder with send_message, then a fresh start in the same worktree with the resume brief if that fails, as the probe finding says', async () => {
  const [, desktop] = /## On the Desktop route\n([\s\S]*?)(?=\n## |$)/.exec(raw) ?? [];
  const [, resume] = /\n### When Desktop was closed\n([\s\S]*?)(?=\n#{2,3} |$)/.exec(desktop) ?? [];
  assert.ok(resume, 'a part for a stopped builder');
  assert.match(resume, /send_message/);
  assert.match(resume, /act resume-offer <work>/);
  assert.match(resume, /same worktree/);
  assert.match(resume, /resume brief/);
  assert.match(resume, /act builder-started <work>/);
  assert.match(resume, /message-then-fresh-start/);
  assert.match(resume, /rows-lost/);
  assert.match(resume, /rows-return/);
  // The first try is the message, and a fresh start follows only a failed message.
  assert.ok(resume.indexOf('send_message') < resume.indexOf('act resume-offer'));
  assert.match(resume, /helm/);
  const act = await subcommands(actMain, [], { client: {} });
  assert.ok(act.has('resume-offer'));
});
