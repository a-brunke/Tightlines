// TightLines trip inbox — Google Apps Script web app.
// Runs as the commissioner's Google account and saves uploaded trip files
// into the "TightLines Catches" folder in their Drive.
//
// Deploy: script.google.com → New project → paste this → Deploy →
// New deployment → Web app → Execute as: Me → Who has access: Anyone →
// copy the /exec URL into js/config.js TRIP_INBOX_URL.
//
// IMPORTANT: editing this file in the Apps Script editor does NOT change what
// the live /exec URL runs. After any edit you must Deploy → Manage deployments
// → edit the existing deployment → Version: New version → Deploy. Otherwise the
// old code keeps serving and it looks like your change did nothing.
//
// This script only RECEIVES uploads into Drive. It does not touch the fish log
// on the website — that is scripts/auto-sync.mjs, run by the Trip feed sync
// GitHub Action.

// Pinned by ID so the inbox can't drift onto a different folder if a second one
// named "TightLines Catches" ever appears (getFoldersByName matches any folder
// in the Drive, trashed ones included). Leave '' to fall back to lookup by name.
const FOLDER_ID = '1t3GAb_y5RgFjpsNGNIqx9SBo3HQD928v';
const FOLDER_NAME = 'TightLines Catches';
const MAX_BYTES = 30 * 1024 * 1024;

function inboxFolder() {
  if (FOLDER_ID) return DriveApp.getFolderById(FOLDER_ID);
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Health check: open the /exec URL in a browser and you should see
// {"ok":true,...} with a live file count. Without this, a GET returns a Google
// error page and there is no way to tell a broken deployment from a working
// one short of uploading a real catch.
function doGet() {
  try {
    const folder = inboxFolder();
    let count = 0, latest = null;
    const it = folder.getFiles();
    while (it.hasNext()) {
      const f = it.next();
      count++;
      const t = f.getDateCreated();
      if (!latest || t > latest) latest = t;
    }
    return json({
      ok: true,
      service: 'TightLines trip inbox',
      folder: folder.getName(),
      files: count,
      latest: latest ? latest.toISOString() : null,
    });
  } catch (err) {
    console.error('doGet failed: ' + err);
    return json({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents;
    if (!raw) throw new Error('empty upload');
    // postData.length is the real byte count; raw.length counts UTF-16 units and
    // undercounts anything non-ASCII.
    const bytes = (e.postData && e.postData.length) || raw.length;
    if (bytes > MAX_BYTES) throw new Error('file too large (' + bytes + ' bytes)');

    const data = JSON.parse(raw);
    if (data.app !== 'TightLines' || !Array.isArray(data.catches)) {
      throw new Error('not a TightLines trip file');
    }

    const who = String(data.from || 'angler').replace(/[^\w -]/g, '').slice(0, 30) || 'angler';
    const stamp = Utilities.formatDate(new Date(), 'America/Toronto', 'yyyyMMdd-HHmmss');
    const name = 'tightlines-' + who + '-' + stamp + '.json';
    inboxFolder().createFile(name, raw, 'application/json');

    // Shows up under Executions in the Apps Script editor, so a run that saved
    // nothing can be told apart from one that never fired.
    console.log('saved ' + name + ' (' + data.catches.length + ' catches, ' + bytes + ' bytes)');
    return json({ ok: true, saved: name, catches: data.catches.length });
  } catch (err) {
    console.error('doPost failed: ' + err);
    return json({ ok: false, error: String(err) });
  }
}
