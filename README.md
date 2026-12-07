# SlipVault — Slippi Replay Manager

A desktop app for browsing, analyzing, watching, and exporting your Slippi (`.slp`) replays.

## Run it

Run **`SlipVault.exe`** (or, from source, double-click **`SlipVault.pyw`**). It starts a small local backend and opens the app in its own window (Microsoft Edge app mode). Closing the window shuts the backend down a few minutes later, unless an export is still running.

Requirements: Windows with Edge or Chrome. Running from source needs Python 3.10+ (standard library only, nothing to `pip install`); the exe needs nothing else.
For real-gameplay MP4 export, you also need Slippi Launcher's playback Dolphin, a Melee 1.02 ISO, and ffmpeg (the app can download ffmpeg for you from Settings).

Developer mode: `python server.py` serves the app at http://127.0.0.1:8765/.

## Build the exe

```powershell
python -m pip install pyinstaller
.\build.ps1             # builds dist\SlipVault.exe (one file, ~13 MB)
.\build.ps1 -Install    # also installs to %LOCALAPPDATA%\Programs\SlipVault with Desktop + Start menu shortcuts
```

The exe is a PyInstaller bundle. It unpacks itself to a temp folder on each launch, so it takes a few seconds to open. Some antivirus tools flag unsigned PyInstaller exes; if Windows SmartScreen warns you, choose *More info → Run anyway*. `tools/make_icon.py` regenerates `assets/icon.ico` from `web/icon.svg`.

## Features

- **Library**: every replay in your Slippi folder(s), indexed in the background (~10 s for 1,300 games). Shows date, result, characters, stocks, opponent, stage, length and mode. Filter by your character, opponent character, stage, result, mode, tournament, date range, favorites, or free-text search. Sort by any column. Ctrl/Shift-click to select several games for batch actions.
- **Controller detection**: SlipVault tells which controller each player used from their stick values. A GameCube controller's sticks land on hundreds of positions and step through neighbouring values as they move; a box (B0XX, Frame1…) only produces a few fixed positions; an Orca-style hybrid has an analog left stick but a button C-stick. The controller shows next to the opponent in the Library, game details and viewer, you can filter by the opponent's controller, Stats has your win rate against each, and you can override it per game in the details panel.
- **Game details**: side-by-side stats for both players (openings/kill, damage/opening, neutral wins, L-cancel %, tech %, IPM, stage control…), highlights, tags, notes, tournament/round info.
- **Sets**: games against the same opponent within 10 minutes are grouped into sets with scores. Play a whole set in Dolphin, or export it as a single MP4.
- **Highlights**: your biggest punishes and 0-to-deaths across all replays (or the ones done to you), with one-click watch and clip export.
- **Stats**: win rate over time, matchup and stage tables, a matchup × stage heatmap, you-vs-opponents performance, kill moves and openers, rivals (nemesis and favorite victim), win rate by hour, plus a "Clutch & luck" section (last-stock record, comebacks, blown leads, first-blood win rate, luck index…).
- **Built-in viewer**: a 2D replay player with stage geometry, items, KO effects, HUD, controller input display, a punish timeline, frame stepping, speed control, and clip in/out points.
  - *Articulated fighters*: every character is drawn as a posed figure (not a pill) with its own proportions and features (caps, ears, tails, capes, swords, Samus's cannon, Peach's dress…), animated from the action state and frame counter, with costume colors taken from the stock icon and motion trails on attacks.
  - *Hitstun & hitlag*: hitstun meters with frames remaining, hitlag bars (attacker and defender), defender shake and hit flash during hitlag, an "ACTIONABLE" cue when hitstun ends, red hitstun outlines and invincible/intangible states.
  - *Knockback & SDI*: knockback vector with launch angle and speed, the launch path (where they went and where they're going), and SDI inputs drawn as arrows during hitlag.
  - *Hit effects*: hit sparks sized by damage, shield-hit sparks, and floating damage numbers.
  - *Frame data panel*: live action state, frame counter, hitstun/hitlag, invincibility, L-cancel, jumps, position, self-induced speed and knockback for each player.
  - *3D models*: turn on "3D models (from your ISO)" and the viewer draws the real character models, textures, costumes and animations, read from your own Melee ISO (set in Settings; a plain NTSC 1.02 `.iso`/`.gcm`, not compressed). No Dolphin needed: SlipVault parses Melee's HSD model and animation formats itself (skeletons, envelope skinning, keyframed animation, GX textures, model-part swaps from the move scripts), following the [Melee decompilation](https://github.com/doldecomp/melee). The HUD, meters and hit effects stay on top. The six legal stages are drawn from the disc too (models, textures, background animations, scrolling textures, at the stage's own scale), and Fountain of Dreams' side platforms move to the heights the replay records. Other stages, Pokémon Stadium's transformations and Yoshi's Story's cloud aren't drawn.
- **MP4 export**:
  - *Real gameplay*: renders through Slippi's playback Dolphin with frame and audio dumping, then encodes with ffmpeg (H.264 + AAC, sound effects and music mixed). Runs as a background queue, supports clips, and can combine whole sets into one video.
  - *Quick render*: records the built-in viewer (with inputs, and in 3D if it's on) to MP4.
- **Updates**: SlipVault checks GitHub Releases for new versions (at most every 6 hours; turn it off in Settings). "Install and restart" downloads the new exe, swaps it in and relaunches.
- **Open in Dolphin**: watch any game, set or moment in Slippi Dolphin.
- **start.gg**: paste an API token and SlipVault pulls your Melee sets, matches them to local replays by time and opponent, and tags them with the tournament, round and opponent name.
  - *Console sets from Lucky Stats*: sets reported from a console USB drive have their replays on [Lucky Stats](https://luckystats.gg), which start.gg links from the set. Click **⤓ Get replays** on such a set: SlipVault opens it on Lucky Stats in your browser, you click Download there (Lucky Stats needs you signed in), and SlipVault picks the file up from your Downloads folder, copies the games into `<replay folder>\Tournament sets\<tournament>\<round vs opponent>`, works out which port was you in each game, and pairs them with the set so you can watch them (▶ per game, or the whole set in Dolphin). **Get all** goes through every set that's missing its replays, opening each page once the one before it is in.
    SlipVault reads each downloaded replay's stage, ports and characters and checks them against the set's games on Lucky Stats, so several sets can wait at once, a download that belongs to another set (or to none) isn't imported, files you downloaded earlier are picked up without opening anything, games already in your library are reused instead of copied, and a set that's missing games can be completed later.

## Character stock icons

Characters are shown with their in-game stock icons (in the costume each player used). This repository ships no Nintendo artwork: the icons are read at runtime from your local Slippi Launcher install (`%LOCALAPPDATA%\Programs\Slippi Launcher\resources\app.asar`). If the Launcher isn't installed, SlipVault falls back to colored name badges.

## Data

Settings, the replay index, and your tags and notes are stored in `%APPDATA%\SlipVault`. Replay files are only ever read, never modified.

## Project layout

```
SlipVault.pyw        launcher (starts the backend, opens the app window); the exe's entry point
build.ps1            builds/installs SlipVault.exe with PyInstaller
assets/icon.ico      app icon (generated by tools/make_icon.py)
server.py            local backend: file access, Dolphin/ffmpeg rendering, start.gg proxy, stock icons
web/index.html       app shell
web/style.css        styles
web/js/melee.js      characters, stages, moves, action states
web/js/slp.js        .slp parser and stats engine (per the Slippi replay spec)
web/js/indexer.js    Web Worker that indexes replays
web/js/hsd.js        Melee .dat (HSD) model, texture and animation parsers, main.dol tables
web/js/viewer3d.js   WebGL2 renderer for the 3D models
web/js/updater.js    update checks and self-update
web/js/*.js          views: library, stats, viewer, export, start.gg, settings
```
