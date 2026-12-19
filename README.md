<div align="center">

<img src="assets/logo.svg" alt="Choir icon" width="96" />

# Choir

[![Version](https://img.shields.io/badge/version-1.1.9--staging.64-blue.svg)](https://github.com/patatasbravasch-arch/Choir/tree/script)
[![Platform](https://img.shields.io/badge/platform-Lumiverse%20Spindle-purple.svg)](https://docs.lumiverse.chat/)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

A Lumiverse Spindle extension that reads your story aloud with a voice for every character, plus sound effects, ambience and background music.

</div>

Choir works out who says each line of a reply, gives every speaker their own voice, and plays the result in order. Audio is cached on your device, so replays and small edits cost nothing extra.

## Features

- **A voice per character.** Cast the narrator, your persona and any number of characters, by hand or automatically. A new character gets the free voice that best fits the planner's description ("old, gruff" finds a gravelly, mature voice). Use one TTS connection for everyone or a different one per character.
- **Three planners.** *Heuristic* runs on your device with no LLM call. *Jev* uses a Lumiverse Decision connection. *Standard LLM* casts a whole reply in one request. With **Plan inside the reply**, the model writing the reply does the casting itself.
- **Acting.** Each line gets a short delivery direction; the **Acting** control turns every character's acting down or up.
- **Sound.** Sound effects and looping ambience from Freesound, and royalty-free instrumental background music from incompetech.
- **A floating mixer.** Play, pause, skip, seek, per-character volume and speed, and quick switches for automatic planning and playback.
- **Read-along.** Highlights the passage or word being spoken and can scroll the chat to follow it.
- **Skip what isn't story.** Trackers, status panels and reasoning are left out automatically; add your own tags, classes, IDs or text markers such as `[POV]`, or let **Find with LLM** suggest them from your latest replies and your preset.
- **Downloads.** Save a played message as one WAV, or a whole chat as a ZIP.
- **Companion bridge.** `window.__CHOIR_API__` lets reading interfaces such as Cue plan and play paragraphs.
- **Fix a speaker in one click** (`script` branch). In the speech plan, each block's speaker is a dropdown of the cast; changing it re-voices only that block.

## Install

1. In Lumiverse, open **Extensions → Add → Install from source**.
2. Enter `https://github.com/patatasbravasch-arch/Choir` and pick a branch:

   | Branch | What it has |
   |---|---|
   | `script` | The newest changes, including the speaker dropdown. |
   | `inject` | The newest changes without the speaker dropdown. |
   | `main` | The last release, 1.1.8 (October 2026). |

3. Enable **Choir** and grant its permissions when asked.

The repository includes built bundles in `dist/`, so no build step is needed. For a local copy on Windows:

```powershell
.\Install.ps1 -LumiverseDataDirectory "C:\path\to\Lumiverse\data"
```

On other systems, copy `spindle.json`, `package.json`, `dist/`, `assets/` and `icon.svg` into `data/extensions/choir/`, then use **Extensions → Add → Import local**.

## First setup

Choir speaks through the TTS connections saved in Lumiverse, so add one there first.

1. Open **Choir** from the drawer and choose **Set up Choir**. It walks you through the speech connection, the planner and the three lead voices; nothing is saved until you finish.
2. Open a chat, press **Plan latest**, then **Play**.
3. Optional: add a Freesound API key under **Playback → Soundscape** for sound effects and ambience. Music needs no key.

New to Fish Audio or Freesound? See the [step-by-step setup guides](docs/setup-guides.md).

## Where things are

| You want to… | Look in |
|---|---|
| Change a character's voice, accent or base style | **Cast** → Edit |
| Give everyone the same accent | **Settings → Connections → Default accent** |
| Turn acting down or up, highlight spoken text | **Playback → Playback / Reading** |
| Switch sound effects, ambience or music on | **Playback → Soundscape** |
| Choose the planner, or plan inside the reply | **Settings → Planner** |
| Skip tags, panels or text markers | **Settings → Text filters** |
| Speed up playback (prefetch, parallel requests) | **Settings → Performance** |
| Replay, download or delete saved audio | **Saved** |
| See every call Choir made, with its tokens | **Playback → This reply → Call inspector** |

## LLM calls per reply

Planning a new reply with the Standard LLM planner usually makes three calls to your planner connection. An answer that is missing lines or is not valid is asked for once more. Replays and saved plans make no calls.

| Call | When | Skipped or smaller |
|---|---|---|
| Non-story check | Once per new reply | Skipped when **Skip non-story blocks** is off, or the reply wrote its own plan |
| Casting | Once per reply; a reply the provider refuses is retried in parts | Skipped when the reply's own plan names every speaker |
| Sound choices | When sound effects, ambience or music are on; runs at the same time as casting | Asks for music alone without a Freesound key, or when the reply wrote its own sounds |

Other calls happen once, not per reply:
- **Card analysis**, for a card that describes several characters.
- **Find with LLM**, when you click it under **Skip tags and blocks**, or once per new preset with **Check each new preset automatically** (off by default): one planner call that suggests skip rules from your last 6 replies and the tags your preset mentions.
- **Voice choice**, for each new character on automatic Fish community voices. This is a Decision question, or a planner call when there is no Decision connection.

With a Decision connection, Choir also asks which catalogue voice suits a new character, and which sound file or music track fits the moment. Each question gives up after a few seconds; without a Decision connection, the best-ranked choice is used.

## Documentation

- [Reference](docs/reference.md): every feature in detail, including the mixer, speaker corrections, grouped speech, sound effects, retention, downloads and the companion bridge.
- [Setup guides](docs/setup-guides.md): Fish Audio and Freesound, with pictures.
- [Onboarding](ONBOARDING.md): storage, migration and compatibility.
- [Changelog](CHANGELOG.md): what changed in each release.

## Troubleshooting

- **Nothing new after an update:** restart Choir in Extensions, then hard-refresh the page.
- **"Unable to verify the first certificate":** start Lumiverse with `NODE_USE_SYSTEM_CA=1`; details are in the [reference](docs/reference.md#certificate-errors-when-planning-or-playing).
- **HTTP 524 from the relay:** try 1800 characters per request and 1 concurrent TTS request under **Settings → Performance**.
- **Sound effects skipped:** check the Freesound key; speech always continues without them.

## Development

Edit `src/`, then rebuild the committed bundles and run the tests:

```bash
npm ci
npm run build
npm test
```

The full run takes about 20 minutes. While iterating, run one file, for example `node --test tests/backend.test.mjs`. The `tests/*.chromium.mjs` scripts are optional real-browser checks that need Playwright, which is not a project dependency.

New work lands on `inject` first and is then merged into `script`.

Music by Kevin MacLeod ([incompetech.com](https://incompetech.com/music/royalty-free/)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
