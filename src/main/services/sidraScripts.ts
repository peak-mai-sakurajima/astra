// Audited non-DRM renderer scripts and CSS ported from Sidra 1.3.5.
// Stored as inline strings so dev and packaged ASAR builds never fail on missing unpacked files.

export const SIDRA_AUTH_FRAME_LOG_PREFIX = '[sidra] auth-frame hide:'

export const SIDRA_PASSKEY_CONTAINER_SELECTORS: readonly string[] = [
  '[class*="passkey-option" i]',
  '[class*="passkey-section" i]',
  '[class*="passkey-container" i]',
  '[class*="iphone-signin" i]',
  '[class*="cross-device" i]',
  '[data-component-name*="passkey" i]',
  '[data-testid*="passkey" i][role="group"]'
]

export const SIDRA_STYLE_FIX_CSS = `
[data-testid="native-cta"],
[data-testid="native-cta-button"],
[class*="native-upsell"] {
  display: none !important;
}

#navigation > div.navigation__native-cta {
  display: block !important;
}
#navigation > div.navigation__native-cta > div:not([data-testid="native-cta"]) {
  display: block !important;
}
[data-testid="auth-content"],
[data-testid="account-menu"] {
  display: block !important;
}

[class*="upsell-banner"] {
  display: none !important;
}
`

// Keep container hiding in the script so shared login inputs remain visible.
const SIDRA_AUTH_STYLE_FIX_CSS = `
button[data-component-name*="iphone" i],
button[data-component-name*="cross-device" i],
button[data-testid*="passkey" i],
button[data-testid*="iphone" i],
button[aria-label*="iPhone" i],
button[aria-label*="passkey" i],
button[id*="passkey" i],
button[id*="iphone" i],
[class*="passkey" i] > button {
  display: none !important;
}
`

export function buildSidraAuthFrameScript(): string {
  const configJson = JSON.stringify({
    css: SIDRA_AUTH_STYLE_FIX_CSS,
    containerSelectors: SIDRA_PASSKEY_CONTAINER_SELECTORS,
    logPrefix: SIDRA_AUTH_FRAME_LOG_PREFIX
  })

  return `(() => {
  const CONFIG = ${configJson};
  const sharedContainers = CONFIG.containerSelectors;
  const SCRIPT_ONLY_CONTAINERS = ['[class*="passkey" i]', '[class*="iphone" i]', '[role="group"]', 'fieldset'];
  const STYLE_ID = 'sidra-auth-fix';
  const TEXT_RE = /(sign in with )?iphone|passkey/i;
  const CAPTION_RE = /requires .{0,30}(ios|iphone|ipad)|(ios|ipados) ?\\d+ or later/i;
  const CONTAINER_SELECTOR = sharedContainers.concat(SCRIPT_ONLY_CONTAINERS).join(', ');
  const CAPTION_TAGS = 'p, small, span, div';
  const CAPTION_MAX_LEN = 200;
  const hiddenElements = window.__sidraAuthFixHiddenElements || new WeakMap();
  window.__sidraAuthFixHiddenElements = hiddenElements;

  const root = document.head || document.documentElement;
  if (root) {
    const existing = document.getElementById(STYLE_ID);
    if (existing) existing.remove();
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CONFIG.css;
    root.appendChild(style);
  }

  function isHidden(el) {
    return el.style && el.style.display === 'none';
  }

  function hideEl(el) {
    if (isHidden(el)) return;
    hiddenElements.set(el, {
      value: el.style.getPropertyValue('display'),
      priority: el.style.getPropertyPriority('display')
    });
    el.style.setProperty('display', 'none', 'important');
  }

  function canHideContainer(el) {
    return el !== document.body && el !== document.documentElement
      && !el.matches('input') && !el.querySelector('input');
  }

  function restoreInputContainers() {
    for (const input of document.querySelectorAll('input')) {
      for (let el = input; el; el = el.parentElement) {
        const original = hiddenElements.get(el);
        if (!original) continue;
        if (isHidden(el) && el.style.getPropertyPriority('display') === 'important') {
          el.style.setProperty('display', original.value, original.priority);
        }
        hiddenElements.delete(el);
      }
    }
  }

  function hideContainerFor(btn) {
    const container = btn.closest(CONTAINER_SELECTOR);
    if (container && canHideContainer(container)) {
      hideEl(container);
      return 1;
    }
    let parent = btn.parentElement;
    for (let depth = 0; depth < 2 && parent; depth++) {
      if (parent === document.body || parent === document.documentElement) break;
      const text = (parent.textContent || '').trim();
      if (text && CAPTION_RE.test(text) && canHideContainer(parent)) {
        hideEl(parent);
        return 1;
      }
      parent = parent.parentElement;
    }
    return 0;
  }

  function runHidePasses() {
    restoreInputContainers();
    let buttonsHidden = 0;
    let containersHidden = 0;
    for (const el of document.querySelectorAll('button')) {
      const text = (el.textContent || '').trim();
      if (text && TEXT_RE.test(text)) {
        hideEl(el);
        buttonsHidden++;
        containersHidden += hideContainerFor(el);
      }
    }
    for (const el of document.querySelectorAll(sharedContainers.join(', '))) {
      if (isHidden(el) || !canHideContainer(el)) continue;
      hideEl(el);
      containersHidden++;
    }
    let captionsHidden = 0;
    for (const el of document.querySelectorAll(CAPTION_TAGS)) {
      if (isHidden(el)) continue;
      const text = (el.textContent || '').trim();
      if (!text || text.length > CAPTION_MAX_LEN) continue;
      if (!CAPTION_RE.test(text)) continue;
      if (el.querySelector('input, button, a[href]')) continue;
      hideEl(el);
      captionsHidden++;
    }
    return { buttonsHidden, captionsHidden, containersHidden };
  }

  const result = runHidePasses();
  if (!window.__sidraAuthFixInstalled) {
    window.__sidraAuthFixInstalled = true;
    const target = document.body || document.documentElement;
    if (target && typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(() => { runHidePasses(); });
      observer.observe(target, { childList: true, subtree: true });
    }
  }
  const cssRuleCount = CONFIG.css.split('}').length - 1;
  console.info(CONFIG.logPrefix + ' ' + cssRuleCount + ' CSS rules injected, ' + result.buttonsHidden + ' buttons hidden, ' + result.captionsHidden + ' captions hidden, ' + result.containersHidden + ' containers hidden');
})();`
}

export function buildSidraNavBarScript(labels?: { back: string; forward: string; reload: string }): string {
  const navLabels = JSON.stringify(labels ?? { back: 'Back', forward: 'Forward', reload: 'Reload' })
  return `(() => {
  if (document.getElementById('sidra-nav-buttons')) return;
  const LABELS = ${navLabels};
  const logoEl = document.querySelector('.navigation__header .logo');
  if (!logoEl) return;

  logoEl.setAttribute('style', 'display: flex !important; align-items: center !important; justify-content: space-between !important');
  const container = document.createElement('div');
  container.id = 'sidra-nav-buttons';
  container.setAttribute('style', 'position: relative !important; z-index: 1 !important; display: flex !important; align-items: center !important; gap: 0 !important; margin-left: auto !important; pointer-events: auto !important');

  function sendToMain(channel) {
    const bridge = window.AMWrapper;
    if (!bridge || !bridge.ipcRenderer) return;
    bridge.ipcRenderer.send(channel);
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const IDLE_COLOR = 'var(--systemPrimary, #ffffff)';
  const HOVER_COLOR = 'var(--keyColor, #fa586a)';

  const BUTTONS = [
    { label: LABELS.back, channel: 'nav:back', icon: [['polyline', { points: '15 20 9 12 15 4' }]] },
    { label: LABELS.forward, channel: 'nav:forward', icon: [['polyline', { points: '9 4 15 12 9 20' }]] },
    { label: LABELS.reload, channel: 'nav:reload', icon: [['polyline', { points: '23 4 23 10 17 10' }], ['path', { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' }]] }
  ];

  function paintButton(button, color, opacity) {
    button.style.setProperty('opacity', opacity, 'important');
    button.style.setProperty('color', color, 'important');
    const svg = button.querySelector('svg');
    if (svg) svg.style.setProperty('stroke', color, 'important');
  }

  for (const spec of BUTTONS) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', IDLE_COLOR);
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    for (const [tag, attrs] of spec.icon) {
      const child = document.createElementNS(SVG_NS, tag);
      for (const key of Object.keys(attrs)) child.setAttribute(key, attrs[key]);
      svg.appendChild(child);
    }
    const btn = document.createElement('button');
    btn.setAttribute('aria-label', spec.label);
    btn.setAttribute('style', 'background: none !important; border: none !important; cursor: pointer !important; padding: 6px !important; border-radius: 6px !important; display: flex !important; align-items: center !important; justify-content: center !important; color: ' + IDLE_COLOR + ' !important; opacity: 0.7 !important; transition: opacity 0.15s ease, color 0.15s ease !important');
    btn.appendChild(svg);
    btn.addEventListener('mouseenter', function () { paintButton(this, HOVER_COLOR, '1'); });
    btn.addEventListener('mouseleave', function () { paintButton(this, IDLE_COLOR, '0.7'); });
    btn.addEventListener('click', function () { sendToMain(spec.channel); });
    container.appendChild(btn);
  }

  logoEl.appendChild(container);
})();`
}

export function buildSidraMusicKitHookScript(
  documentGeneration: number,
  serviceHosts: readonly string[]
): string {
  const hostsJson = JSON.stringify(serviceHosts)
  const gen = Number.isSafeInteger(documentGeneration) ? documentGeneration : 0

  return `(() => {
  if (window.__sidraHookInjected) return;
  window.__sidraHookInjected = true;
  const injectedDocumentGeneration = ${gen};
  const serviceHosts = new Set(${hostsJson});

  const waitForMK = setInterval(() => {
    if (!window.MusicKit) return;
    let mk;
    try {
      mk = window.MusicKit.getInstance();
    } catch (_) {
      return;
    }
    clearInterval(waitForMK);

    let volumePollTimer = null;
    let documentActive = true;
    let instanceGeneration = 0;
    let wheelDelta = 0;
    let boundVolumeControl = null;
    const unsafeTimedText = /[\\u0000-\\u001f\\u007f-\\u009f\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]/u;

    window.addEventListener('pagehide', () => { documentActive = false; });
    window.addEventListener('pageshow', () => { documentActive = true; });

    function sendToMain(channel, payload) {
      const bridge = window.AMWrapper;
      if (!bridge || !bridge.ipcRenderer) return;
      bridge.ipcRenderer.send(channel, payload, injectedDocumentGeneration);
    }

    function effectiveDuration(instance) {
      const itemDurationMs = instance.nowPlayingItem?.attributes?.durationInMillis;
      const duration = Number.isFinite(instance.currentPlaybackDuration) && instance.currentPlaybackDuration > 0
        ? instance.currentPlaybackDuration
        : Number.isFinite(itemDurationMs)
          ? itemDurationMs / 1000
          : null;
      return Number.isFinite(duration) && duration > 0 && duration <= Number.MAX_SAFE_INTEGER / 1000000
        ? duration
        : null;
    }

    function reportPositionState(instance) {
      const sink = typeof navigator !== 'undefined' && navigator.mediaSession && typeof navigator.mediaSession.setPositionState === 'function'
        ? navigator.mediaSession
        : null;
      if (!sink) return;
      const duration = effectiveDuration(instance);
      const position = instance.currentPlaybackTime;
      if (duration === null || !Number.isFinite(position) || position < 0) {
        try { sink.setPositionState(); } catch (_) {}
        return;
      }
      try {
        sink.setPositionState({ duration, playbackRate: 1, position: Math.min(position, duration) });
      } catch (_) {}
    }

    function whileHooked(instance, listener) {
      return (...args) => {
        if (window.__sidraHookedMk !== instance) return;
        listener(...args);
      };
    }

    function serialiseItem(item, occurrenceId) {
      const pp = item.attributes?.playParams;
      return {
        occurrenceId,
        name: item.attributes?.name,
        albumName: item.attributes?.albumName,
        artistName: item.attributes?.artistName,
        durationInMillis: item.attributes?.durationInMillis,
        genreNames: item.attributes?.genreNames,
        artworkUrl: item.attributes?.artwork?.url?.replace('{w}', '512').replace('{h}', '512'),
        trackId: item.id,
        trackNumber: item.attributes?.trackNumber,
        url: item.attributes?.url,
        discNumber: item.attributes?.discNumber,
        composerName: item.attributes?.composerName,
        releaseDate: item.attributes?.releaseDate,
        playParams: pp ? { catalogId: pp.catalogId, globalId: pp.globalId, kind: pp.kind, isLibrary: pp.isLibrary } : undefined,
        sourceHost: window.location.hostname
      };
    }

    function stopVolumePoll() {
      if (volumePollTimer === null) return;
      clearInterval(volumePollTimer);
      volumePollTimer = null;
    }

    function attachToInstance(instance) {
      window.__sidraHookedMk = instance;
      const instanceId = ++instanceGeneration;
      const occurrences = new WeakMap();
      let nextOccurrence = 0;

      function occurrenceId(item) {
        if (!item || typeof item !== 'object') return null;
        if (!occurrences.has(item)) {
          occurrences.set(item, 'd' + injectedDocumentGeneration + '_i' + instanceId + '_o' + (++nextOccurrence));
        }
        return occurrences.get(item);
      }

      let lastCapabilities = '';
      function reportCapabilities(item) {
        if (window.__sidraHookedMk !== instance) return;
        const currentItem = item === undefined ? instance.nowPlayingItem : item;
        const duration = currentItem ? effectiveDuration(instance) : null;
        const capabilities = {
          canPlay: Boolean(currentItem) && typeof instance.play === 'function',
          canPause: Boolean(currentItem) && typeof instance.pause === 'function',
          canSeek: !currentItem || typeof instance.seekToTime !== 'function' ? false : duration === null ? null : true,
          durationUs: duration === null ? null : Math.trunc(duration * 1000000)
        };
        const serialized = JSON.stringify(capabilities);
        if (serialized === lastCapabilities) return;
        lastCapabilities = serialized;
        sendToMain('playbackCapabilitiesDidChange', capabilities);
      }

      function reportPlaybackState(evt) {
        const state = evt?.state;
        sendToMain('playbackStateDidChange', {
          status: state === window.MusicKit.PlaybackStates.playing,
          state
        });
        reportCapabilities();
      }

      function reportNowPlaying(evt) {
        const item = evt?.item ?? null;
        reportCapabilities(item);
        if (!item) {
          sendToMain('nowPlayingItemDidChange', null);
          reportPositionState(instance);
          return;
        }
        sendToMain('nowPlayingItemDidChange', serialiseItem(item, occurrenceId(item)));
      }

      stopVolumePoll();
      instance.addEventListener('playbackStateDidChange', whileHooked(instance, reportPlaybackState));
      instance.addEventListener('nowPlayingItemDidChange', whileHooked(instance, reportNowPlaying));
      instance.addEventListener('timedMetadataDidChange', whileHooked(instance, (metadata) => {
        if (instance.nowPlayingItem?.attributes?.playParams?.kind !== 'radioStation') return;
        const title = typeof metadata?.title === 'string' ? metadata.title.trim() : '';
        const artist = typeof metadata?.performer === 'string' ? metadata.performer.trim() : '';
        if (!title || !artist || title.length > 512 || artist.length > 512) {
          sendToMain('timedMetadataDidChange', null);
          return;
        }
        const album = typeof metadata?.album === 'string' ? metadata.album.trim() : undefined;
        const adamIds = metadata?.storefrontAdamIds && typeof metadata.storefrontAdamIds === 'object' && !Array.isArray(metadata.storefrontAdamIds)
          ? [...new Set(Object.values(metadata.storefrontAdamIds)
              .filter((v) => typeof v === 'string')
              .map((v) => v.trim())
              .filter((v) => v !== '' && v.length <= 128 && !unsafeTimedText.test(v)))]
          : [];
        const catalogId = adamIds.length === 1 ? adamIds[0] : null;
        sendToMain('timedMetadataDidChange', {
          name: title,
          artistName: artist,
          albumName: album !== undefined && album.length <= 512 && !unsafeTimedText.test(album) ? album : undefined,
          trackId: catalogId ?? undefined,
          playParams: catalogId ? { catalogId, kind: 'song' } : undefined
        });
      }));
      instance.addEventListener('playbackTimeDidChange', whileHooked(instance, () => {
        sendToMain('playbackTimeDidChange', instance.currentPlaybackTime * 1000000);
        reportPositionState(instance);
      }));
      instance.addEventListener('repeatModeDidChange', whileHooked(instance, () => {
        sendToMain('repeatModeDidChange', instance.repeatMode);
      }));
      instance.addEventListener('shuffleModeDidChange', whileHooked(instance, () => {
        sendToMain('shuffleModeDidChange', instance.shuffleMode);
      }));

      let lastVolume = instance.volume;
      sendToMain('volumeDidChange', lastVolume);
      instance.addEventListener('playbackVolumeDidChange', whileHooked(instance, () => {
        lastVolume = instance.volume;
        sendToMain('volumeDidChange', instance.volume);
      }));
      volumePollTimer = setInterval(() => {
        if (!documentActive || window.__sidraHookedMk !== instance) return;
        reportCapabilities();
        const v = instance.volume;
        if (v !== lastVolume) {
          lastVolume = v;
          sendToMain('volumeDidChange', v);
        }
      }, 250);

      reportNowPlaying({ item: instance.nowPlayingItem ?? null });
      reportPlaybackState({ state: instance.playbackState ?? (instance.isPlaying ? window.MusicKit.PlaybackStates.playing : 0) });
      sendToMain('playbackTimeDidChange', (instance.currentPlaybackTime || 0) * 1000000);
      sendToMain('repeatModeDidChange', instance.repeatMode);
      sendToMain('shuffleModeDidChange', instance.shuffleMode);

      let queueTask = Promise.resolve();
      const runPlayback = (op) => {
        queueTask = queueTask.then(() => {
          if (!documentActive || window.__sidraHookedMk !== instance) return;
          return op();
        }).catch(() => {});
        return queueTask;
      };

      window.__sidra = {
        play: () => runPlayback(() => instance.play()),
        pause: () => runPlayback(() => instance.pause()),
        stop: (requestId) => runPlayback(async () => {
          await instance.pause();
          if (instance.nowPlayingItem && effectiveDuration(instance) !== null && typeof instance.seekToTime === 'function') {
            await instance.seekToTime(0);
          }
          if (Number.isSafeInteger(requestId) && requestId > 0) {
            sendToMain('playbackStopped', { requestId, success: true });
          }
        }),
        playPause: () => runPlayback(() => (instance.isPlaying ? instance.pause() : instance.play())),
        next: () => runPlayback(() => instance.skipToNextItem()),
        previous: () => runPlayback(() => instance.skipToPreviousItem()),
        seek: (secs) => runPlayback(() => instance.seekToTime(secs)),
        setVolume: (v) => { instance.volume = Math.max(0, Math.min(1, v)); },
        setRepeat: (m) => { instance.repeatMode = m; },
        setShuffle: (m) => { instance.shuffleMode = m; },
        openUri: (uri) => runPlayback(async () => {
          const url = new URL(uri);
          if (url.protocol !== 'https:' || !serviceHosts.has(url.hostname) || url.origin !== window.location.origin || url.username || url.password) {
            return;
          }
          await instance.setQueue({ url: url.href, startPlaying: true });
        })
      };

      sendToMain('hookReady', injectedDocumentGeneration);
    }

    function attachSafely(instance) {
      try {
        attachToInstance(instance);
      } catch (err) {
        console.error('[Sidra] failed to attach to MusicKit', err);
      }
    }

    const COMMANDS = new Set(['play', 'pause', 'stop', 'playPause', 'next', 'previous', 'seek', 'setVolume', 'setRepeat', 'setShuffle', 'openUri']);
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== window.location.origin || !event.data || event.data.type !== 'sidra:command') return;
      const channel = String(event.data.channel || '');
      const method = channel.replace('player:', '');
      if (!COMMANDS.has(method)) return;
      if (typeof window.__sidra?.[method] === 'function') {
        window.__sidra[method](...(Array.isArray(event.data.args) ? event.data.args : []));
      }
    });

    attachSafely(mk);

    function onVolumeWheel(event) {
      if (event.ctrlKey) return;
      event.preventDefault();
      const hookedMk = window.__sidraHookedMk;
      if (!hookedMk) return;
      const direction = Math.sign(event.deltaY);
      if (direction !== 0 && direction !== Math.sign(wheelDelta)) wheelDelta = 0;
      wheelDelta += event.deltaY;
      const steps = Math.trunc(wheelDelta / 100);
      if (steps === 0) return;
      wheelDelta -= steps * 100;
      const volume = hookedMk.volume - steps * 0.05;
      hookedMk.volume = Math.min(1, Math.max(0, Math.round(volume * 100) / 100));
    }

    window.addEventListener('pointerover', (event) => {
      const target = event.target;
      if (typeof target?.closest !== 'function') return;
      const control = target.closest('.chrome-volume');
      if (!control || control === boundVolumeControl) return;
      if (boundVolumeControl) boundVolumeControl.removeEventListener('wheel', onVolumeWheel);
      boundVolumeControl = control;
      control.addEventListener('wheel', onVolumeWheel, { passive: false });
    }, { passive: true });

    setInterval(() => {
      try {
        const currentMk = window.MusicKit.getInstance();
        if (currentMk !== window.__sidraHookedMk && typeof currentMk.addEventListener === 'function') {
          attachSafely(currentMk);
        }
      } catch (_) {}
    }, 5000);
  }, 500);
})();`
}

export const SIDRA_FAST_PLAYLIST_QUEUE_SCRIPT = `(() => {
  if (window.__sidraFastQueueInjected) return;
  window.__sidraFastQueueInjected = true;
  const PAGE_SIZE = 100;
  const FETCH_CONCURRENCY = 8;
  const MAX_LISTS = 20;
  const MAX_BYTES = 5 * 1024 * 1024;
  const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  const STORAGE_TIMEOUT_MS = 3000;
  const PLAYLIST_PATH = /\\/library\\/playlist\\/(p\\.[^/?#]+)/;
  const HANDLED_OPTIONS = new Set(['context', 'parameters', 'playlists', 'startPlaying', 'startWith']);
  const inflight = new Map();
  const tooLarge = new Set();
  const installed = new WeakSet();
  let database;
  let pruned;
  let queueGeneration = 0;
  let accountGeneration = 0;
  let prewarmedPath = '';

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const retry = (request) => request().catch(request);
  const ok = ({ data }) => {
    if (data.errors && data.errors[0].status !== '404') throw new Error('request failed');
    return data;
  };

  function openDatabase() {
    database ||= new Promise((resolve) => {
      const fail = () => { database = undefined; resolve(); };
      try {
        const open = indexedDB.open('sidra-fast-queue', 3);
        open.onupgradeneeded = () => {
          for (const name of [...open.result.objectStoreNames]) open.result.deleteObjectStore(name);
          for (const name of ['meta', 'lists']) open.result.createObjectStore(name, { keyPath: 'id' });
        };
        open.onsuccess = () => {
          const db = open.result;
          db.onclose = () => { database = undefined; };
          db.onversionchange = () => { db.close(); database = undefined; };
          resolve(db);
        };
        open.onerror = open.onblocked = fail;
      } catch (_) { fail(); }
    });
    return database;
  }

  function withStore(mode, work) {
    const run = openDatabase().then((db) => db && new Promise((resolve) => {
      let tx;
      try {
        tx = db.transaction(['meta', 'lists'], mode);
        const value = work(tx.objectStore('meta'), tx.objectStore('lists'));
        tx.oncomplete = () => resolve({ value });
        tx.onabort = tx.onerror = () => resolve();
      } catch (_) {
        tx?.abort();
        resolve();
      }
    }));
    return Promise.race([run, wait(STORAGE_TIMEOUT_MS)]);
  }

  const isExpired = (saved = 0) => Math.abs(Date.now() - saved) > MAX_AGE_MS;

  function prune(meta, lists, keep) {
    const request = meta.getAll();
    request.onsuccess = () => {
      let count = 0;
      let bytes = 0;
      const newest = request.result.sort((a, b) => (b.id === keep) - (a.id === keep) || (b.saved || 0) - (a.saved || 0));
      for (const { id, saved = 0, size = 0 } of newest) {
        if (id !== keep && (isExpired(saved) || count >= MAX_LISTS || bytes + size > MAX_BYTES)) {
          meta.delete(id);
          lists.delete(id);
        } else {
          count += 1;
          bytes += size;
        }
      }
    };
    return request;
  }

  async function readSaved(id) {
    pruned ||= withStore('readwrite', (meta, lists) => prune(meta, lists)).then((done) => {
      if (!done) pruned = undefined;
      return done;
    });
    const read = await withStore('readonly', (meta, lists) => [meta.get(id), lists.get(id)]);
    const [meta, list] = read ? read.value.map((r) => r.result) : [];
    return meta && !isExpired(meta.saved) && list && Array.isArray(list.items)
      ? { version: meta.version, saved: meta.saved, items: list.items }
      : undefined;
  }

  function saveList(id, version, items) {
    const size = new TextEncoder().encode(JSON.stringify(items)).length;
    if (size > MAX_BYTES) return tooLarge.add(id);
    void withStore('readwrite', (meta, lists) => {
      meta.put({ id, version, saved: Date.now(), size });
      lists.put({ id, items });
      return prune(meta, lists, id);
    });
  }

  async function clearSaved() {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const cleared = await withStore('readwrite', (meta, lists) => (meta.clear(), lists.clear()));
      if (cleared) return;
      await wait(500);
    }
  }

  const isPlayable = (item) => Boolean(item && item.attributes && item.attributes.playParams);

  async function fetchTracks(mk, id) {
    const path = '/v1/me/library/playlists/' + id + '/tracks';
    const page = (offset) => retry(async () => ok(await mk.api.music(path, { limit: PAGE_SIZE, offset })));
    const first = await page(0);
    const total = (first.meta && first.meta.total) || 0;
    if (!total && first.next) throw new Error('playlist size unknown');
    const pages = [first.data];
    const offsets = [];
    for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) offsets.push(offset);
    const workers = Array.from({ length: FETCH_CONCURRENCY }, async () => {
      while (offsets.length) {
        const offset = offsets.shift();
        try {
          pages[offset / PAGE_SIZE] = (await page(offset)).data;
        } catch (error) {
          offsets.length = 0;
          throw error;
        }
      }
    });
    await Promise.all(workers);
    const all = pages.filter(Array.isArray).flat();
    if (all.length < total) throw new Error('playlist incomplete');
    return all.filter(isPlayable);
  }

  function fetchVersion(mk, id) {
    const path = '/v1/me/library/playlists/' + id;
    return retry(async () => {
      const [playlist, tracks] = (await Promise.all([mk.api.music(path), mk.api.music(path + '/tracks', { limit: 1 })])).map(ok);
      const lastModifiedDate = playlist.data[0].attributes.lastModifiedDate;
      const total = tracks.errors ? 0 : tracks.meta && tracks.meta.total;
      if (!lastModifiedDate || !Number.isInteger(total)) throw new Error('playlist version unknown');
      return lastModifiedDate + ':' + total;
    });
  }

  function currentList(mk, id) {
    const account = accountGeneration;
    const key = account + ':' + id;
    if (!inflight.has(key)) {
      const run = (async () => {
        const [saved, version] = await Promise.all([readSaved(id), fetchVersion(mk, id)]);
        if (saved && !isExpired(saved.saved) && saved.version === version) return saved.items;
        const items = await fetchTracks(mk, id);
        if (account === accountGeneration) saveList(id, version, items);
        return items;
      })().finally(() => inflight.delete(key));
      inflight.set(key, run);
    }
    return inflight.get(key);
  }

  function isLibraryPlaylistRequest(options) {
    if (window.__sidraFastQueueDisabled) return false;
    if (!options || typeof options !== 'object' || options.startPlaying === false) return false;
    if (!Object.keys(options).every((key) => HANDLED_OPTIONS.has(key))) return false;
    const { playlists, startWith } = options;
    if (!Array.isArray(playlists) || playlists.length !== 1) return false;
    if (typeof playlists[0] !== 'string' || !playlists[0].startsWith('p.')) return false;
    return startWith === undefined || (Boolean(startWith) && typeof startWith.id === 'string' && ['songs', 'playlists'].includes(startWith.type));
  }

  async function startPlaylist(mk, setQueue, options, generation) {
    const { playlists, startWith, ...rest } = options;
    const songId = startWith && startWith.type === 'songs' ? startWith.id : undefined;
    const shuffled = () => mk.shuffleMode === 1;
    if (songId && shuffled()) return setQueue(options);
    let items;
    try { items = await currentList(mk, playlists[0]); } catch (_) {}
    if (generation !== queueGeneration) return mk.queue;
    if (songId && shuffled()) return setQueue(options);
    const exact = items && items.length > 0 && new Set(items.map((item) => item.id)).size === items.length && (!songId || items.some((item) => item.id === songId));
    if (!exact) return setQueue(options);
    const startId = songId || (shuffled() ? undefined : items[0].id);
    try {
      const queue = await setQueue({ ...rest, items: structuredClone(items), ...(startId ? { startWith: startId } : {}) });
      if (!(mk.queue && mk.queue.length === 0)) return queue;
    } catch (_) {}
    return generation === queueGeneration ? setQueue(options) : mk.queue;
  }

  function install(mk) {
    if (installed.has(mk) || typeof mk.setQueue !== 'function') return;
    installed.add(mk);
    const setQueue = mk.setQueue.bind(mk);
    mk.setQueue = function (options) {
      const generation = ++queueGeneration;
      return isLibraryPlaylistRequest(options) ? startPlaylist(mk, setQueue, options, generation) : setQueue(options);
    };
    if (typeof mk.setStationQueue === 'function') {
      const orig = mk.setStationQueue.bind(mk);
      mk.setStationQueue = (...args) => { queueGeneration += 1; return orig(...args); };
    }
    if (typeof mk.unauthorize === 'function') {
      const orig = mk.unauthorize.bind(mk);
      mk.unauthorize = (...args) => {
        queueGeneration += 1;
        accountGeneration += 1;
        tooLarge.clear();
        void clearSaved();
        return orig(...args);
      };
    }
  }

  setInterval(() => {
    let mk;
    try { mk = window.MusicKit && window.MusicKit.getInstance(); } catch (_) { return; }
    if (!mk) return;
    install(mk);
    const path = window.location.pathname;
    if (path === prewarmedPath) return;
    prewarmedPath = path;
    const match = PLAYLIST_PATH.exec(path);
    if (match && !window.__sidraFastQueueDisabled && !tooLarge.has(match[1])) {
      currentList(mk, match[1]).catch(() => {});
    }
  }, 1000);
})();`
