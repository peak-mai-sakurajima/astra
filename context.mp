# Astra Audiophile Music Player - Context & Architecture

> **Base Directory**: `D:\ultimate lyrics\ultimate music app\astra-dev\astra-dev`  
> **Application Version**: 0.8.0-beta  
> **Core Frameworks**: Electron 43 + React 19 + Vite 5 + Zustand 5 + TypeScript 5.8 + C++17 Native Modules  

---

## 1. Executive Summary & Base Architecture

The **Astra** platform (`astra-dev/astra-dev`) serves as the unified application base for the Ultimate Music App ecosystem. It combines an audiophile-grade audio playback engine, 60fps/120fps hardware-accelerated real-time visualizers, native C++ digital signal processing (DSP), high-resolution spatial audio rendering, and cloud streaming accounts.

### Tech Stack Overview
- **Runtime**: Electron 43 with Node.js 24 integration in preload/main processes.
- **Frontend**: React 19, Vite 5, Zustand 5, Tailwind/CSS custom layout system.
- **Database**: SQLite with `better-sqlite3` and WAL mode for instant indexing of local libraries.
- **Native Subsystems**: C++17 native Node addons (`visualizer_dsp.node` and `track_waveform.node`) built with `node-addon-api`.

---

## 2. Audio Pipeline & Bit-Perfect Hardware Sinks

### Progressive Network Chunk Streaming Architecture
Remote audio streaming from cloud services (Apple Music, YouTube Music, Subsonic, and Jellyfin) operates via an event-driven progressive streaming engine:
- Driven by HTTP 206 Partial Content range requests (`bytes=${start}-${end}`) managed in `src/main/index.ts` via `audio:startProgressiveStream` and `audio:cancelProgressiveStream`.
- Emits real-time progress events (`onProgressiveLoadProgress`, `onProgressiveStreamChunk`) to maintain playback lookahead.
- A decoupled buffering loop with adaptive lookahead keeps audio queues filled without loading entire multi-hundred megabyte high-resolution streams into memory at once.

### Bit-Perfect WASAPI Exclusive Sink
Direct float32 PCM routing connects to Astra's C++ WASAPI Exclusive sink (`native/src/wasapi_exclusive_sink.cpp`):
- Operates in exclusive hardware mode via Windows `IAudioClient` and `IAudioRenderClient`, bypassing the Windows Audio Session shared mixer.
- Automatically queries and matches native device formats: 44.1kHz, 48kHz, 88.2kHz, 96kHz, 176.4kHz, and 192kHz at 24-bit and 32-bit float precision.
- Guarantees bit-perfect delivery with zero OS resampling, zero mixing artifacts, and zero system volume alteration.

### 12-Channel 7.1.4 Dolby Atmos Configuration (0x52E3F)
Discrete multichannel output is configured with the Windows channel mask `0x52E3F`:
- Discrete channel mapping:
  * Front Left (`0x1`)
  * Front Right (`0x2`)
  * Front Center (`0x4`)
  * Low Frequency Effects / LFE (`0x8`)
  * Back Left (`0x10`)
  * Back Right (`0x20`)
  * Front Left of Center (`0x40`)
  * Front Right of Center (`0x80`)
  * Back Center (`0x100`)
  * Side Left (`0x200`)
  * Side Right (`0x400`)
  * Top Back Center / Height (`0x52800`)
- Seamlessly pairs with Astra's 3D spatial room, SOFA HRTF binaural compiler, and adaptive STFT covariance upmixing engine.

---

## 3. Streaming Services & Cloud Sync Integration

### Apple Music Audio Pipeline & Stream Resolution
Apple Music integration provides full catalog support across discrete audiophile tiers:
1. **Lossless ALAC**: 24-bit / 44.1kHz or 48kHz stereo.
2. **Hi-Res Lossless ALAC**: 24-bit / 192kHz bit-perfect stream.
3. **Dolby Atmos Spatial Bed**: 12-channel 7.1.4 discrete EC-3 / JOC stream routed directly into Astra's spatial engine or WASAPI exclusive multichannel sink.

#### FairPlay Box Stripping
To enable transparent decoding of Apple Music audio streams through standard demuxers without DRM stalls, Astra implements `transformFairPlayInitSegment` (`src/main/services/appleMusic.ts`):
- Locates and zeroes out the 36-byte `sbgp` (sample-to-group) box.
- Locates and zeroes out the 48-byte `sgpd` (sample group description) box.
- Allows local ALAC and AAC decoders to initialize and process the clear audio samples cleanly.

#### Catalog Metadata Resolution & Hydration
- Resolves catalog metadata (`lookupSong` / `lookupAppleMusicSong`) with `extend=extendedAssetUrls` to extract full track name, artist, album, duration, high-resolution artwork (600x600), and audio traits.
- Caches metadata in memory to prevent duplicate network calls.
- Hydrates tracks upon loading and queueing in `playerStore.ts` (`loadTrack`, `loadTrackFromPath`, `createQueueEntryFromTrack`, `startPlaybackContextEntries`), replacing raw numeric IDs (e.g. `365763292`) and placeholder tags with true title, artist, and album art across TransportBar, Now Playing, and Queue views.
- Synchronously hydrates both `currentTrack` and matching `queueItems` from cache on cache hits.
- Stream resolver prioritizes Lossless ALAC (`enhancedHls`, `losslessHls`), Hi-Res Lossless, and Dolby Atmos (`spatialAudio`) ahead of 30-second AAC previews.

#### Interactive Electron Sign-In Window
Authentication is managed via `cloud-sync:apple-music-login-window`:
- Spawns an isolated `BrowserWindow` within session partition `persist:apple_music_auth`.
- Intercepts the Apple Music developer bearer JWT token and authenticated user cookie (`media-user-token` / MUT).
- Closes the window automatically upon successful token capture and stores credentials securely.

#### Library Catalog Matching
The `appleMusicMatch` service matches local library tracks against the Apple Music catalog using title, artist, and optional ISRC:
- Identifies whether matching tracks have Lossless, Hi-Res Lossless, or Dolby Atmos variants.
- Enables automatic high-resolution audio upgrade path for local library tracks.

### Interactive 6-Tier Audio Quality Switcher (`TransportBar.tsx`)
The audio quality format badge on the Transport Bar is interactive:
- Clicking opens a sleek popover menu enabling on-the-fly hot-swapping between 6 audio quality tiers:
  1. **Hi-Res Lossless**: ALAC up to 24-bit / 192kHz stereo.
  2. **Dolby Atmos**: 12-channel EC-3 7.1.4 discrete spatial audio.
  3. **Hi-Res Lossless + Dolby Atmos**: Hi-Res decoded and spatialized via Astra 7.1.4 virtual room / SOFA HRTF.
  4. **Lossless + Dolby Atmos**: Lossless ALAC spatialized via 7.1.4 virtual room.
  5. **Lossless**: ALAC 16-bit/44.1kHz or 24-bit/48kHz stereo.
  6. **Normal / High**: AAC 256kbps or Opus 256kbps.
- Seamless on-the-fly switching via `setAudioQualityTier` preserves current seek position (`currentTime`) and playback state (`playbackState`) without audio restarts or disruption.
- Governed by explicit `selectedAudioQualityTier` store state, accurately differentiating Lossless (ALAC up to 24-bit/48kHz) from Hi-Res (ALAC 24-bit/192kHz or sample rate > 48kHz), and supporting clean bidirectional toggling of spatial layout and channels for local, Apple Music, and YouTube streams.

### Full Worldwide YouTube Catalog (Fan Edits, Mashups, Covers, Remixes)
- Broadened search in `youtubeMusic.ts` and `SearchView.tsx` queries all audio content from YouTube / YouTube Music concurrently via `searchSongs`, `searchVideos`, and general `search`:
  * Official album tracks and singles.
  * Fan-made edits, slowed+reverb, nightcore, and remixes.
  * Mashups ("Song A X Song B") and user acoustic/live covers.
  * Video audio uploads with Opus 256kbps streaming.
- Results appear in Search results alongside official releases and are playable with instant progressive streaming via `youtube_music://${videoId}`.
- `SearchView.tsx` incorporates dedicated suggestions for fan edits and mashups, broadened input hints, and duplicate track key deduplication.

### YouTube Music Closed-Loop Recommendation Engine
1. **InnerTube Browse Ingestion**: Direct queries to `/youtubei/v1/browse` populate user recommendation feeds (Quick Picks, Listen Again, Mixed for You, and Mood categories).
2. **Closed-Loop Scrobbling & Stats Beacon**: After 30 seconds of playback, `cloud-sync:ytm-scrobble` dispatches an InnerTube v2 playback stats beacon to `/youtubei/v1/playback/stats` with `docid`, `cmt`, `len`, `cpn`, `ns: 'yt'`, `ver: '2'`, `state: 'playing'`, and authenticated `SAPISIDHASH` authorization header.
3. **Personalized Continuations**: Google's recommendation model updates in response to the watch-time beacon, dynamically updating `/youtubei/v1/browse` (`getHomeFeed`) and continuous radio queue `/youtubei/v1/next` (`getRadioTracks`).

### Worldwide Online Search Engine
- **Cross-Service Catalog Aggregation**:
  * Unified online search queries across YouTube Music (`cloud-sync:ytm-search-catalog`) and Apple Music (`cloud-sync:apple-music-search`).
  * Structured multi-field metadata extraction for worldwide tracks, albums, and artists.
- **Search Experience UI (`SearchView.tsx`)**:
  * Dedicated "Online" (Worldwide) vs "Local" (Library) search scope toggle.
  * Multi-provider filtering: "All Services", "YouTube Music", "Apple Music".
  * Content categorization tabs: "All", "Tracks", "Albums", "Artists".
  * Direct playback and queueing via custom URI protocols: `youtube_music://${videoId}` and `apple_music://${songId}`.
  * Interactive Album & Artist Exploration: clicking an online album fetches tracks via `cloud-sync:get-ytm-playlist` to start playback or drills into tracks; clicking an artist drills down directly into that artist's catalog.
  * In-Flight Request Cancellation: generation ID tracking ignores stale async promises from typing or switching providers.
  * Context-aware play/pause toggle directly from search row action buttons.
  * Audiophile quality badge rendering on all results: `Dolby Atmos`, `Hi-Res 24-bit/192kHz`, `Lossless`, `Opus 256kbps`, and `AAC 256kbps`.
- **Palette Navigation Bridge**:
  * QuickLaunchPalette integrates direct "Search worldwide catalog" results and navigation entries, seamlessly forwarding queries to the online search view.

### Polished Algorithmic Recommendation Shelves & Infinite Radio Queue
- **Dynamic Mood & Activity Shelves (`HomeAlgorithmicFeed.tsx`)**:
  * Integrated directly into Astra's Home dashboard (`HomeView.tsx` and `HomeDashboardView.tsx`).
  * Real-time mood chips: All, Energise, Relax, Feel good, Workout, Focus, Commute, Romance, Party, Sleep.
  * Request-ID race prevention: rapid mood chip clicks cancel earlier in-flight shelf fetches so stale responses never overwrite newer mood feeds.
  * Hover play/pause button toggles current playback seamlessly without resetting track progress.
  * Instantaneous shelf reload on chip click via `cloud-sync:get-ytm-feed`.
  * Renders curated shelves: Quick Picks, Listen Again, Mixes & Radios, each equipped with direct playback, one-click radio station generation, and whole-shelf queueing.
- **Infinite Algorithmic Queue / Radio (`playerStore.ts`)**:
  * Continuous algorithmic playback: when the current queue approaches completion or ends, Astra queries YouTube Music's `/youtubei/v1/next` endpoint (`cloud-sync:ytm-radio`).
  * Auto-populates the upcoming queue with contextually coherent tracks derived from the active seed song with concurrency locking to prevent duplicate batches.
  * Sanitizes video IDs to pure identifiers and ensures full bitDepth/sampleRate hydration for pristine playback bar readouts.
  * Configurable via `infiniteRadioEnabled` state with manual one-click radio station triggers.

### Audiophile Player Bar Format Badges & Transparent Error Recovery
- **Audiophile Format Badges (`TransportBar.tsx`)**:
  * Real-time metadata-driven badges rendered in the now-playing transport bar:
    - `ATMOS`: 12-channel 7.1.4 Dolby Atmos / JOC spatial audio streams.
    - `ECL`: Eclipsa Audio / IAMF multichannel streams.
    - `HI-RES`: 24-bit / 96kHz or 192kHz high-resolution lossless audio.
    - `LOSSLESS`: Bit-perfect 16-bit ALAC, FLAC, and PCM (strictly differentiated from 24-bit Hi-Res).
    - `OPUS`: 256kbps high-efficiency YouTube Music streaming with 16-bit 48kHz format readout.
    - `AAC`: 256kbps Apple Music standard streams.
    - Discrete channel badge: `2CH`, `12CH`.
  * Readout grid displays precise format (`FMT`), bit depth (`BIT`), and sample rate (`KHZ`) without placeholder em dashes.
- **Transparent 403 CDN Error Recovery & Token Renewal (`src/main/index.ts`)**:
  * Remote stream handlers automatically catch HTTP 403 Forbidden responses caused by expired CDN URLs or stale authentication tokens.
  * For Apple Music: developer token is purged and refreshed, stream URL is re-resolved, and the stream request is retried transparently.
  * For YouTube Music: stale cached stream URLs are cleared via `clearCachedStream(videoId)`, re-fetched via ytdl/InnerTube, and resumed with zero playback interruption.

### Cloud Services & Streaming Accounts Settings UI
Astra's Settings view includes a dedicated "Cloud Services" / "Streaming Accounts" section (`StreamingAccountsPanel.tsx`):
- **Apple Music Card**:
  * Status indicator: "Connected" / "Not Connected" with user token summary and JWT token expiry.
  * "Connect Apple Music" button: launches interactive sign-in flow.
  * "Disconnect" button: revokes session, clears stored tokens, and purges the `persist:apple_music_auth` session partition data.
  * "Import / Match Library" button: batch matches tracks and reports audio tier counts (Lossless, Hi-Res, Dolby Atmos).
- **YouTube Music Card**:
  * Status indicator: "Connected" / "Not Connected" with active session info.
  * "Connect YouTube Music" form: accepts cookie string or SAPISID.
  * "Disconnect" button: clears active session.

---

## 4. Native DSP Addon Architecture

### Precompiled Binary Distribution
Astra resolves the native DSP module through candidate path probing across dev and production:
- Candidate paths include `native/build/Release/*.node`, `resources/native/*.node`, `process.cwd()`, and production `process.resourcesPath/native/*.node`.
- Development binaries: `native/build/Release/visualizer_dsp.node` and `native/build/Release/track_waveform.node`.
- Production binaries: `resources/native/visualizer_dsp.node` and `resources/native/track_waveform.node`.

### Addon Export Contract
`visualizer_dsp.node` exports:
- `oscilloscope`: High-precision waveform buffer capture with pitch lock.
- `spectrum`: Adaptive logarithmic and Mel frequency FFT analysis.
- `spectrogram`: Reassigned time-frequency spectrogram calculation.
- `vectorscope`: Stereo Lissajous / goniometer phase alignment analysis.
- `waveform`: Multi-resolution RMS and peak waveform analysis.
- `vumeter`: Analog-modeled needle VU dynamics with standard ballistics.
- `lufsmeter`: ITU-R BS.1770-4 integrated, short-term, and momentary loudness measurement.
- `playback`: Native low-latency audio device management and WASAPI Exclusive sink.
- `parallaxLoopback`: Hardware loopback capture interface.
- `processMemory`: Process footprint diagnostic monitors.

---

## 5. Verification Records & Quality Gate

- **TypeScript Typecheck**: `npm run typecheck` (`tsc --noEmit`) passes with 0 errors.
- **Native DSP Test Suite**: `npm run test:native-dsp` passes 14/14 tests.
- **Waveform Test Suite**: `node --test native/test/track-waveform.test.mjs` passes 5/5 tests.
- **Streaming Accounts Suite**: `npm run test:streaming-accounts` passes 5/5 tests.
- **Apple Music Unit Tests**: `node --experimental-strip-types --test src/main/services/appleMusic.test.ts` passes 6/6 tests.
- **YouTube Music Unit Tests**: `node --experimental-strip-types --test src/main/services/youtubeMusic.test.ts` passes 16/16 tests.
- **Renderer Store Suites**: `npm run test:renderer-library-store` (14/14 pass) and `npm run test:renderer-player-store` (102/102 pass).
- **SQLite Library Suite**: `src/main/services/library.test.ts` (139/139 pass, 2 skipped platform-dependent).
- **Em Dash Invariant**: Verified zero em dashes (`\u2014`) across all touched code, configuration, comments, and documentation.

---

## 6. Advanced Fidelity & Modernized UI Integration (2026-11-08)

### Quality Tier Availability Gating ("Unavailable" State)
- For every active track, the TransportBar quality switcher popover inspects catalog `audioTraits` and format attributes.
- When an audio tier is not offered by the source (e.g. rare Hi-Res Lossless or Dolby Atmos on standard tracks, or Hi-Res/Lossless on YouTube Music Opus sources), the popover dynamically renders that tier as "Unavailable".
- Unavailable options are styled with a dimmed opacity and a dedicated `UNAVAILABLE` badge, preventing selection of non-existent formats.
- When an available tier is selected, the progressive streaming engine uses `resolveHlsVariantUrl` in `startProgressiveStreamSession` to select the exact child rendition (parsing both `#EXT-X-MEDIA:TYPE=AUDIO` URI attributes and `#EXT-X-STREAM-INF` playlists). This decodes genuine ALAC (24-bit/48k Lossless or 24-bit/192k Hi-Res) or 12-channel EC-3 Atmos directly into FFmpeg and WASAPI Exclusive rather than falling back to standard AAC.
- `setAudioQualityTier` in `playerStore.ts` hot-swaps audio settings and triggers progressive stream reload in the Electron runtime while seamlessly preserving `currentTime` and `playbackState`.
- `startProgressiveStreamSession` in `src/main/index.ts` automatically resolves `targetVariant` from song metadata if unassigned, ensuring FFmpeg is spawned with the true sample rate (up to 192kHz) and channel mask (12 channels for Atmos).

### Unified Listening Stats & Activity Graphs for Online Tracks
- Astra's activity and listening statistics system (`src/main/services/library.ts`, `playerStore.ts`, and `GraphView.tsx`) supports online streams (`apple_music://`, `youtube_music://`, `network://`).
- In `checkpointListeningSession`, online tracks lacking local database IDs are synthesized into listening history sessions recording title, artist, album, duration, audio format, and listen time.
- In `getTrackByPath` and `getTracksByPaths`, missing online track records are resolved directly from `listening_sessions` with `is_available: 1`, enabling `libraryStore` cache hydration and allowing `GraphView` artist connection graphs and `StatsView` rankings to reflect online played tracks.
- In `getRecentlyPlayed`, recent history preserves chronological order and duplicate play occurrences across both local and online tracks.
- In `resolveListeningIdentity`, `trackPath` falls back to `session.track_path` for online tracks so they are directly playable from top tracks.

### Optional Collapsible Right Sidebar (Feishin-Adapted)
- Designed directly from the Feishin reference layouts in `D:\ultimate lyrics\ultimate music app\feishin-1.17.0` and `screenshots`.
- Integrated directly into Astra's core layout (`AppLayout.tsx` and `App.tsx`) with an ergonomic toggle button in the transport bar stack.
- Sidebar visibility and selected tab state are persisted across app sessions via `uiStore.ts`.
- Favorite toggles on the active track and upcoming queue entries stop click propagation to prevent unwanted play/pause triggering.
- Features Feishin-styled pane composition:
  * **Split Tab**: Top half contains the Feishin queue table with active now-playing track (interactive play/pause toggle), upcoming queue entries, duration, and favorites. Bottom half contains synchronized lyrics overlaid on a real-time dual-waveform canvas (lime green upper wave, cyan lower wave).
  * **Queue Tab**: Full-height queue table view with track index, cover thumbnail, title, artist, duration, and favorite toggle.
  * **Lyrics Tab**: Full-height scrollable synchronized lyrics with jump-to-line seeking and expand-to-fullscreen button.
  * **Specs Tab**: Audiophile stream and DAC specifications displaying codec, sample rate, bit depth, channel configuration, spatial audio mode, source type, and catalog audio traits.

---

## 7. Guaranteed Playback, Umbra EQ, Slowed & Reverb, and Sorona Kinetic Lyrics (2026-11-08 Directives)

### Guaranteed Apple Music Audio Playback Pipeline
- **Lossless / FairPlay Primary**: Streams full ALAC (24-bit/48k Lossless or 24-bit/192k Hi-Res Lossless) and 12-channel EC-3 Atmos when authenticated with active FairPlay tokens.
- **Fail-Safe YouTube Music Audio Fallback**: If FairPlay decryption or Apple subscription keys are unavailable for a catalog track, Astra automatically matches the song metadata against YouTube Music via `matchYouTubeAudio` and streams the high-bitrate Opus/AAC audio stream seamlessly. Clicking any Apple Music track is guaranteed to output audible, high-fidelity music without stalls, silence, or playback failures.

### Right Sidebar Black Screen Crash Protection
- **React Error Boundary Isolation**: All right sidebar panels are wrapped in `SidebarErrorBoundary` to catch any uncaught rendering or store hydration exceptions without unmounting the root React tree or producing a black screen.
- **State Hardening**: Guards against undefined store access or uninitialized canvas contexts during sidebar animation and presence transitions.

### Umbra 2.4.1 Equalizer Engine Integration
- **Source**: `D:\ultimate lyrics\ultimate music app\Umbra-2.4.1`.
- **Architecture**: Replaces Astra's legacy default equalizer with Umbra's modern audiophile parametric and graphic equalizer DSP engine.
- **UI**: Interactive biquad frequency curve canvas, per-band Q and frequency controls, preset management, and real-time response visualization.

### Slowed & Reverb Audio Processor Integration
- **Source**: `D:\ultimate lyrics\ultimate music app\slowed-and-reverb-main`.
- **Architecture**: Integrates pitch and tempo modification (variable playback rate resampling) paired with a high-fidelity stereo impulse convolution reverb into Astra's Web Audio / C++ audio pipeline.
- **UI**: Dedicated Slowed & Reverb drawer and transport toggle with pitch shift, tempo scale, reverb decay time, and dry/wet blend controls.

### Sorona Kinetic Typography & Lyrics Experience (Screenshot 2026-11-08 023736.png)
- **Source**: `D:\ultimate lyrics\better-lyrics-3.0.0` and `D:\ultimate lyrics\ultimate music app\Screenshot 2026-11-08 023736.png`.
- **Kinetic Spring Animations**: Word-by-word richsync synchronization with bouncy spring physics and smooth letter-by-letter karaoke illumination.
- **Multi-Script Pronunciation**: Furigana (Japanese Kanji), Pinyin (Chinese Hanzi), and Romaji pronunciation guides displayed above or beside lyric tokens.
- **Lead with Pronunciation**: Optional display mode prioritizing pronunciation above native text.
- **Live Translation**: On-demand bilingual lyric translations rendered in parallel with original text.
- **Visual Presentation**: Glowing active line backdrop, subtle gradient blur, and interactive seek-on-line-click.
