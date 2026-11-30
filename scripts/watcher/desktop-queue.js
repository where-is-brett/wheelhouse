// scripts/watcher/desktop-queue.js
// The wake file of the Desktop route (builders and settings design, section 7.2). On the Desktop route the watcher starts no
// process: it queues what needs a session here, and the foreman's Desktop session takes it (scripts/foreman/wait-wake.js).
// One JSON file per wake in `projects/<p>/watcher/desktop-queue/`, apart from the bundle folder `watcher/wakes/`, which keeps
// holding what a session reads. A wake holds a kind, a piece's slug, the bundle file's path and a time: no free text, so a
// builder's prompt is built by the foreman's own script from the record, never from here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SLUG } from '../lib/build-loop.js';
import { stateDir } from '../lib/paths.js';

// The watcher's folder, as the waker names it (projects/<p>/watcher); not imported from there, which imports this.
const watcherDir = (project) => path.join(path.dirname(stateDir(project)), 'watcher');

export const KINDS = Object.freeze(['foreman', 'feature-start', 'feature-wake']);
const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;
const FILE = /^wake-(\d{13})-[0-9a-f]{12}\.json$/;

export const queueDir = (project) => path.join(watcherDir(project), 'desktop-queue');
const bundleDir = (project) => path.join(watcherDir(project), 'wakes');

const inside = (dir, file) => {
  const rel = path.relative(dir, path.resolve(file));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel) && !rel.includes(path.sep);
};

// A plain file (not a link, not a folder) inside `dir`.
const plainInside = (dir, file) => {
  if (!inside(dir, file)) return false;
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
};

// Whether a wake's fields are ones queueWake accepts: the same checks, made again when it is read, so a file put in the queue
// by anything else is passed by.
const wakeOk = (project, { kind, work, file, sessionId }) => KINDS.includes(kind)
  && (kind === 'foreman' ? work === undefined : typeof work === 'string' && SLUG.test(work))
  && typeof file === 'string' && plainInside(bundleDir(project), file)
  && (sessionId === undefined || (typeof sessionId === 'string' && SESSION_ID.test(sessionId)));

// A queue file's wake, or null for anything that isn't a whole wake this module wrote. A link is not followed.
function readWake(project, file) {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const wake = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (wake === null || typeof wake !== 'object' || Array.isArray(wake) || !wakeOk(project, wake)) return null;
    if (typeof wake.at !== 'string' || Number.isNaN(Date.parse(wake.at))) return null;
    return wake;
  } catch {
    return null;
  }
}

const sameTarget = (a, b) => a.kind === b.kind && a.work === b.work;

// Queues one wake and gives its path. Refused: a kind that isn't one of the three, a `work` that isn't a slug (a foreman wake
// has none, a piece's wake needs one), a bundle file outside `watcher/wakes/`, a session id that isn't one. A wake for a piece
// with one waiting replaces it. Written to a temporary name and renamed, so no reader sees half of it.
export function queueWake(project, { kind, work, file, sessionId, now = () => new Date() } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`A queued wake is one of ${KINDS.join(', ')}`);
  if (kind === 'foreman' ? work !== undefined : !(typeof work === 'string' && SLUG.test(work))) {
    throw new Error(kind === 'foreman' ? 'A foreman wake names no piece' : 'A work id is lower-case letters, digits and hyphens');
  }
  if (typeof file !== 'string' || !plainInside(bundleDir(project), file)) throw new Error("A queued wake's file must be in the watcher's wakes folder");
  if (sessionId !== undefined && !(typeof sessionId === 'string' && SESSION_ID.test(sessionId))) throw new Error('A session id is letters, digits, hyphens and underscores');
  const dir = queueDir(project);
  fs.mkdirSync(dir, { recursive: true });
  const at = now();
  const wake = { kind, ...(work === undefined ? {} : { work }), file: path.resolve(file), ...(sessionId === undefined ? {} : { sessionId }), at: at.toISOString() };
  const name = `wake-${String(at.getTime()).padStart(13, '0')}-${crypto.randomBytes(6).toString('hex')}.json`;
  const target = path.join(dir, name);
  const temp = path.join(dir, `.${name}.tmp`);
  try {
    fs.writeFileSync(temp, `${JSON.stringify(wake)}\n`, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, target);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  // Older waiting wakes for the same piece (or the foreman) are replaced by this one.
  for (const old of takeWakes(project)) {
    if (old.path !== target && sameTarget(old, wake)) fs.rmSync(old.path, { force: true });
  }
  return target;
}

// Every waiting wake, oldest first, each with its `path`. A file that isn't a whole wake is left alone and not returned.
export function takeWakes(project) {
  let names;
  try {
    names = fs.readdirSync(queueDir(project));
  } catch {
    return [];
  }
  const out = [];
  for (const name of names.filter((n) => FILE.test(n)).sort()) {
    const file = path.join(queueDir(project), name);
    const wake = readWake(project, file);
    if (wake !== null) out.push({ ...wake, path: file });
  }
  return out;
}

// --- Claims ---
// Two takers can meet at one wake: the foreman's session, and the watcher moving a route back to the background. A claim moves
// the file out of the queue by a rename, which only one taker wins, so a wake is handled once. A claim not finished or released
// within CLAIM_STALE_MS (its taker ended) goes back to the queue at the next claim, or while the foreman waits, so none is lost.
export const CLAIM_STALE_MS = 10 * 60 * 1000;
const CLAIMED = /^(\d{13})~(wake-\d{13}-[0-9a-f]{12}\.json)$/;
export const claimedDir = (project) => path.join(queueDir(project), 'claimed');

// Gives claims older than CLAIM_STALE_MS back to the queue, apart from those named in `keep`: wakes the taker is still handling.
export function restoreStale(project, { now = () => new Date(), keep = [] } = {}) {
  const nowMs = now().getTime();
  const kept = new Set((Array.isArray(keep) ? keep : []).filter((p) => typeof p === 'string').map((p) => path.basename(p)));
  let names;
  try {
    names = fs.readdirSync(claimedDir(project));
  } catch {
    return;
  }
  for (const name of names) {
    const m = CLAIMED.exec(name);
    if (m === null || kept.has(name) || nowMs - Number(m[1]) < CLAIM_STALE_MS) continue;
    try {
      fs.renameSync(path.join(claimedDir(project), name), path.join(queueDir(project), m[2]));
    } catch { /* gone, or a newer wake holds the name */ }
  }
}

// Takes every waiting wake, oldest first, for this taker alone: each with its `path` in the claims folder. A wake another
// taker claimed first is not returned. Finish with dropWakes (handled) or releaseWakes (not handled). `keep` names this taker's
// own claims still being handled, which are not given back however old.
export function claimWakes(project, { now = () => new Date(), keep = [] } = {}) {
  restoreStale(project, { now, keep });
  const out = [];
  const stamp = String(now().getTime()).padStart(13, '0');
  for (const wake of takeWakes(project)) {
    const target = path.join(claimedDir(project), `${stamp}~${path.basename(wake.path)}`);
    try {
      fs.mkdirSync(claimedDir(project), { recursive: true });
      fs.renameSync(wake.path, target);
    } catch {
      continue; // another taker's rename won
    }
    out.push({ ...wake, path: target });
  }
  return out;
}

// Gives claimed wakes back to the queue. A wake for the same piece that arrived meanwhile is newer, so the released one is dropped.
export function releaseWakes(project, paths) {
  const waiting = takeWakes(project);
  for (const p of Array.isArray(paths) ? paths : []) {
    if (typeof p !== 'string' || !inside(claimedDir(project), p)) continue;
    const m = CLAIMED.exec(path.basename(p));
    if (m === null) continue;
    const wake = readWake(project, p);
    if (wake === null || waiting.some((w) => sameTarget(w, wake))) {
      fs.rmSync(p, { force: true });
      continue;
    }
    try {
      fs.renameSync(p, path.join(queueDir(project), m[2]));
    } catch { /* gone */ }
  }
}

// Removes the named wakes once they are handled, whether still in the queue or claimed. A path outside either folder is ignored.
export function dropWakes(project, paths) {
  for (const p of Array.isArray(paths) ? paths : []) {
    if (typeof p !== 'string') continue;
    const base = path.basename(p);
    if ((FILE.test(base) && inside(queueDir(project), p)) || (CLAIMED.test(base) && inside(claimedDir(project), p))) fs.rmSync(p, { force: true });
  }
}

// When the oldest waiting wake was queued (an ISO time), or null when none waits.
export function oldestWaiting(project) {
  const wakes = takeWakes(project);
  return wakes.length === 0 ? null : wakes.map((w) => w.at).sort()[0];
}

// When the newest claim was taken (epoch ms), or null when none is held: a taker still handling wakes it claimed.
export function newestClaim(project) {
  let names;
  try {
    names = fs.readdirSync(claimedDir(project));
  } catch {
    return null;
  }
  const times = names.map((n) => CLAIMED.exec(n)).filter((m) => m !== null).map((m) => Number(m[1]));
  return times.length === 0 ? null : Math.max(...times);
}
