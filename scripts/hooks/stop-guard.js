// scripts/hooks/stop-guard.js
// Marks bypass mode for the session on every call, and while STOP is on lets
// only reading, reporting, loading a tool's schema (ToolSearch), Claude Code's notification, the
// runbook, the foreman's reading and closing of a wake, and the front desk's and setup's reading
// commands (uninstall's among them) through, each command with nothing chained, piped or
// redirected but one trailing ` 2>/dev/null` (QUIET). On SessionEnd it clears the session's bypass
// marker and says nothing. It acts in a registered project and in a folder being set up (kit.js's
// beingSetUp), as in a project.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import fs from 'node:fs';
import { answer, runAndExit, pluginRoots, projectOf, registeredByPath, worktreeRoot, lockedByPath, beingSetUp, isWhy, WHY_TOOLS } from './kit.js';
import { words } from './shell-words.js';
import { QUESTION_ID } from '../feature/files.js';
import { stopState, NO_HELPER_STOP } from '../lib/stop.js';
import { markBypass, clearBypass } from '../lib/bypass.js';
import { releaseSeat } from '../lib/first-mate-seat.js';
import { wheelhouseHome } from '../lib/paths.js';
import { touchLastSession } from '../lib/standard-env.js';
import { SETUP_TITLES } from '../state/card-lines.js';
import { startedAsScript } from '../lib/started-as-script.js';
import tools from '../../adapters/claude-code/tools.js';
import { parseTrialLine, MOST_TRIAL_LINES } from '../lib/trial-lines.js';
import { CHOICE_KEY } from '../lib/setup-run.js';
import { LAUNCHER_SESSION, LAUNCHERS, LAUNCHER_COMMAND } from '../lib/launchers.js';

// ToolSearch only loads tools' schemas, so the notification tool can be loaded under STOP; it runs
// nothing, and every tool it loads still meets this guard and the lineage hold.
export const READ_TOOLS = tools.read;
// They only halt work that is already running.
export const HALT_TOOLS = tools.halt;
// Claude Code's own notification, so a session can still reach the director's phone under STOP. It only tells them. It is kept out of READ_TOOLS; the lineage hold lets it through separately (lineage-hold.js).
export const NOTIFY_TOOLS = tools.notify;
export const SANDBOX_NEEDED = 'Locked needs the sandbox on in this project\'s settings';
export const LAUNCHER_STOPPED = 'All stop is on: this session runs no shell command, not even Wheelhouse\'s own, until the director lifts it. Wait for the director';
export const DENIED = 'All stop is on: only reading, reporting and the runbook carry on';

// The plugin's folder, from this script's own place: scripts/hooks/ is two down.
const SELF = fileURLToPath(import.meta.url);
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Any character that lets a shell run, chain, redirect or substitute something.
const CONTROL = /[;&|`<>\n\r]|\$\(/;
// Whitespace other than a space or tab (no-break space, U+2028, U+3000 and the like).
const ODD_SPACE = /[^\S \t]/u;

// One trailing ` 2>/dev/null`, which sessions add to hide the sandbox's certificate lines: one
// space or more before it, the first not escaped by a backslash, and nothing after it but spaces.
// On Windows ` 2>NUL` too, in any case.
const QUIET = /(?<!\\) +2>\/dev\/null *$/;
const QUIET_WINDOWS = /(?<!\\) +2>(?:\/dev\/null|[Nn][Uu][Ll]) *$/;

// The one word allowed between `node` and the script (NO_SYSTEM_CA in scripts/protection/settings.js, which a hook can't load).
const NO_SYSTEM_CA = '--no-use-system-ca';

// Whether the bare launcher `name` is, in `env`'s PATH, the one in a plugin root's bin/ folder: the session runs scripts
// by launcher (its adapter's marker, LAUNCHER_SESSION) and the first file of that name on the PATH is the plugin's own, so a command of
// that name planted earlier on the PATH is not taken for it.
export function ownLauncher(name, pluginRoots, platform, env) {
  if (env?.[LAUNCHER_SESSION] !== '1' || typeof env?.PATH !== 'string') return false;
  const windows = platform === 'win32';
  const real = (file) => {
    try {
      return fs.realpathSync(file);
    } catch {
      return null;
    }
  };
  // Windows names a file in any case, so a hit is compared folded.
  const fold = (f) => (windows ? f.toLowerCase() : f);
  const mine = new Set(pluginRoots.map((root) => real(path.join(root, 'bin', windows ? `${name}.cmd` : name))).filter((f) => f !== null).map(fold));
  const isAbsolute = (windows ? path.win32 : path).isAbsolute;
  // On Windows the first hit of any of PATHEXT's, in its order (the env's own when set), in the first folder that has one;
  // .PS1 is always among them.
  const given = windows && typeof env.PATHEXT === 'string' ? env.PATHEXT.split(';').map((e) => e.trim().toUpperCase()).filter((e) => /^\.[A-Z0-9]+$/.test(e)) : [];
  const kinds = windows ? [...new Set([...(given.length > 0 ? given : ['.COM', '.EXE', '.BAT', '.CMD']), '.PS1'])] : [''];
  for (const dir of env.PATH.split(windows ? ';' : ':')) {
    if (dir === '' || !isAbsolute(dir)) continue;
    for (const kind of kinds) {
      // Windows matches an extension in any case; a case-sensitive file system (the tests' Linux runs) needs both spellings.
      for (const spelling of new Set([kind, kind.toLowerCase()])) {
        const found = real(path.join(dir, `${name}${spelling}`));
        if (found !== null) return mine.has(fold(found));
      }
    }
  }
  return false;
}

// The words after the script when `command` is `node [--no-use-system-ca] <pluginRoot>/<script> …`, or the script's
// launcher by its bare name, with no shell syntax but one trailing QUIET, and the script in a real plugin root; null
// for anything else.
export function scriptArguments(command, pluginRoots, platform, script, env = process.env, { launcher = false } = {}) {
  if (typeof command !== 'string') return null;
  const windows = platform === 'win32';
  const bare = command.replace(windows ? QUIET_WINDOWS : QUIET, '');
  if (CONTROL.test(bare) || ODD_SPACE.test(bare)) return null;
  const parts = words(bare, windows);
  // A launcher (scripts/lib/launchers.js) by its bare name, with no `node` and no path: only when the caller asks for it
  // (`launcher`; the stop guard never does, as a launcher session's shell state can't be trusted under STOP), in a session that
  // runs scripts by launcher, and only when the name is found on the PATH in this plugin's own bin/ folder.
  if (launcher && parts && parts.length >= 1 && LAUNCHERS[parts[0]] === script && LAUNCHER_COMMAND.test(bare) && ownLauncher(parts[0], pluginRoots, platform, env)) return parts.slice(1);
  if (!parts || parts.length < 2 || parts[0] !== 'node') return null;
  if (parts[1] === NO_SYSTEM_CA) parts.splice(1, 1);
  if (parts.length < 2) return null;
  const fold = (p) => {
    const slashed = windows ? p.replaceAll('\\', '/') : p;
    return windows || platform === 'darwin' ? slashed.toLowerCase() : slashed;
  };
  return pluginRoots.some((root) => fold(parts[1]) === fold(`${root}/${script}`)) ? parts.slice(2) : null;
}

// The runbook's one command with a step: `node <pluginRoot>/scripts/runbook/runbook.js <step> …`.
export function isRunbook(command, pluginRoots, platform) {
  const args = scriptArguments(command, pluginRoots, platform, 'scripts/runbook/runbook.js');
  return args !== null && args.length > 0;
}

// A feature session's two commands that only read and report: `answer <questionId>` and
// `report`. `ask` and `open-pr` write, so they stay refused.
function isFeatureRead(command, pluginRoots, platform) {
  const args = scriptArguments(command, pluginRoots, platform, 'scripts/feature/cli.js');
  if (args === null) return false;
  return (args.length === 1 && args[0] === 'report') || (args.length === 2 && args[0] === 'answer' && QUESTION_ID.test(args[1]));
}

// The front desk's commands that only read (scripts/frontdesk/cli.js), by their exact words:
// `cards`, `decision list`, `decision show <n>`, `similar`, `similar <the request's words>` (see REQUEST), `again <n>`, `views <name>`,
// `explain <term>` (one to four words of letters and digits, a word's parts joined by hyphens),
// `preview <pull request>` and `show <work id>`. `cards` and `again` record which cards they handed out, and under STOP
// the helper refuses that write, so the cards are still given. Either may carry one `--here`, which only marks the cards it
// gives to be asked in this chat (here.json): on an agent whose hooks only read, that is how the Lift STOP card is shown.
// `pull-cards` lifts held-back cards, so it stays refused with or without `--here`. `card` and `record` write, so they
// stay refused, as does every other form. The lineage hold lets the same forms through (ruling F70).
const VIEW_NAMES = ['rulebook', 'waiting', 'ideas', 'glossary', 'settings', 'levels', 'work', 'survey'];
const COUNT = /^[1-9][0-9]{0,8}$/;
const TERM = /^[\p{L}\p{N}]+(?:[ -][\p{L}\p{N}]+)*$/u;
// A request's words for `similar`, quoted or not: they start with a letter or digit and hold only
// letters, digits, spaces and plain punctuation, nothing a shell would expand or read as a comment.
const REQUEST = /^[\p{L}\p{N}][\p{L}\p{N} ,.:'’"!?\/@%+=-]*$/u;
// On an agent whose hooks only read, a front-desk command names the chat's own session (`--session <id>`, checked by the write guard),
// so one such flag, anywhere among the arguments, is taken out before the words are read.
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
function withoutSessionFlag(args) {
  const left = [];
  let seen = false;
  for (let i = 0; i < args.length; i += 1) {
    const flag = /^--session(?:=(.*))?$/.exec(args[i]);
    if (flag === null) { left.push(args[i]); continue; }
    const id = flag[1] ?? args[i += 1];
    if (seen || typeof id !== 'string' || !SESSION_ID.test(id)) return null;
    seen = true;
  }
  return left;
}
export function isFrontDeskRead(command, pluginRoots, platform) {
  const given = scriptArguments(command, pluginRoots, platform, 'scripts/frontdesk/cli.js');
  const args = given === null ? null : withoutSessionFlag(given);
  if (args === null || args.length === 0) return false;
  const here = args.filter((a) => a === '--here').length;
  if (here > 1) return false;
  const [name, ...rest] = args.filter((a) => a !== '--here');
  if (here === 1 && name !== 'cards' && name !== 'again') return false;
  if (name === 'cards') return rest.length === 0;
  if (name === 'similar') return rest.length === 0 || REQUEST.test(rest.join(' '));
  if (name === 'again' || name === 'preview') return rest.length === 1 && COUNT.test(rest[0]);
  if (name === 'show') return rest.length === 1 && /^[a-z0-9-]{1,40}$/.test(rest[0]);
  if (name === 'views') return rest.length === 1 && VIEW_NAMES.includes(rest[0]);
  if (name === 'decision') return (rest.length === 1 && rest[0] === 'list') || (rest.length === 2 && rest[0] === 'show' && COUNT.test(rest[1]));
  if (name === 'explain') {
    const term = rest.join(' ');
    return rest.length > 0 && TERM.test(term) && term.split(' ').length <= 4;
  }
  return false;
}

// Setup's commands that only read (scripts/setup/cli.js), by their exact words: `status`,
// `plan <step>`, `wait <step>`, which asks that plan again while it waits, and `resume`, which asks
// for the status and then the plan of the first step neither done nor running, and so reads no more
// than those two. The helper answers both under STOP, changing nothing
// a step lists: `plan` writes only setup's own records, including a step settled on answers the
// director already gave (ruling R52). `health`, followed by up to MOST_TRIAL_LINES lines each as
// the safety trials print them (scripts/lib/trial-lines.js), reads step 10's board (ruling R41); under
// STOP the helper neither starts anything nor removes anything for it. `uninstall plan` and
// `uninstall status` read what uninstall would put back and where it stands (ruling R90). `plan 0`,
// `choices` and `change <key>` read the one card, the choices and a choice's card (design section
// 15.1), writing only setup's own records as `plan` does. `apply`
// and `uninstall apply` change what their cards list, so they stay refused (ruling R91: uninstall
// has no exception of its own, and its card says to lift STOP first), as does every other form.
const SETUP_STEP = new RegExp(`^(?:${Object.keys(SETUP_TITLES).join('|')})$`);
function isSetupRead(command, pluginRoots, platform) {
  const args = scriptArguments(command, pluginRoots, platform, 'scripts/setup/cli.js');
  if (args === null) return false;
  if (args[0] === 'health') return args.length - 1 <= MOST_TRIAL_LINES && args.slice(1).every((l) => parseTrialLine(l) !== null);
  if (args[0] === 'uninstall') return args.length === 2 && ['plan', 'status'].includes(args[1]);
  if (args.length === 2 && args[0] === 'plan' && args[1] === '0') return true;
  if (args.length === 2 && args[0] === 'change') return CHOICE_KEY.test(args[1]);
  return (args.length === 1 && ['status', 'resume', 'choices'].includes(args[0])) || (args.length === 2 && ['plan', 'wait'].includes(args[0]) && SETUP_STEP.test(args[1]));
}

// The update command's forms (scripts/update/cli.js), by their exact words: `plan`, `plan <tag>`, `apply <hash>` (the plan's
// full SHA-256), `status`, `wait` and `answer <card> <label>` (a card the update named and one of the labels its cards have). The lineage
// hold lets exactly these through, since an update is often the way out of a broken install (update design, section 15). Under
// STOP the helper refuses `apply`, and this guard lets none of them through. `bootstrap` is not among them: the director pastes it into
// their own Terminal, so an agent session never runs it, and every hook refuses it.
const UPDATE_TAG = /^v\d+\.\d+\.\d+(?:-[A-Za-z0-9][A-Za-z0-9.-]{0,40})?$/;
const UPDATE_CARD = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const UPDATE_ANSWERS = Object.freeze(['Not now', 'Approve', 'Stop it', 'Leave it', 'Wait longer']);
export function isUpdateCommand(command, pluginRoots, platform) {
  const args = scriptArguments(command, pluginRoots, platform, 'scripts/update/cli.js');
  if (args === null) return false;
  const [form, ...rest] = args;
  if (form === 'plan') return rest.length === 0 || (rest.length === 1 && UPDATE_TAG.test(rest[0]));
  if (form === 'apply') return rest.length === 1 && /^[0-9a-f]{64}$/.test(rest[0]);
  if (form === 'status' || form === 'wait') return rest.length === 0;
  if (form === 'answer') return rest.length === 2 && UPDATE_CARD.test(rest[0]) && UPDATE_ANSWERS.includes(rest[1]);
  return false;
}

// A wake file as the foreman is told it: one word naming a .json file, never a flag.
const WAKE_FILE = /^[^-].*\.json$/;

// The foreman's two commands that read a wake and record it done: `read <file>`
// and `done <file> --acted|--idle`, so a wake under way when STOP lands can
// still be read and closed. `measures` and every `act.js` command stay refused.
function isWakeRead(command, pluginRoots, platform) {
  const args = scriptArguments(command, pluginRoots, platform, 'scripts/foreman/wake.js');
  if (args === null || !WAKE_FILE.test(args[1] ?? '')) return false;
  return (args.length === 2 && args[0] === 'read') || (args.length === 3 && args[0] === 'done' && ['--acted', '--idle'].includes(args[2]));
}

// sandbox.enabled as the worktree's settings leave it: the local file wins when it
// sets the key. Anything missing or unreadable reads as not on.
function sandboxOn(cwd) {
  const root = worktreeRoot(cwd);
  if (root === null) return false;
  const read = (name) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(root, '.claude', name), 'utf8'))?.sandbox?.enabled;
    } catch {
      return undefined;
    }
  };
  return (read('settings.local.json') ?? read('settings.json')) === true;
}

// The folders a plugin command may be run from (kit.js, shared with the session start).
export { pluginRoots };

// The tools that only read, halt or notify come from `deps` (readTools, haltTools, notifyTools), so a hook entry
// for an agent whose tools keep names of their own can add them; they default to Claude Code's.
//
// On an agent whose hooks only read (`writeVia: 'helper'`, or `bypass: false`), the bypass marker is neither
// written nor cleared. `helperUp: false` says the helper isn't answering there (ruling P5-22): everything STOP
// holds is held, with NO_HELPER_STOP, since nothing a write needs can reach the helper.
//
// A step the build engine started (WHEELHOUSE_ENGINE_RUN in `env`, which the adapter sets for every engine command and
// its steps inherit) is never marked: the engine may start its steps in bypass mode, behind the guards, and a marker
// would make the helper refuse every push and merge on the computer for as long as it stood. Such a call clears the
// session's marker as a call in another mode does. STOP holds there as anywhere.
// The session's end gives up the First Mate's seat when this session holds it. Never throws.
// In a project, every call and the session's end keep the home's last-session time (scripts/lib/standard-env.js), at most
// once in five minutes between calls.
function releaseAtEnd(project, session) {
  try {
    if (typeof project === 'string' && typeof session === 'string') releaseSeat(project, session);
  } catch { /* nothing to give up */ }
}

export async function decide(input, {
  dir, projectOf: find = projectOf, pluginRoot = PLUGIN_ROOT, self = SELF, platform = process.platform,
  readTools = READ_TOOLS, haltTools = HALT_TOOLS, notifyTools = NOTIFY_TOOLS, bypass = true, writeVia = 'self', helperUp, env = process.env,
} = {}) {
  // A why session is read-only: every tool but reading and searching is refused, wherever it runs. This hook's matcher is every
  // tool, so a tool the tool guard's matcher doesn't name (a task, an agent, the web, a skill) is refused here.
  if (isWhy(env)) {
    if (input.hook_event_name === 'SessionEnd') return undefined;
    return WHY_TOOLS.includes(input.tool_name) ? undefined : answer.deny(`A why session only explains: it reads and searches, and ${input.tool_name} is not one of those. Say what you found instead.`);
  }
  const cwd = input.cwd;
  const found = find(cwd, { dir });
  const byPath = found ? false : registeredByPath(cwd);
  const inProject = Boolean(found) || byPath === true || (byPath === false && beingSetUp(cwd) !== null);
  const sessionEnd = input.hook_event_name === 'SessionEnd';
  if (sessionEnd) releaseAtEnd(found?.project, input.session_id);
  // A session of the home is running, or has just ended: a throwaway home's processes stop an hour after the last one.
  if (inProject) {
    try { touchLastSession(wheelhouseHome(), sessionEnd ? { gapMs: 0 } : {}); } catch { /* the watcher carries on as it was */ }
  }
  if (inProject && bypass !== false && writeVia === 'self') {
    if (sessionEnd) {
      clearBypass(input.session_id);
      return undefined;
    }
    if (input.permission_mode === 'bypassPermissions' && env?.WHEELHOUSE_ENGINE_RUN !== '1') markBypass(input.session_id);
    else clearBypass(input.session_id);
  }
  if (sessionEnd) return undefined;
  if ((input.tool_name === 'Bash' || input.tool_name === 'PowerShell') && (found?.locked || lockedByPath(cwd, { dir })) && !sandboxOn(cwd)) return answer.deny(SANDBOX_NEEDED);
  const stopped = stopState().on;
  if (!stopped && helperUp !== false) return undefined;
  // A folder that cannot be placed is held, not waved through.
  if (!inProject && byPath !== null) return undefined;
  if (readTools.includes(input.tool_name) || haltTools.includes(input.tool_name) || notifyTools.includes(input.tool_name)) return undefined;
  // A launcher session's shell may carry a function, alias or PATH the guards can't see, so under STOP none of its commands runs.
  if (stopped && env?.[LAUNCHER_SESSION] === '1') return answer.deny(LAUNCHER_STOPPED);
  if (input.tool_name === 'Bash') {
    const roots = pluginRoots(dir, self, pluginRoot);
    const command = input.tool_input?.command;
    if (isRunbook(command, roots, platform) || isFeatureRead(command, roots, platform) || isWakeRead(command, roots, platform)
      || isFrontDeskRead(command, roots, platform) || isSetupRead(command, roots, platform)) return undefined;
  }
  return answer.deny(stopped ? DENIED : NO_HELPER_STOP);
}

if (startedAsScript(import.meta.url)) {
  // One script serves two events, and a failure answers differently on each, so
  // the event is read first and the input handed on.
  let text = '';
  let event = 'PreToolUse';
  try {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    text = Buffer.concat(chunks).toString('utf8');
    if (JSON.parse(text)?.hook_event_name === 'SessionEnd') event = 'SessionEnd';
  } catch {
    // Unreadable input is treated as a tool call, so it is refused.
  }
  await runAndExit(decide, { failClosed: true, event }, { stdin: Readable.from([text]) });
}
