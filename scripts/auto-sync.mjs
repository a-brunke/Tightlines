// Hands-free trip sync: discover new trip files in the public Drive folder,
// merge them into the shared feed, and push. Safe to run on any schedule -
// it exits quietly when there's nothing new.
//
//   node scripts/auto-sync.mjs             # fetch, merge, commit, push
//   node scripts/auto-sync.mjs --dry-run   # show what it would fetch, change nothing
//   node scripts/auto-sync.mjs --no-push   # merge and commit locally, don't push
//
// Exits non-zero when something actually went wrong (folder unreadable, a file
// failed to download, push rejected) so a scheduled run goes red instead of
// looking like a quiet "nothing new".
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';

const FOLDER_ID = process.env.TIGHTLINES_FOLDER_ID || '1t3GAb_y5RgFjpsNGNIqx9SBo3HQD928v';
const STATE_FILE = '.sync-state.json';
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
process.chdir(ROOT);

const flags = new Set(process.argv.slice(2));
const DRY_RUN = flags.has('--dry-run');
const PUSH = !flags.has('--no-push') && !DRY_RUN;

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// state.done is only a bandwidth cache: merge-trip.mjs dedupes by catch id, so
// re-reading a known file is harmless. Never let a missing state file be the
// reason a catch goes missing.
let state = { done: [] };
if (fs.existsSync(STATE_FILE)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (Array.isArray(parsed?.done)) state = parsed;
  } catch {
    console.warn('auto-sync: unreadable .sync-state.json, treating every file as new');
  }
}

// ---- list the folder ----
const listUrl = `https://drive.google.com/embeddedfolderview?id=${FOLDER_ID}`;
let html;
try {
  const res = await fetch(listUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  html = await res.text();
} catch (err) {
  console.error(`auto-sync: could not read the Drive folder: ${err.message}`);
  process.exit(1);
}

const entries = [...html.matchAll(/entry-([-\w]{20,})[\s\S]{0,600}?flip-entry-title">([^<]+)</g)]
  .map(m => ({ id: m[1], name: m[2] }));

// An empty listing is ambiguous: a genuinely empty folder looks exactly like a
// folder that stopped being publicly shared, or like Google changing the
// embedded-folder markup out from under this scrape. Treat it as a fault -
// silently doing nothing forever is the failure this pipeline already had once.
if (!entries.length) {
  console.error(
    'auto-sync: the Drive listing returned 0 entries.\n' +
    `  Check that ${FOLDER_ID} is still shared "Anyone with the link" and that\n` +
    `  ${listUrl}\n` +
    '  still returns the file list. If the folder really is empty that is fine -\n' +
    '  but it is worth confirming rather than assuming.',
  );
  process.exit(1);
}

const fresh = entries.filter(e => e.name.endsWith('.json') && !state.done.includes(e.id));
console.log(`auto-sync: folder has ${entries.length} files, ${fresh.length} not yet merged`);

// ---- fetch what's new ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tightlines-'));
const files = [];
const merged = [];   // only these get marked done, and only after the merge lands
const failed = [];

for (const e of fresh) {
  if (DRY_RUN) { console.log(`auto-sync: would fetch ${e.name}`); continue; }
  try {
    const res = await fetch(`https://drive.google.com/uc?export=download&id=${e.id}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      // Drive hands back an HTML interstitial instead of the file often enough
      // that a bare "not JSON" is worth calling out explicitly.
      throw new Error('response was not JSON (Drive may have returned a download interstitial)');
    }
    if (data.app !== 'TightLines') throw new Error('not a trip file');
    const p = path.join(tmp, e.id + '.json');
    fs.writeFileSync(p, text);
    files.push(p);
    merged.push(e);
    console.log(`auto-sync: fetched ${e.name} (${data.catches?.length ?? 0} catches)`);
  } catch (err) {
    // Do NOT mark it done - a transient failure must be retried next run,
    // otherwise the catches in that file are lost for good.
    failed.push(e);
    console.warn(`auto-sync: could not read ${e.name}, will retry next run: ${err.message}`);
  }
}

if (DRY_RUN) {
  console.log('auto-sync: dry run, nothing merged');
  process.exit(0);
}

// ---- merge ----
if (files.length) {
  try {
    execFileSync('node', ['scripts/merge-trip.mjs', ...files], { stdio: 'inherit' });
  } catch (err) {
    console.error(`auto-sync: merge failed, leaving every file unmarked for retry: ${err.message}`);
    process.exit(1);
  }
  // The merge stuck, so these are safe to skip downloading next time.
  state.done.push(...merged.map(e => e.id));
  fs.writeFileSync(STATE_FILE, JSON.stringify(state));
}

// ---- commit ----
if (git('status', '--porcelain', 'data/shared-trip.json')) {
  git('add', 'data/shared-trip.json');
  git('commit', '-q', '-m', 'Trip feed auto-sync');
  console.log('auto-sync: feed updated');
} else {
  console.log('auto-sync: no feed changes after merge');
}

// ---- push ----
// Checked separately from "did we just commit": a push that failed on an
// earlier run leaves a good commit sitting here unpushed, and the old code
// would report "no feed changes" and never send it.
const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
let unpushed = '';
try {
  unpushed = git('log', '--oneline', '@{u}..HEAD');
} catch {
  unpushed = git('log', '--oneline', '-1');   // no upstream configured yet
}

if (!unpushed) {
  console.log('auto-sync: nothing to push, feed is already live');
  process.exit(failed.length ? 1 : 0);
}
if (!PUSH) {
  console.log(`auto-sync: --no-push, ${unpushed.split('\n').length} commit(s) held locally`);
  process.exit(failed.length ? 1 : 0);
}

let pushed = false;
for (const wait of [0, 2000, 4000, 8000, 16000]) {
  if (wait) await sleep(wait);
  try {
    execFileSync('git', ['push', '-u', 'origin', branch], { stdio: 'inherit' });
    pushed = true;
    break;
  } catch {
    // Someone else may have pushed in the meantime - rebase onto them and retry
    // rather than leaving the feed stranded.
    try { execFileSync('git', ['pull', '--rebase', 'origin', branch], { stdio: 'inherit' }); } catch { /* retry anyway */ }
    console.warn('auto-sync: push failed, retrying');
  }
}

if (!pushed) {
  console.error('auto-sync: push failed after retries - the commit is here but the site is stale');
  process.exit(1);
}
console.log('auto-sync: feed pushed - phones will pick it up');
process.exit(failed.length ? 1 : 0);
