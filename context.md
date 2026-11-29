# Astra Audiophile Music Player

Architecture, implementation notes, and session record for the Ultimate Music App base.

| Field | Value |
|---|---|
| Base directory | `D:\ultimate lyrics\ultimate music app\astra-dev\astra-dev` |
| Version | 0.8.0-beta |
| Stack | Electron 43, React 19, Vite 5, Zustand 5, TypeScript 5.8, C++17 native addons |
| Last updated | 2026-11-11 |

---

## Contents

1. [Overview](#1-overview)
2. [Audio pipeline](#2-audio-pipeline)
3. [Streaming services](#3-streaming-services)
4. [Native DSP addons](#4-native-dsp-addons)
5. [UI systems](#5-ui-systems)
6. [Lyrics pipeline](#6-lyrics-pipeline)
7. [Engineering guidelines](#7-engineering-guidelines)
8. [Verification](#8-verification)
9. [Session history](#9-session-history)
10. [Handoff notes](#10-handoff-notes)

---

## 1. Overview

Astra is the unified base for the Ultimate Music App ecosystem: audiophile playback, 60/120 fps visualizers, native C++ DSP, 7.1.4 spatial audio, cloud streaming, and Sorona kinetic lyrics.

### Tech stack

| Layer | Choice |
|---|---|
| Runtime | Electron 43 with Node.js 24 in main and preload |
| Frontend | React 19, Vite 5, Zustand 5, custom Tailwind and CSS |
| Database | SQLite via `better-sqlite3`, WAL mode |
| Native | C++17 `node-addon-api` addons: `visualizer_dsp.node`, `track_waveform.node` |

### Non-negotiable invariants

1. **No em dashes.** Use hyphens or colons in code, comments, docs, and replies.
2. **Zero cuts.** Every Astra, Umbra, Slowed and Reverb, and Sorona feature stays functional.
3. **Zero TypeScript errors.** `npm run typecheck` must stay clean.
4. **Playback guarantee.** Any track produces audio; missing FairPlay keys fall back to `matchYouTubeAudio`.
5. **Sidebar crash protection.** Right sidebar rendering stays inside `SidebarErrorBoundary.tsx`.

### Working command set (run in the base directory)

| Task | Command |
|---|---|
| Typecheck | `npm run typecheck` |
| Renderer player store | `npm run test:renderer-player-store` |
| Apple Music resolver | `node --experimental-strip-types --test src/main/services/appleMusic.test.ts` |
| EQ and AutoEQ | `node --experimental-strip-types --test src/renderer/utils/eq.test.ts src/renderer/utils/autoEQParser.test.ts` |
| Dev app | `npm run dev` |

---

## 2. Audio pipeline

### Progressive network chunk streaming

Remote sources (Apple Music, YouTube Music, Subsonic, Jellyfin) stream through an event-driven engine:

- HTTP 206 range requests (`bytes=${start}-${end}`) managed in `src/main/index.ts` via `audio:startProgressiveStream` and `audio:cancelProgressiveStream`.
- Progress events (`onProgressiveLoadProgress`, `onProgressiveStreamChunk`) maintain lookahead.
- A decoupled buffering loop with adaptive lookahead avoids loading multi-hundred-megabyte streams into memory.

### Bit-perfect WASAPI Exclusive sink

Direct float32 PCM routing into `native/src/wasapi_exclusive_sink.cpp`:

- Exclusive mode through `IAudioClient` and `IAudioRenderClient`, bypassing the shared Windows mixer.
- Matches 44.1, 48, 88.2, 96, 176.4, and 192 kHz at 24-bit or 32-bit float.
- Zero OS resampling, zero mixing artifacts, zero system volume alteration.

### 12-channel 7.1.4 Dolby Atmos mask (`0x52E3F`)

| Channel | Mask |
|---|---|
| Front Left | `0x1` |
| Front Right | `0x2` |
| Front Center | `0x4` |
| LFE | `0x8` |
| Back Left | `0x10` |
| Back Right | `0x20` |
| Front Left of Center | `0x40` |
| Front Right of Center | `0x80` |
| Back Center | `0x100` |
| Side Left | `0x200` |
| Side Right | `0x400` |
| Top Back Center / Height | `0x52800` |

Pairs with the 3D spatial room, SOFA HRTF binaural compiler, and adaptive STFT covariance upmixer.

---

## 3. Streaming services

### Apple Music

Catalog tiers:

| Tier | Format |
|---|---|
| Lossless ALAC | 24-bit / 44.1 or 48 kHz stereo |
| Hi-Res Lossless ALAC | 24-bit / 192 kHz |
| Dolby Atmos | 12-channel 7.1.4 EC-3 / JOC |

**FairPlay box stripping.** `transformFairPlayInitSegment` (`src/main/services/appleMusic.ts`) zeroes the 36-byte `sbgp` box and the 48-byte `sgpd` box so local ALAC and AAC decoders initialize without DRM stalls.

**Metadata resolution.** `lookupSong` / `lookupAppleMusicSong` with `extend=extendedAssetUrls` returns title, artist, album, duration, 600x600 artwork, and audio traits. Results are cached in memory and used by `playerStore.ts` (`loadTrack`, `loadTrackFromPath`, `createQueueEntryFromTrack`, `startPlaybackContextEntries`) to replace numeric IDs and placeholders across TransportBar, Now Playing, and Queue. Cache hits hydrate `currentTrack` and matching `queueItems` synchronously. The stream resolver prefers Lossless, Hi-Res Lossless, and Atmos over 30-second AAC previews.

**Guaranteed playback.** `resolveHlsVariantUrl` parses `#EXT-X-MEDIA:TYPE=AUDIO` `URI` tags and `#EXT-X-STREAM-INF` candidates to isolate child playlists. When keys or a subscription are unavailable, `matchYouTubeAudio` queries YouTube Music and streams high-bitrate Opus/AAC instead of failing silently.

**Sign-in.** `cloud-sync:apple-music-login-window` opens an isolated `BrowserWindow` in partition `persist:apple_music_auth`, captures the developer JWT and the `media-user-token` / MUT cookie, then closes itself and stores credentials.

**Library matching.** `appleMusicMatch` matches local tracks by title, artist, and optional ISRC and reports Lossless, Hi-Res, or Atmos availability for upgrade paths.

### Interactive 6-tier quality switcher

Clicking the TransportBar format badge opens a tier menu:

1. Hi-Res Lossless (ALAC up to 24/192)
2. Dolby Atmos (12-channel EC-3 7.1.4)
3. Hi-Res Lossless + Dolby Atmos (spatialized in the 7.1.4 room)
4. Lossless + Dolby Atmos
5. Lossless (ALAC 16/44.1 or 24/48)
6. Normal / High (AAC 256 or Opus 256)

`setAudioQualityTier` preserves `currentTime` and `playbackState` with no restart. `selectedAudioQualityTier` distinguishes Lossless from Hi-Res and toggles spatial layout and channel counts for local, Apple Music, and YouTube streams. Unsupported tiers render dimmed with an `UNAVAILABLE` badge.

### Worldwide YouTube catalog

`youtubeMusic.ts` and `SearchView.tsx` query YouTube and YouTube Music together via `searchSongs`, `searchVideos`, and `search`:

- Official tracks and singles.
- Fan edits, slowed and reverb, nightcore, remixes.
- Mashups and acoustic or live covers.
- Video audio at Opus 256kbps.

Results play through `youtube_music://${videoId}`. Search adds fan-edit and mashup hints plus duplicate-key deduplication.

### YouTube Music recommendation loop

1. **InnerTube browse.** `/youtubei/v1/browse` fills Quick Picks, Listen Again, Mixed for You, and mood shelves.
2. **Scrobbling beacon.** After 30 seconds, `cloud-sync:ytm-scrobble` posts to `/youtubei/v1/playback/stats` with `docid`, `cmt`, `len`, `cpn`, `ns: 'yt'`, `ver: '2'`, `state: 'playing'`, and a `SAPISIDHASH` header.
3. **Continuations.** The model updates `/youtubei/v1/browse` (`getHomeFeed`) and `/youtubei/v1/next` (`getRadioTracks`).

### Online search

Aggregation across `cloud-sync:ytm-search-catalog` and `cloud-sync:apple-music-search`. `SearchView.tsx` adds:

- Online vs Local scope and provider filters (All, YouTube Music, Apple Music).
- Category tabs (All, Tracks, Albums, Artists).
- Playback through `youtube_music://` and `apple_music://`.
- Album and artist drill-down via `cloud-sync:get-ytm-playlist`.
- Generation-ID cancellation of stale requests.
- Context-aware play/pause on rows.
- Quality badges: Atmos, Hi-Res 24/192, Lossless, Opus 256, AAC 256.

QuickLaunchPalette forwards "Search worldwide catalog" entries into this view.

### Home shelves and infinite radio

- `HomeAlgorithmicFeed.tsx` renders dynamic mood chips (All, Energise, Relax, Feel good, Workout, Focus, Commute, Romance, Party, Sleep) with request-ID race prevention, hover play/pause, and instant reload via `cloud-sync:get-ytm-feed`.
- Shelves: Quick Picks, Listen Again, Mixes and Radios, each with playback, one-click radio, and whole-shelf queueing.
- `playerStore.ts` keeps the queue populated from `/youtubei/v1/next` (`cloud-sync:ytm-radio`) with concurrency locking, sanitized video IDs, and bit-depth/sample-rate hydration. Controlled by `infiniteRadioEnabled`.

### Format badges and 403 recovery

Badges in `TransportBar.tsx`: `ATMOS`, `ECL`, `HI-RES`, `LOSSLESS`, `OPUS`, `AAC`, plus `2CH` / `12CH`. The readout grid shows `FMT`, `BIT`, and `KHZ` with no placeholder dashes.

Remote handlers catch expired URLs or tokens:

- Apple Music: purge and refresh the developer token, re-resolve the stream URL, retry.
- YouTube Music: `clearCachedStream(videoId)`, re-fetch through ytdl/InnerTube, resume.

### Cloud accounts UI

`StreamingAccountsPanel.tsx` provides:

- Apple Music: status, token summary and expiry, Connect, Disconnect (clears tokens and the `persist:apple_music_auth` partition), Import / Match with tier counts.
- YouTube Music: status, cookie or SAPISID connect form, Disconnect.

---

## 4. Native DSP addons

**Resolution order.** `native/build/Release/*.node`, `resources/native/*.node`, `process.cwd()`, then `process.resourcesPath/native/*.node`.

| Build | Paths |
|---|---|
| Development | `native/build/Release/visualizer_dsp.node`, `native/build/Release/track_waveform.node` |
| Production | `resources/native/visualizer_dsp.node`, `resources/native/track_waveform.node` |

`visualizer_dsp.node` exports:

| Export | Purpose |
|---|---|
| `oscilloscope` | Waveform capture with pitch lock |
| `spectrum` | Log and Mel FFT analysis |
| `spectrogram` | Reassigned time-frequency analysis |
| `vectorscope` | Lissajous / goniometer phase |
| `waveform` | Multi-resolution RMS and peak |
| `vumeter` | Analog needle ballistics |
| `lufsmeter` | ITU-R BS.1770-4 integrated, short-term, momentary |
| `playback` | Low-latency device management and WASAPI Exclusive |
| `parallaxLoopback` | Hardware loopback capture |
| `processMemory` | Process footprint monitors |

---

## 5. UI systems

### Listening stats for online tracks

`library.ts`, `playerStore.ts`, `GraphView.tsx`, and `StatsView.tsx` include `apple_music://`, `youtube_music://`, and `network://` streams.

- `checkpointListeningSession` synthesizes sessions for online tracks without local IDs.
- `getTrackByPath` and `getTracksByPaths` resolve missing online tracks from `listening_sessions` with `is_available: 1`, feeding `libraryStore`, `GraphView`, and `StatsView`.
- `getRecentlyPlayed` preserves order and duplicates.
- `resolveListeningIdentity` falls back to `session.track_path`.

### Collapsible right sidebar

Feishin-adapted, wired through `AppLayout.tsx` and `App.tsx`, state persisted in `uiStore.ts`. Favorite toggles stop propagation. Panes:

| Tab | Contents |
|---|---|
| Split | Queue above, synced lyrics over a dual-waveform canvas below |
| Queue | Full queue table with index, art, title, artist, duration, favorite |
| Lyrics | Scrollable synced lyrics with click-to-seek and fullscreen |
| Specs | Codec, sample rate, bit depth, channels, spatial mode, source, traits |

All panels are wrapped in `SidebarErrorBoundary`, with null guards for canvas contexts, queue resolution, and cold-start track access.

### Sorona kinetic lyrics

Source: `D:\ultimate lyrics\better-lyrics-3.0.0` (reference also `sorona-lyrics-extension`). Main route component: `SoronaLyricsView.tsx`.

- Word-level richsync with spring physics and syllable karaoke illumination (`sorona-word-active`, `sorona-word-passed`).
- Pronunciation guides (furigana, pinyin, romaji) above or beside tokens.
- Optional "lead with pronunciation" mode.
- Parallel translations.
- Backdrop blur, active-line glow, auto-scroll, seek-on-click, red `#ef4444` scrub timeline with hover timestamp.
- Floating dock with UP NEXT and RELATED drawers.
- Track playback via `startPlaybackContextByPaths`; artwork via `track.artwork_hash`; explicit `DbTrack` typing.

---

## 6. Lyrics pipeline

### Sources and parsing

- `src/main/services/lyricsSorona.ts`: 16-entry Sorona registry, Binimum client (parallel mirrors, 8000 ms timeout, richest payload wins), Unison client (TTML, optional `x-key-id`), chain orchestration, TTML parser, Enhanced LRC serializer.
- `lookup()` probes embedded, cache, Sorona chain, XLRCDB, then LRCLIB. Hits cache as `binimum` / `unison`.
- `library.ts` accepts both sources, keeps Enhanced LRC word timings, and `getLyricsSourceLabel` reports BiniLyrics and Unison, with a "(Synced)" suffix.
- `types/lyrics.ts` `LyricsLine.endTimestampMs` carries the declared line end from binimum (`time + duration`), TTML, and Enhanced LRC. `sanitizeLyricsLines` preserves it through cache.

### Timing

- `braccatoPresentation.ts` computes `lastWordStartMs` and `resolveLineEndMs`. The final word no longer borrows the next cue start; a declared end is rejected when non-finite, not after the line start, not after the last word start, or beyond the fallback.
- `braccatoHost.ts` uses `resolveBraccatoLyricTime = clamp(max(0, current + offset - delay), <= duration)` and `resolveBraccatoSeekTime = lyricTime - offset + delay`.
- Shared helpers `getCompensatedLyricsTime` and `getLyricsLineSeekTimeSeconds` accept an optional `syncOffsetSec`: display time adds the offset, line seek subtracts it.
- `lyricsDisplaySettingsStore.ts` persists `syncOffsetSec` (clamped to +/-5 s, 0.25 s steps, 2-decimal rounding) and exposes `setSyncOffsetSec`, which accepts a value or updater so it plugs into `Dispatch<SetStateAction<number>>`.

### Pronunciation

`lyricsPronunciation.ts` transliterates kana, hangul (revised romanization), cyrillic, and greek in that order, with case preservation and duplicate-line suppression. Latin runs pass through; unsupported scripts stay untouched.

Known limits:

- Hanzi-only lines have no romanization (no pinyin table or bundled dictionary, no network).
- Binimum payloads carry no furigana.

### Presentation hierarchy

Both modes keep the translation unanimated:

| Mode | Main | Pronunciation | Translation |
|---|---|---|---|
| Original lead | 1em, animated | 0.8em, animated | 0.53em, static |
| Pronunciation lead | 0.8em, static | 1em, animated | 0.53em, static |

Romanized-only lines have no original line. Inactive lyric alpha is 0.55, declared as `--blyrics-lyric-inactive-color` on `.braccato-lyrics-mount .blyrics-container` because the vendor derives the color at `:root` from `--blyrics-inactive-opacity`. The translation entry animation from vendor `lyrics.css` (223-242) is disabled with `animation: none`.

### Dock and offsets

`components/lyrics/LyricsDock.tsx` is self-contained: glass and gold styles, hover style block, source chevrons with count badge and panel, translation and pronunciation toggles, a +/-0.25 s offset stepper clamped to +/-5 s, refresh, and expand/collapse. `SoronaLyricsStage.tsx` mounts the compact dock in the pane and the full dock in fullscreen; `SoronaLyricsView.tsx` keeps its own Sorona dock. `.sorona-fullscreen-lyrics` is `position: relative` so the absolute dock anchors correctly.

Offset is now shared, persisted, and applied on every lyric surface:

- Braccato pane and fullscreen (via the store, with a prop fallback for other mounts).
- `/lyrics` route dock.
- Transport lyrics shelf, InfoSidebar, RightSidebar, fullscreen lyrics band, and the lyrics popout.
- Time and progress displays are unaffected; only lyric timing and line seek shift.

---

## 7. Engineering guidelines

### Model choice

| Work | Model class |
|---|---|
| Multi-file refactors, native bindings, store surgery | Pro / reasoning models |
| Read-only audits, grep, isolated test generation | Flash models only |

Astra's scale (Electron 43, 32k-line CSS, 5k-line playerStore) punishes truncation and syntax corruption.

### Runtime behavior

- **Never call an LLM for lyric timing.** Word-level sync needs 0 ms latency; local deterministic transliteration is offline and reproducible.
- **Recommendations stay deterministic.** SQLite listening history, graph clustering, and native provider endpoints drive the queue. LLMs are optional conversation features only.

---

## 8. Verification

| Suite | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | 0 errors |
| Production build | `npx electron-vite build` | PASS |
| Player store | `npm run test:renderer-player-store` | 102 / 102 |
| Lyrics presentation | `lyricsPresentation.test.ts` | 32 / 32 |
| Braccato presentation | `braccatoPresentation.test.ts` | 14 / 14 |
| Pronunciation | `lyricsPronunciation.test.ts` | 13 / 13 |
| Sorona parsers | `lyricsSorona.test.ts` | 14 / 14 |
| Lyrics service | `src/main/services/lyrics.test.ts` | 20 / 20 (Electron runner) |
| Pane integration | `SoronaLyricsPaneIntegration.adversarial.test.ts` | 11 / 11 |
| Pane challenger | `SoronaLyricsPaneChallenger2.adversarial.test.ts` | 20 / 20 |
| Display settings | `lyricsDisplaySettings.test.ts` | 2 / 2 |
| Apple Music resolver | `appleMusic.test.ts` | 9 / 9 |
| EQ and AutoEQ | `eq.test.ts`, `autoEQParser.test.ts` | 6 / 6 |
| Library store | `npm run test:renderer-library-store` | 14 / 14 |
| Streaming accounts | `npm run test:streaming-accounts` | 5 / 5 |
| YouTube Music | `youtubeMusic.test.ts` | 16 / 16 |
| Native DSP | `npm run test:native-dsp` | 14 / 14 |
| Waveform native | `native/test/track-waveform.test.mjs` | 5 / 5 |
| SQLite library | `src/main/services/library.test.ts` | 139 / 139, 2 skipped |
| Lyrics sidecar | `npm run test:lyrics-sidecar` | 6 / 6 |
| Companion API | `npm run test:companion-api` | 10 / 10 |
| Em dash scan | regex scan for `\u2014` | 0 hits |

Test runner notes:

- `lyrics.test.ts` needs `ELECTRON_RUN_AS_NODE=1` with `electron-test-loader.mjs`.
- Other renderer suites use `node --experimental-strip-types --loader ./scripts/node/resolve-ts-loader.mjs --test`.

---

## 9. Session history

### 2026-11-08: UI integration and directives

- Unified listening stats and activity graphs for online tracks.
- Collapsible right sidebar (Feishin-adapted, four tabs, persisted state).
- Guaranteed Apple Music playback with YouTube fallback.
- Right sidebar black-screen protection through `SidebarErrorBoundary`.
- Umbra 2.4.1 11-band EQ: 20 Hz to 20.48 kHz, Q 0.7071, lowshelf / peaking / highshelf, power-of-4 axis, drag editing, presets.
- Slowed and Reverb: 0.5x to 1.2x rate, 0.5 s to 10 s convolution reverb, feedback echo, tanh saturation, mid-side widening, five presets.
- Sorona kinetic typography integrated into `SoronaLyricsView.tsx`.

### 2026-11-09: milestones and Slowed and Reverb restoration

- **Zero-drift clock.** Explicit `hasPlaybackAnchor` prevents zero-sentinel resets. 28/28 rate tests pass (0.05x to 5.0x, drift under 1 ms over 3000 s, 200 randomized actions).
- **Pane drop-in.** `BraccatoLyrics variant="pane"` replaced the inline renderer; dead refs and duplicate keyframes removed.
- **Lyrics refresh.** Dedicated refresh buttons in pane and fullscreen with spinner state.
- **S&R repair.** EQ chain reconnects into `slowedReverbProcessor`, settings cached across context init, playback rate propagated to all sources, worklet fractional resampling 0.25x to 4.0x, ramps hardened, speed range widened, "Sped Up" preset added, transport context menu toggle added. Verified live on the running app.

### 2026-11-11: dock fidelity and syllable timing

- Rebuilt the Sorona dock: warm glass pill, gold toggles, hover chevrons and count badge, 0.22 s geometry transitions. Removed the dead options menu, its state, and the footer three-dots button.
- Added `BraccatoPresentationOptions.approximateWordTiming`: Latin words stay whole, CJK splits per code point, durations distribute by grapheme weight, spaces become zero-duration parts. Opt-in default stays false.
- Verification: typecheck clean, 11/11 presentation tests, build PASS.

### 2026-11-11: source chain wired into the lyrics service

- New `lyricsSorona.ts` (16 sources, Binimum mirrors, Unison TTML, chain, TTML parser, Enhanced LRC) and `lyricsSorona.test.ts` 12/12.
- `LyricsServiceOptions` gains `soronaProvider`; production wiring only, so tests stay network-free.
- Chain runs after embedded and cache, before XLRCDB; misses fall through to LRCLIB.
- Cache sources accept `binimum` and `unison`; Enhanced LRC word timings survive round-trips.
- Source labels: BiniLyrics, BiniLyrics (Synced), Unison, Unison (Synced).
- Verification: `lyrics.test.ts` 16/16, `lyricsSorona` 12/12, presentation suites 38/38, build PASS.

### 2026-11-11: line end timing, multi-script romanization, hierarchy, dock

- **Line end.** `endTimestampMs` emitted by binimum, TTML, and Enhanced LRC; sanitizer preserves it; `resolveLineEndMs` rejects invalid declared ends. Tests: 14/14 and 14/14.
- **Romanization.** Hangul, Cyrillic, and Greek transliteration with case preservation. Tests: 13/13. Hanzi-only and binimum furigana remain unsupported.
- **Hierarchy.** Verified through CDP computed styles in both lead modes; translation animation disabled; inactive alpha 0.55 via the container-scoped custom property.
- **Dock.** `LyricsDock.tsx` added with offset batching fixed through functional updates (four same-tick clicks reach +1.0 s). `.sorona-fullscreen-lyrics` gains `position: relative`.
- Verification: typecheck clean, 88/88 combined suites, `lyrics.test.ts` 20/20, build PASS.

### 2026-11-11: shared sync offset across surfaces

- `lyricsDisplaySettingsStore.ts`: new `syncOffsetSec` (limit 5 s, step 0.25 s), `clampLyricsSyncOffsetSec`, `setSyncOffsetSec` (value or updater), normalized on load and reset with defaults.
- `getCompensatedLyricsTime` and `getLyricsLineSeekTimeSeconds` accept the offset; existing call sites stay valid.
- Wired through `SoronaLyricsStage` (pane and fullscreen), `SoronaLyricsView`, `BraccatoLyrics` (store fallback), `TransportLyricsShelf`, `InfoSidebar`, `RightSidebar`, `FullscreenMode` lyric band, and `LyricsPopoutApp`.
- Tests: new offset cases in `lyricsPresentation.test.ts` and store clamp tests. Typecheck clean, combined suites 70/70, adversarial 11/11 and 20/20, `lyrics.test.ts` 20/20, build PASS.
- CDP check on a second instance: `/lyrics` dock wrote `syncOffsetSec: 0.2` to `astra-lyrics-display-settings-v1`; the stage pane dock opened at that persisted value and a click moved it to 0.45; reset returned it to 0.

---

## 10. Handoff notes

- The workspace is not a git repository. Back up and make deliberate edits.
- Never pipe source files through `Select-Object -Unique`; it has corrupted a renderer file before.
- PowerShell: chain with `;`, not `&&`. Use the Grep tool for source search.
- After any renderer rebuild, reload the window; Electron caches old CSS.
- A running elevated instance cannot be stopped from a normal shell. Restart Astra to pick up new bundles.
- Verification instance pattern:
  ```
  npx electron . --user-data-dir=C:\Users\AAA\AppData\Local\Temp\opencode\astra-verify --remote-debugging-port=9222
  ```
  Copy `library.db*` into the temp profile to reuse the library, then drive the page over CDP.
- Providers are unreachable in this environment and local library lyrics are empty, so lyric text checks rely on synthetic Braccato markup plus computed styles.
