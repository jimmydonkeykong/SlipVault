# SlipVault — Slippi Replay Manager

A desktop app for browsing, analyzing, watching, and exporting your Slippi (`.slp`) replays.

## Run it

Double-click **`SlipVault.pyw`**. It starts a small local backend and opens the app in its own window (Microsoft Edge app mode). Closing the window shuts the backend down a few minutes later, unless an export is still running.

Requirements: Python 3.10+ (standard library only, nothing to `pip install`), Windows with Edge or Chrome.
For real-gameplay MP4 export, you also need Slippi Launcher's playback Dolphin, a Melee 1.02 ISO, and ffmpeg (the app can download ffmpeg for you from Settings).

Developer mode: `python server.py` serves the app at http://127.0.0.1:8765/.

## Features

- **Library**: every replay in your Slippi folder(s), indexed in the background (~10 s for 1,300 games). Shows date, result, characters, stocks, opponent, stage, length and mode. Filter by your character, opponent character, stage, result, mode, tournament, date range, favorites, or free-text search. Sort by any column. Ctrl/Shift-click to select several games for batch actions.
- **Game details**: side-by-side stats for both players (openings/kill, damage/opening, neutral wins, L-cancel %, tech %, IPM, stage control…), highlights, tags, notes, tournament/round info.
- **Sets**: games against the same opponent within 10 minutes are grouped into sets with scores. Play a whole set in Dolphin, or export it as a single MP4.
- **Highlights**: your biggest punishes and 0-to-deaths across all replays (or the ones done to you), with one-click watch and clip export.
- **Stats**: win rate over time, matchup and stage tables, a matchup × stage heatmap, you-vs-opponents performance, kill moves and openers, rivals (nemesis and favorite victim), win rate by hour, plus a "Clutch & luck" section (last-stock record, comebacks, blown leads, first-blood win rate, luck index…).
- **Built-in viewer**: a 2D replay player with stage geometry, fighters (shield, hitstun, invincibility, attacks), items, KO effects, HUD, controller input display, a punish timeline, frame stepping, speed control, and clip in/out points.
- **MP4 export**:
  - *Real gameplay*: renders through Slippi's playback Dolphin with frame and audio dumping, then encodes with ffmpeg (H.264 + AAC, sound effects and music mixed). Runs as a background queue, supports clips, and can combine whole sets into one video.
  - *Quick render*: records the built-in 2D viewer (with inputs) to MP4. No ISO needed.
- **Open in Dolphin**: watch any game, set or moment in Slippi Dolphin.
- **start.gg**: paste an API token and SlipVault pulls your Melee sets, matches them to local replays by time and opponent, and tags them with the tournament, round and opponent name.

## Character stock icons

Characters are shown with their in-game stock icons (in the costume each player used). This repository ships no Nintendo artwork: the icons are read at runtime from your local Slippi Launcher install (`%LOCALAPPDATA%\Programs\Slippi Launcher\resources\app.asar`). If the Launcher isn't installed, SlipVault falls back to colored name badges.

## Data

Settings, the replay index, and your tags and notes are stored in `%APPDATA%\SlipVault`. Replay files are only ever read, never modified.

## Project layout

```
SlipVault.pyw        launcher (starts the backend, opens the app window)
server.py            local backend: file access, Dolphin/ffmpeg rendering, start.gg proxy, stock icons
web/index.html       app shell
web/style.css        styles
web/js/melee.js      characters, stages, moves, action states
web/js/slp.js        .slp parser and stats engine (per the Slippi replay spec)
web/js/indexer.js    Web Worker that indexes replays
web/js/*.js          views: library, stats, viewer, export, start.gg, settings
```
