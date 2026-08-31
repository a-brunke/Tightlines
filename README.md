# 🎣 TightLines — Ontario Fishing Companion

An offline-first Progressive Web App built for a family fishing trip to **Lake Kagawong, Manitoulin Island** — covering all Ontario freshwater fishing from perch to muskie.

## Features

- **Today** — solunar best-fishing-times timeline (moon overhead/underfoot majors, moonrise/set minors), moon phase, day rating, sunrise/sunset, and late-August species intel.
- **Fish** — 19-species Ontario encyclopedia: ID features, seasonal depth patterns, top presentations, pro tips, table quality, and current Zone 10 regulations (with the Manitoulin Island exceptions applied).
- **Map** — Lake Kagawong with **real MNRF depth contours** (20/40/60/80 ft + the 110 ft basin), a **live depth finder** that estimates the depth under the crosshair by interpolating between survey contours, GPS waypoints that work with zero cell signal, catch pins, and one-tap offline map download.
- **Log** — catch log with photos, auto GPS, auto weight estimate — feeding the **Kagawong Cup** family derby leaderboard (biggest fish, most fish, most species). **Boat-to-boat sync**: Share exports the whole trip (photos embedded) as a file you can send over Android Quick Share with no signal; Merge combines it into the receiving phone with no duplicates.
- **Learn** — gear curriculum (beginner → muskie program), step-by-step animated knot diagrams, rig guides, a DIY lure workshop (spinners, bucktails, wire leaders, even carving crankbaits), filleting guides (including the pike Y-bone method), and shore-lunch recipes.
- **Tools** — length→weight estimator (species-specific formulas), "what should I throw?" wizard.

## Running locally

```bash
node dev-server.mjs
```

Then open http://localhost:8123.

## How the trip feed updates

Four separate pieces, and the fish log only moves when all four run:

1. **Phone → Drive.** The Log screen's Share button POSTs the trip file to the
   Apps Script inbox (`scripts/trip-inbox.gs`, URL in `js/config.js`), which
   saves it into the `TightLines Catches` folder. This script *only* drops files
   in Drive — it never touches the published log.
2. **Drive → feed.** `scripts/auto-sync.mjs` lists that folder, downloads
   anything new, merges it into `data/shared-trip.json`, commits and pushes.
3. **Schedule.** `.github/workflows/trip-sync.yml` runs step 2 every 30 minutes.
   GitHub only honours `schedule:` on the **default branch**, so this file must
   be on `master` to fire at all, and GitHub disables scheduled workflows after
   60 days of repo inactivity.
4. **Feed → phones.** Each phone re-fetches `data/shared-trip.json` on load and
   merges new catches into its own log.

Checking each link when the log looks stale:

```bash
# Is the Apps Script deployment alive? Open the /exec URL — it answers a GET
# with {"ok":true,...} and a live file count.

node scripts/auto-sync.mjs --dry-run   # what would it pull from Drive?
node scripts/auto-sync.mjs             # pull, merge, commit, push
node scripts/merge-trip.mjs a.json b.json   # merge files you already have
```

`auto-sync.mjs` exits non-zero on a real fault (folder unreadable, a download
failed, push rejected) so a scheduled run goes red rather than looking like a
quiet "nothing new". `.sync-state.json` is only a download cache — deleting it
re-reads every file, which is harmless because merges dedupe by catch id.

**The Drive folder must stay shared "Anyone with the link".** The sync reads it
unauthenticated; if sharing is turned off, the listing comes back empty.

## Deploying

Static files only — host the folder (minus `node_modules/`, `research/`, `dev-server.mjs`) on any HTTPS static host (GitHub Pages, Netlify, Cloudflare Pages). HTTPS is required for PWA install + offline mode.

**Important:** bump the `VERSION` constant in `sw.js` whenever content changes, or installed clients will keep the old precache.

## Artwork

Species illustrations and the app icon were AI-generated (OpenAI gpt-image-1.5) from species-accurate prompts, then reviewed and downscaled. Knot and rig diagrams are hand-authored SVG.

## Data sources

- Bathymetry: Ontario Ministry of Natural Resources, LIO Open Data (Bathymetry Line layer)
- Shoreline: © OpenStreetMap contributors (ODbL)
- Regulations: ontario.ca Ontario Fishing Regulations Summary, FMZ 10 (retrieved 2026-08-19) — **always verify before keeping fish**
- Map tiles: © OpenStreetMap

Research notes and raw data: `research/`.
