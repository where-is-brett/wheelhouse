// probes/98-desktop-start-b/kit/report.cjs
// The probe's helper in the scratch project (copied to .probe-kit/report.cjs). Everything it writes goes under .probe/ in the
// scratch project's main folder, found from git, so a session in a worktree writes to the same place.
//   node .probe-kit/report.cjs report <name> --skills yes|no --hook-context yes|no   a started session records what it sees
//   node .probe-kit/report.cjs wait <name>... [--timeout <seconds>]                   wait for those reports (at most 110 s)
//   node .probe-kit/report.cjs summary                                                every report and hook run, as JSON
//   node .probe-kit/report.cjs scan <title>                                           Desktop's own record of a session by title
//   node .probe-kit/report.cjs publish                                                copy .probe/result.md beside the scratch folder
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

function git(cwd, ...args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

// The scratch project's main folder: the parent of the shared git folder.
function mainFolder(cwd = process.cwd()) {
  const common = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (!common) throw new Error(`Not in the scratch project: ${cwd}`);
  return path.dirname(common);
}

const probeDir = (main) => path.join(main, '.probe');
const reportsDir = (main) => path.join(probeDir(main), 'reports');

function hookRuns(main) {
  try {
    return fs.readFileSync(path.join(probeDir(main), 'hook-runs.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
};

function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function selfReport(name, args, { cwd = process.cwd(), env = process.env } = {}) {
  const here = real(cwd);
  const main = mainFolder(here);
  const gitDir = git(here, 'rev-parse', '--path-format=absolute', '--git-dir');
  const common = git(here, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return {
    name,
    cwd: here,
    gitRoot: git(here, 'rev-parse', '--show-toplevel'),
    branch: git(here, 'rev-parse', '--abbrev-ref', 'HEAD'),
    inWorktree: gitDir !== null && common !== null && gitDir !== common,
    entrypoint: env.CLAUDE_CODE_ENTRYPOINT ?? null,
    pluginRoot: env.CLAUDE_PLUGIN_ROOT ?? null,
    wheelhouseSkillsListed: flag(args, '--skills') ?? 'not said',
    hookContextSeen: flag(args, '--hook-context') ?? 'not said',
    hookRunsInThisFolder: hookRuns(main).filter((r) => real(r.cwd) === here).length,
    at: new Date().toISOString(),
    main,
  };
}

function waitFor(main, names, timeoutSeconds) {
  const until = Date.now() + Math.min(Math.max(timeoutSeconds, 1), 110) * 1000;
  const have = () => names.filter((n) => fs.existsSync(path.join(reportsDir(main), `${n}.json`)));
  while (have().length < names.length && Date.now() < until) execFileSync('sleep', ['2']);
  const present = have();
  return { present, missing: names.filter((n) => !present.includes(n)) };
}

function summary(main) {
  const reports = {};
  let files = [];
  try {
    files = fs.readdirSync(reportsDir(main)).filter((f) => f.endsWith('.json'));
  } catch {
    // none yet
  }
  for (const f of files) reports[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(reportsDir(main), f), 'utf8'));
  return { reports, hookRuns: hookRuns(main) };
}

// Desktop keeps a JSON record per session; a started one holds spawnedFrom and startChain (check 97).
function* jsonFiles(root, depth = 5) {
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory() && depth > 0 && !/^(Cache|Code Cache|GPUCache|node_modules|Crashpad|IndexedDB|blob_storage)/.test(entry.name)) yield* jsonFiles(full, depth - 1);
    else if (entry.isFile() && entry.name.endsWith('.json')) yield full;
  }
}

function scan(title, root = path.join(os.homedir(), 'Library', 'Application Support', 'Claude')) {
  const found = [];
  for (const file of jsonFiles(root)) {
    let data;
    try {
      const stat = fs.statSync(file);
      if (stat.size > 5_000_000) continue;
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    for (const record of Array.isArray(data) ? data : [data]) {
      if (record === null || typeof record !== 'object' || !Object.values(record).includes(title)) continue;
      const keep = {};
      for (const [key, value] of Object.entries(record)) if (/parent|spawn|origin|chain|cwd|worktree|session.?id|^id$/i.test(key)) keep[key] = value;
      found.push({ file, record: keep });
    }
  }
  return found;
}

function main(argv) {
  const [command, ...args] = argv;
  const here = process.cwd();
  if (command === 'report') {
    const name = args[0];
    if (!NAME.test(name ?? '')) throw new Error('usage: report <name> --skills yes|no --hook-context yes|no');
    const report = selfReport(name, args.slice(1));
    fs.mkdirSync(reportsDir(report.main), { recursive: true });
    fs.writeFileSync(path.join(reportsDir(report.main), `${name}.json`), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report));
  } else if (command === 'wait') {
    const timeout = Number(flag(args, '--timeout') ?? 110);
    const names = args.filter((a, i) => a !== '--timeout' && args[i - 1] !== '--timeout');
    if (!names.length || !names.every((n) => NAME.test(n))) throw new Error('usage: wait <name>... [--timeout <seconds>]');
    console.log(JSON.stringify(waitFor(mainFolder(here), names, timeout)));
  } else if (command === 'summary') {
    console.log(JSON.stringify(summary(mainFolder(here)), null, 2));
  } else if (command === 'scan') {
    if (!args[0]) throw new Error('usage: scan <title>');
    console.log(JSON.stringify(scan(args[0], args[1]), null, 2));
  } else if (command === 'publish') {
    const main = mainFolder(here);
    const from = path.join(probeDir(main), 'result.md');
    const to = path.join(path.dirname(main), `${path.basename(main)}-result.md`);
    fs.copyFileSync(from, to);
    console.log(`result written: ${to}`);
  } else {
    console.error('usage: report|wait|summary|scan|publish');
    process.exitCode = 2;
  }
}

module.exports = { mainFolder, selfReport, waitFor, summary, scan };

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
