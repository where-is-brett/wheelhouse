// probes/98-desktop-start-b/prepare.js
// Check 98: prepares the scratch project for the option B probe (builders start on a typed "go"). Run it as
//   node probes/98-desktop-start-b/prepare.js [folder]      (default: ~/.wheelhouse-trials/desktop-start-b)
// It makes a git project with one commit, the probe chat's CLAUDE.md and PROBE.md, a SessionStart hook that records each
// run, the helper in .probe-kit/, and two linked worktrees, .claude/worktrees/probe-a and probe-b. Running it again brings
// the files up to date and leaves what is there. It writes nothing outside the folder, and refuses a folder that isn't
// its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WORKTREES = Object.freeze(['probe-a', 'probe-b']);
// The file that marks a folder as this probe's own scratch project.
const MARK = path.join('.probe-kit', 'report.cjs');

export const defaultScratch = (homedir = os.homedir()) => path.join(homedir, '.wheelhouse-trials', 'desktop-start-b');
export const worktreePath = (root, name) => path.join(root, '.claude', 'worktrees', name);
// Where the probe chat's result lands: beside the scratch folder, named after it.
export const resultPath = (root) => path.join(path.dirname(root), `${path.basename(root)}-result.md`);

// Whether `target` is `root` itself or under it, by the path as written.
export function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Why `root` can't be this probe's scratch folder, or null when it can. It must be absolute, not the home folder, the
// filesystem's root or a folder above either, not inside another git project, and, when it already holds files, ours.
export function refusal(root, { homedir = os.homedir() } = {}) {
  if (!path.isAbsolute(root)) return `Not an absolute path: ${root}`;
  const resolved = path.resolve(root);
  if (resolved === path.parse(resolved).root) return 'Refused: the filesystem root';
  if (isInside(resolved, homedir)) return `Refused: ${resolved} is the home folder or above it`;
  let probe = path.dirname(resolved);
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  const outer = gitOut(probe, 'rev-parse', '--show-toplevel');
  if (outer !== null && !isInside(resolved, fs.realpathSync(outer))) return `Refused: ${resolved} is inside the git project ${outer}`;
  if (fs.existsSync(resolved)) {
    if (!fs.statSync(resolved).isDirectory()) return `Refused: ${resolved} is not a folder`;
    if (fs.readdirSync(resolved).length > 0 && !fs.existsSync(path.join(resolved, MARK))) return `Refused: ${resolved} holds files that aren't this probe's`;
  }
  return null;
}

function gitOut(cwd, ...args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export const CLAUDE_MD = `<!-- CLAUDE.md -->
# Probe scratch project

This folder is a scratch project for one probe of Claude Desktop. Nothing here is real work.

- **When the director types go** (that word alone, any case), follow \`PROBE.md\` in this folder exactly, from the top. Don't start anything before that. If the director says anything else first, answer in one line: "Type go to start the probe."
- **A session whose prompt begins "Probe session"** was started by the probe: follow its prompt only, not this file or \`PROBE.md\`.
`;

export function settings() {
  return {
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.probe-kit/hook.cjs"' }] }] },
    permissions: {
      allow: ['Bash(node .probe-kit/report.cjs:*)', 'Bash(git -C:*)', 'Bash(sleep 20)', 'Read', 'Edit(/.probe/**)', 'Write(/.probe/**)'],
    },
  };
}

// PROBE.md with the folder's own paths in place of the placeholders.
export function probeMd(root, template = fs.readFileSync(path.join(HERE, 'PROBE.md'), 'utf8')) {
  return template
    .replaceAll('{{SCRATCH}}', root)
    .replaceAll('{{PROBE_A}}', worktreePath(root, 'probe-a'))
    .replaceAll('{{PROBE_B}}', worktreePath(root, 'probe-b'))
    .replaceAll('{{RESULT}}', resultPath(root));
}

// Every file the scratch project holds, by its path in the project.
export function files(root) {
  return {
    'CLAUDE.md': CLAUDE_MD,
    'PROBE.md': probeMd(root),
    'README.md': '<!-- README.md -->\n# Probe scratch project\n\nMade by `probes/98-desktop-start-b/prepare.js` in the Wheelhouse repository.\n',
    '.gitignore': '# .gitignore\n.probe/\n.claude/worktrees/\n.claude/settings.local.json\n',
    '.claude/settings.json': `${JSON.stringify(settings(), null, 2)}\n`,
    '.probe-kit/hook.cjs': fs.readFileSync(path.join(HERE, 'kit', 'hook.cjs'), 'utf8'),
    '.probe-kit/report.cjs': fs.readFileSync(path.join(HERE, 'kit', 'report.cjs'), 'utf8'),
  };
}

// Writes `content` at `rel` under `root`, refusing any path that leaves it, by the path or by a link on the way.
function writeInside(realRoot, rel, content) {
  const target = path.resolve(realRoot, rel);
  if (!isInside(realRoot, target)) throw new Error(`Refused: ${rel} is outside ${realRoot}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!isInside(realRoot, fs.realpathSync(path.dirname(target)))) throw new Error(`Refused: ${rel} leads outside ${realRoot}`);
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error(`Refused: ${rel} is a link`);
  if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content) return false;
  fs.writeFileSync(target, content);
  return true;
}

// Worktrees git has registered for the project, by their real paths.
function registeredWorktrees(root) {
  const out = gitOut(root, 'worktree', 'list', '--porcelain') ?? '';
  return out.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => fs.realpathSync(l.slice('worktree '.length)));
}

export function prepare(root, { homedir = os.homedir() } = {}) {
  const why = refusal(root, { homedir });
  if (why) throw new Error(why);
  fs.mkdirSync(root, { recursive: true });
  const real = fs.realpathSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: real, stdio: 'ignore' });
  const commit = ['-c', 'user.name=probe', '-c', 'user.email=probe@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m'];
  const fresh = !fs.existsSync(path.join(real, '.git'));
  if (fresh) git('init', '-q', '-b', 'main');
  const changed = Object.entries(files(real)).filter(([rel, content]) => writeInside(real, rel, content)).map(([rel]) => rel);
  if (gitOut(real, 'status', '--porcelain')) {
    git('add', '-A');
    git(...commit, fresh ? 'Probe scratch project' : 'Probe scratch project: files brought up to date');
  }
  const registered = registeredWorktrees(real);
  const worktrees = {};
  for (const name of WORKTREES) {
    const wt = worktreePath(real, name);
    if (fs.existsSync(wt)) {
      if (!registered.includes(fs.realpathSync(wt))) throw new Error(`Refused: ${wt} is there but isn't one of the project's worktrees`);
      execFileSync('git', ['merge', '-q', '--ff-only', 'main'], { cwd: wt, stdio: 'ignore' });
      worktrees[name] = 'kept';
    } else {
      const branchThere = gitOut(real, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`) !== null;
      git('worktree', 'add', '-q', ...(branchThere ? [wt, name] : ['-b', name, wt, 'main']));
      if (branchThere) execFileSync('git', ['merge', '-q', '--ff-only', 'main'], { cwd: wt, stdio: 'ignore' });
      worktrees[name] = 'made';
    }
  }
  return { root: real, changed, worktrees, result: resultPath(real) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const out = prepare(path.resolve(process.argv[2] ?? defaultScratch()));
    console.log(`scratch project ready: ${out.root}`);
    for (const name of WORKTREES) console.log(`  ${name}: ${worktreePath(out.root, name)} (${out.worktrees[name]})`);
    console.log(`  result goes to: ${out.result}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
