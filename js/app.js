/**
 * YTM 靈動歌詞 — Main Application Controller
 */

import { parseYouTubeInput, buildShareUrl } from './url-parser.js';
import { resolveBestThumbnail, extractPaletteFromImage, applyAmbientPalette } from './color-engine.js';
import { parseTrackMetadata, searchLyricsForTrack, manualSearchLrclib, parseLyricsRecord } from './lrc-engine.js';
import { enrichLyrics, hashLyricsKey } from './translate-engine.js';
import { PlayerEngine } from './player-engine.js';
import { LyricsRenderer } from './renderer.js';

const SETTINGS_KEY = 'ytm_lyrics_settings_v1';
const OFFSETS_KEY = 'ytm_lyrics_offsets_v1';
const HISTORY_KEY = 'ytm_lyrics_history_v1';

const DEMO_TRACKS = [
  {
    videoId: 'ZRtdQ81jPUQ',
    title: 'アイドル (Idol)',
    artist: 'YOASOBI',
    langTag: '日語・繁中・Romaji',
  },
  {
    videoId: 'pSUydWEqKwE',
    title: 'Ditto',
    artist: 'NewJeans',
    langTag: '韓語・繁中・羅馬拼音',
  },
  {
    videoId: 'DYptgVvkVLQ',
    title: '晴天',
    artist: '周杰倫 Jay Chou',
    langTag: '華語・漢語拼音',
  },
  {
    videoId: 'yKNxeF4KMsY',
    title: 'Yellow',
    artist: 'Coldplay',
    langTag: '英語・繁中雙語',
  },
];

// Default user settings
const settings = loadJson(SETTINGS_KEY, {
  showTranslation: true,
  showRomanization: true,
  enableBlur: true,
  enableKaraoke: true,
  fontSize: 'md',
  wakeLock: true,
});

const savedOffsets = loadJson(OFFSETS_KEY, {});
let recentHistory = loadJson(HISTORY_KEY, []);

// Runtime state
let currentTrack = null; // { videoId, playlistId, rawTitle, rawAuthor, cleanTitle, cleanArtist, duration }
let currentCandidates = [];
let currentLrclibId = null;
let currentOffset = 0; // seconds: positive = delay lyrics, negative = advance lyrics
let enrichAbortController = null;
let lyricFetchSeq = 0;
let isDraggingScrub = false;
let dragFraction = 0;
let pipOpenedManually = false;
let pipOpenedForAutoplay = false;

// DOM references
const els = {
  capsule: document.getElementById('dynamic-capsule'),
  capsuleBar: document.getElementById('capsule-bar'),
  capsulePanel: document.getElementById('capsule-panel'),
  capsuleArt: document.getElementById('capsule-art'),
  capsuleTitle: document.getElementById('capsule-title'),
  capsuleSub: document.getElementById('capsule-sub'),
  eqBars: document.getElementById('eq-bars'),
  scrim: document.getElementById('overlay-scrim'),

  linkForm: document.getElementById('link-form'),
  ytUrlInput: document.getElementById('yt-url-input'),
  btnPaste: document.getElementById('btn-paste'),
  btnAddQueue: document.getElementById('btn-add-queue'),

  welcomeStage: document.getElementById('welcome-stage'),
  welcomeForm: document.getElementById('welcome-form'),
  welcomeUrlInput: document.getElementById('welcome-url-input'),
  btnWelcomePaste: document.getElementById('btn-welcome-paste'),
  welcomeDemoGrid: document.getElementById('welcome-demo-grid'),
  btnWelcomePlaylist: document.getElementById('btn-welcome-playlist'),
  btnWelcomeIos: document.getElementById('btn-welcome-ios'),

  queueCount: document.getElementById('queue-count'),
  queueList: document.getElementById('queue-list'),
  demoList: document.getElementById('demo-list'),
  historyList: document.getElementById('history-list'),
  btnPlayDemoPlaylist: document.getElementById('btn-play-demo-playlist'),

  btnCapVideo: document.getElementById('btn-cap-video'),
  btnCapShare: document.getElementById('btn-cap-share'),
  btnCapIos: document.getElementById('btn-cap-ios'),

  ytPipStage: document.getElementById('yt-pip-stage'),
  ytPipBadge: document.getElementById('yt-pip-badge'),
  ytPipHint: document.getElementById('yt-pip-hint'),
  btnClosePip: document.getElementById('btn-close-pip'),

  lyricsScroll: document.getElementById('lyrics-scroll'),
  lyricsList: document.getElementById('lyrics-list'),
  btnResumeSync: document.getElementById('btn-resume-sync'),
  btnUnlockAudio: document.getElementById('btn-unlock-audio'),
  btnExitPure: document.getElementById('btn-exit-pure'),

  scrubWrap: document.getElementById('scrub-bar-wrap'),
  scrubFill: document.getElementById('scrub-fill'),
  scrubThumb: document.getElementById('scrub-thumb'),
  timeCurrent: document.getElementById('time-current'),
  timeDuration: document.getElementById('time-duration'),
  lyricsStatusPill: document.getElementById('lyrics-status-pill'),

  btnLoop: document.getElementById('btn-loop'),
  btnPrev: document.getElementById('btn-prev'),
  btnPlay: document.getElementById('btn-play'),
  icoPlay: document.querySelector('#btn-play .ico-play'),
  icoPause: document.querySelector('#btn-play .ico-pause'),
  btnNext: document.getElementById('btn-next'),
  btnPureMode: document.getElementById('btn-pure-mode'),

  btnToggleTrans: document.getElementById('btn-toggle-trans'),
  btnToggleRomaji: document.getElementById('btn-toggle-romaji'),
  btnOpenOffset: document.getElementById('btn-open-offset'),
  btnOpenLyricsPicker: document.getElementById('btn-open-lyrics-picker'),
  btnOpenSettings: document.getElementById('btn-open-settings'),

  offsetPopover: document.getElementById('offset-popover'),
  offsetDesc: document.getElementById('offset-desc'),
  offsetReadout: document.getElementById('offset-readout'),
  offsetSlider: document.getElementById('offset-slider'),
  btnOffsetReset: document.getElementById('btn-offset-reset'),

  sheetLyrics: document.getElementById('sheet-lyrics'),
  lyricsSearchForm: document.getElementById('lyrics-search-form'),
  lyricsSearchInput: document.getElementById('lyrics-search-input'),
  lyricsCandidatesList: document.getElementById('lyrics-candidates-list'),

  sheetSettings: document.getElementById('sheet-settings'),
  optDofBlur: document.getElementById('opt-dof-blur'),
  optKaraoke: document.getElementById('opt-karaoke'),
  optTrans: document.getElementById('opt-trans'),
  optRomaji: document.getElementById('opt-romaji'),
  optFontSize: document.getElementById('opt-font-size'),
  optWakeLock: document.getElementById('opt-wakelock'),
  optVideoPip: document.getElementById('opt-video-pip'),
  btnSettingsIos: document.getElementById('btn-settings-ios'),
  btnClearCache: document.getElementById('btn-clear-cache'),

  sheetIos: document.getElementById('sheet-ios'),
  toastHost: document.getElementById('toast-host'),
};

// Initialize Lyrics Renderer
const renderer = new LyricsRenderer(els.lyricsScroll, els.lyricsList, {
  onSeek: (lineTime) => {
    const targetAudioTime = Math.max(0, lineTime + currentOffset);
    player.seekTo(targetAudioTime);
    if (!player.isPlaying()) {
      player.togglePlay();
    }
  },
  onUserBrowseChange: (isBrowsing) => {
    els.btnResumeSync.hidden = !isBrowsing;
  },
});

// Initialize YouTube Player Engine
const player = new PlayerEngine('yt-player-mount', {
  onReady: () => {
    handleInitialUrlParams();
  },
  onStateChange: (_state, isPlaying) => {
    updatePlayStateUI(isPlaying);
    if (isPlaying) {
      els.btnUnlockAudio.hidden = true;
    }
  },
  onTrackChange: (trackInfo) => {
    handleTrackChanged(trackInfo);
  },
  onQueueChange: (queue, idx) => {
    renderQueueList(queue, idx);
  },
  onAutoplayBlocked: (blocked) => {
    if (blocked) {
      els.btnUnlockAudio.hidden = false;
    } else {
      els.btnUnlockAudio.hidden = true;
      if (pipOpenedForAutoplay && !pipOpenedManually) {
        pipOpenedForAutoplay = false;
        updatePipVisibility(false);
      }
    }
  },
  onNotice: (msg) => showToast(msg),
  onError: (_code, msg) => showToast(msg, 4200),
});

// ==========================================================================
// Bootstrap
// ==========================================================================

function bootstrap() {
  applySettingsToUI();
  renderDemoLists();
  renderHistoryList();
  bindEvents();
  detectIosSafariBanner();
  registerServiceWorker();
  player.init();
  startSyncLoop();
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function detectIosSafariBanner() {
  const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isStandalone =
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;
  if (isIos && !isStandalone) {
    els.btnWelcomeIos.hidden = false;
  }
}

function handleInitialUrlParams() {
  const params = new URLSearchParams(location.search);
  const rawUrl = params.get('url');
  const v = params.get('v');
  const list = params.get('list');

  if (rawUrl) {
    const parsed = parseYouTubeInput(rawUrl);
    if (parsed) {
      loadAndPlayParsed(parsed);
      return;
    }
  }
  if (v || list) {
    const type = v && list ? 'video_in_playlist' : list ? 'playlist' : 'video';
    loadAndPlayParsed({
      type,
      videoId: v || null,
      playlistId: list || null,
      index: 0,
      startSeconds: 0,
      originalUrl: location.href,
    });
  }
}

// ==========================================================================
// Track Change, Artwork Fluid Colors & LRCLIB + Translation Pipeline
// ==========================================================================

async function handleTrackChanged({ videoId, playlistId, rawTitle, rawAuthor, duration }) {
  const fetchId = ++lyricFetchSeq;

  // Hide welcome screen, reveal lyrics viewport
  els.welcomeStage.hidden = true;
  els.lyricsScroll.hidden = false;

  const meta = parseTrackMetadata(rawTitle, rawAuthor);
  currentTrack = {
    videoId,
    playlistId: playlistId || '',
    rawTitle,
    rawAuthor,
    cleanTitle: meta.cleanDisplayTitle || rawTitle || '載入曲目中…',
    cleanArtist: meta.cleanDisplayArtist || rawAuthor || 'YouTube Music',
    duration: duration || 0,
  };

  // Load persisted per-track offset
  currentOffset = Number(savedOffsets[videoId] || 0);
  updateOffsetUI();

  // Update Capsule Header & Page Title
  els.capsuleTitle.textContent = currentTrack.cleanTitle;
  els.capsuleSub.textContent = currentTrack.cleanArtist;
  document.title = `${currentTrack.cleanTitle} — YTM 靈動歌詞`;

  // Save to recent history
  if (rawTitle) {
    pushHistory({
      videoId,
      playlistId: playlistId || '',
      title: currentTrack.cleanTitle,
      artist: currentTrack.cleanArtist,
    });
  }

  // Resolve high-res album art & fluid background colors
  resolveBestThumbnail(videoId).then(({ url, isLetterboxed, img }) => {
    if (fetchId !== lyricFetchSeq) return;
    if (url) {
      els.capsuleArt.src = url;
      els.capsuleArt.classList.toggle('is-letterboxed', isLetterboxed);
    }
    const palette = extractPaletteFromImage(img);
    applyAmbientPalette(palette, url);
  });

  // Abort any in-flight translation from previous track
  if (enrichAbortController) {
    enrichAbortController.abort();
    enrichAbortController = null;
  }

  // Search LRCLIB synced lyrics
  renderer.renderLoading(currentTrack.cleanTitle);
  els.lyricsStatusPill.textContent = 'LRCLIB 搜尋中…';

  // Wait briefly if duration isn't populated yet on brand-new track
  let effectiveDuration = duration || player.getDuration();
  if (!effectiveDuration) {
    await new Promise((r) => setTimeout(r, 380));
    effectiveDuration = player.getDuration();
  }
  if (fetchId !== lyricFetchSeq) return;

  const { best, candidates } = await searchLyricsForTrack({
    rawTitle: rawTitle || currentTrack.cleanTitle,
    rawAuthor: rawAuthor || currentTrack.cleanArtist,
    duration: effectiveDuration,
  });

  if (fetchId !== lyricFetchSeq) return;

  currentCandidates = candidates;
  els.lyricsSearchInput.value = `${meta.artist ? meta.artist + ' ' : ''}${meta.track}`.trim();

  if (best) {
    await applyLyricsCandidate(best, fetchId);
  } else {
    currentLrclibId = null;
    renderer.renderEmpty(
      '找不到對應歌詞',
      '點下方「手動搜尋 LRCLIB 歌詞」輸入簡短歌名即可查詢其他版本',
      true
    );
    els.lyricsStatusPill.textContent = '無匹配歌詞';
    renderLyricsCandidates();
  }
}

async function applyLyricsCandidate(candidate, expectedFetchId = lyricFetchSeq) {
  if (enrichAbortController) {
    enrichAbortController.abort();
  }
  enrichAbortController = new AbortController();
  const { signal } = enrichAbortController;

  currentLrclibId = candidate.id;
  const parsed = parseLyricsRecord(candidate, currentTrack?.duration || player.getDuration());
  renderer.renderLyrics(parsed);
  renderLyricsCandidates();

  const statusTag = parsed.enhanced
    ? 'LRCLIB 逐字時間軸'
    : parsed.synced
      ? 'LRCLIB 同步歌詞'
      : 'LRCLIB 純文字歌詞';
  els.lyricsStatusPill.textContent = `${statusTag}・翻譯準備中`;

  const cacheKey = hashLyricsKey(candidate.id, parsed.plainText);
  const { songLang, aborted } = await enrichLyrics(cacheKey, parsed.lines, {
    signal,
    onUpdate: (lineIndex, patch) => {
      if (expectedFetchId !== lyricFetchSeq) return;
      renderer.updateLineMeta(lineIndex, patch);
    },
  });

  if (aborted || expectedFetchId !== lyricFetchSeq) return;

  const langLabelMap = {
    ja: '日文・Romaji・繁中',
    ko: '韓文・羅馬拼音・繁中',
    zh: '華語・漢語拼音',
    other: '雙語繁中翻譯',
  };
  els.lyricsStatusPill.textContent = `${statusTag}・${langLabelMap[songLang] || '已同步'}`;
}

// ==========================================================================
// 60fps Sync & Progress Loop
// ==========================================================================

function startSyncLoop() {
  const tick = () => {
    const mediaTime = player.getSmoothTime();
    const dur = player.getDuration();

    if (currentTrack) {
      // Positive offset = delay lyrics (show earlier timestamps later)
      const lyricTime = Math.max(0, mediaTime - currentOffset);
      renderer.updateTime(lyricTime);
    }

    if (!isDraggingScrub && dur > 0) {
      const pct = Math.max(0, Math.min(100, (mediaTime / dur) * 100));
      els.scrubFill.style.width = `${pct.toFixed(2)}%`;
      els.scrubThumb.style.left = `${pct.toFixed(2)}%`;
      els.scrubWrap.setAttribute('aria-valuenow', String(Math.round(pct)));
      els.timeCurrent.textContent = formatTime(mediaTime);
      els.timeDuration.textContent = formatTime(dur);
    }

    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ==========================================================================
// Link Handling, Demo Playlists, Queue & History
// ==========================================================================

function loadAndPlayParsed(parsed) {
  if (!parsed) {
    showToast('無法辨識此連結，請貼上 YouTube Music 單曲或歌單網址');
    return;
  }
  setCapsuleExpanded(false);
  els.welcomeStage.hidden = true;
  els.lyricsScroll.hidden = false;
  player.loadParsed(parsed, { autoPlay: true });
}

function handleLinkSubmit(rawText) {
  const parsed = parseYouTubeInput(rawText);
  if (!parsed) {
    showToast('請輸入有效的 YouTube / YouTube Music 單曲或歌單連結');
    return;
  }
  loadAndPlayParsed(parsed);
}

async function handlePasteAndPlay(inputEl) {
  try {
    if (navigator.clipboard && navigator.clipboard.readText) {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        inputEl.value = text.trim();
        const parsed = parseYouTubeInput(text.trim());
        if (parsed) {
          loadAndPlayParsed(parsed);
          return;
        }
        showToast('已貼上內容，但似乎不是 YouTube Music 連結');
        return;
      }
    }
  } catch {
    // iOS Safari may block clipboard read without system paste bubble
  }
  inputEl.focus();
  inputEl.select();
  showToast('請於輸入框長按「貼上」YouTube Music 連結');
}

function playDemoMultiLangPlaylist() {
  setCapsuleExpanded(false);
  els.welcomeStage.hidden = true;
  els.lyricsScroll.hidden = false;

  player.isNativePlaylist = false;
  player.currentPlaylistId = '';
  player.queue = DEMO_TRACKS.map((d) => ({
    videoId: d.videoId,
    title: d.title,
    author: d.artist,
  }));
  player.queueIndex = 0;
  renderQueueList(player.queue, 0);
  player.playQueueIndex(0);
  showToast('已載入 4 首多語示範歌單（日・韓・華・英）');
}

function renderDemoLists() {
  // Welcome grid
  els.welcomeDemoGrid.innerHTML = DEMO_TRACKS.map(
    (d) => `
      <button type="button" class="welcome-demo-card" data-demo-vid="${d.videoId}">
        <div class="demo-card-img-wrap">
          <img class="demo-card-img" src="https://i.ytimg.com/vi/${d.videoId}/hqdefault.jpg" alt="${escapeHtml(d.title)}" loading="lazy">
        </div>
        <div class="demo-card-meta">
          <div class="demo-card-title">${escapeHtml(d.title)}</div>
          <div class="demo-card-sub">${escapeHtml(d.artist)} · ${escapeHtml(d.langTag.split('・')[0])}</div>
        </div>
      </button>
    `
  ).join('');

  // Capsule demo tab
  els.demoList.innerHTML = DEMO_TRACKS.map(
    (d) => `
      <button type="button" class="track-item" data-demo-vid="${d.videoId}">
        <div class="track-thumb-wrap">
          <img class="track-thumb" src="https://i.ytimg.com/vi/${d.videoId}/hqdefault.jpg" alt="" loading="lazy">
        </div>
        <div class="track-info">
          <div class="track-name">${escapeHtml(d.title)}</div>
          <div class="track-artist">${escapeHtml(d.artist)}</div>
        </div>
        <span class="track-tag">${escapeHtml(d.langTag.split('・')[0])}</span>
      </button>
    `
  ).join('');
}

function renderQueueList(queue, activeIdx) {
  els.queueCount.textContent = String(queue.length);
  if (!queue || queue.length === 0) {
    els.queueList.innerHTML = '<p class="list-empty">貼上 YouTube Music 歌單連結，或加入多首單曲建立待播清單</p>';
    return;
  }

  els.queueList.innerHTML = queue
    .map((item, idx) => {
      const isCur = idx === activeIdx;
      const meta = item.title ? parseTrackMetadata(item.title, item.author) : null;
      const dispTitle = meta ? meta.cleanDisplayTitle : `曲目 #${idx + 1}`;
      const dispArtist = meta ? meta.cleanDisplayArtist : item.videoId;
      return `
        <button type="button" class="track-item ${isCur ? 'is-current' : ''}" data-queue-idx="${idx}">
          <div class="track-thumb-wrap">
            <img class="track-thumb" src="https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg" alt="" loading="lazy">
          </div>
          <div class="track-info">
            <div class="track-name">${escapeHtml(dispTitle)}</div>
            <div class="track-artist">${escapeHtml(dispArtist)}</div>
          </div>
          <span class="track-tag">${isCur ? '播放中' : `#${idx + 1}`}</span>
        </button>
      `;
    })
    .join('');
}

function pushHistory(entry) {
  recentHistory = recentHistory.filter((h) => h.videoId !== entry.videoId);
  recentHistory.unshift({ ...entry, ts: Date.now() });
  recentHistory = recentHistory.slice(0, 20);
  saveJson(HISTORY_KEY, recentHistory);
  renderHistoryList();
}

function renderHistoryList() {
  if (!recentHistory.length) {
    els.historyList.innerHTML = '<p class="list-empty">尚無最近播放紀錄</p>';
    return;
  }
  els.historyList.innerHTML = recentHistory
    .map(
      (h, idx) => `
        <button type="button" class="track-item" data-history-idx="${idx}">
          <div class="track-thumb-wrap">
            <img class="track-thumb" src="https://i.ytimg.com/vi/${h.videoId}/hqdefault.jpg" alt="" loading="lazy">
          </div>
          <div class="track-info">
            <div class="track-name">${escapeHtml(h.title)}</div>
            <div class="track-artist">${escapeHtml(h.artist)}</div>
          </div>
          <span class="track-tag">${h.playlistId ? '歌單' : '單曲'}</span>
        </button>
      `
    )
    .join('');
}

function renderLyricsCandidates() {
  if (!currentCandidates.length) {
    els.lyricsCandidatesList.innerHTML = '<p class="list-empty">沒有找到結果，請嘗試輸入純歌名或英文 / 日文原名搜尋</p>';
    return;
  }
  els.lyricsCandidatesList.innerHTML = currentCandidates
    .map((c, idx) => {
      const isSelected = c.id === currentLrclibId;
      const isSynced = Boolean(c.syncedLyrics);
      const durStr = c.duration ? formatTime(c.duration) : '--:--';
      return `
        <button type="button" class="cand-item ${isSelected ? 'is-selected' : ''}" data-cand-idx="${idx}">
          <div class="cand-main">
            <div class="cand-title">${escapeHtml(c.trackName || '未命名')}</div>
            <div class="cand-meta">${escapeHtml(c.artistName || '未知歌手')} · ${durStr}${c.albumName ? ` · ${escapeHtml(c.albumName)}` : ''}</div>
          </div>
          <span class="cand-badge ${isSynced ? 'is-synced' : ''}">${isSynced ? '同步 LRC' : '純文字'}</span>
        </button>
      `;
    })
    .join('');
}

// ==========================================================================
// UI Controls, Sheets, Dynamic Capsule & Offset Helpers
// ==========================================================================

function setCapsuleExpanded(expanded) {
  const isExp = Boolean(expanded);
  els.capsule.dataset.expanded = String(isExp);
  els.capsuleBar.setAttribute('aria-expanded', String(isExp));
  els.capsulePanel.setAttribute('aria-hidden', String(!isExp));

  if (isExp) {
    closeAllSheets(false);
    closeOffsetPopover();
  }
  syncScrimVisibility();
}

function openSheet(sheetEl) {
  setCapsuleExpanded(false);
  closeOffsetPopover();
  closeAllSheets(false);
  sheetEl.hidden = false;
  syncScrimVisibility();
}

function closeAllSheets(updateScrim = true) {
  els.sheetLyrics.hidden = true;
  els.sheetSettings.hidden = true;
  els.sheetIos.hidden = true;
  if (updateScrim) syncScrimVisibility();
}

function toggleOffsetPopover() {
  const willOpen = els.offsetPopover.hidden;
  if (willOpen) {
    setCapsuleExpanded(false);
    closeAllSheets(false);
  }
  els.offsetPopover.hidden = !willOpen;
  els.btnOpenOffset.setAttribute('aria-expanded', String(willOpen));
  els.btnOpenOffset.classList.toggle('is-active', willOpen);
  syncScrimVisibility();
}

function closeOffsetPopover() {
  els.offsetPopover.hidden = true;
  els.btnOpenOffset.setAttribute('aria-expanded', 'false');
  els.btnOpenOffset.classList.remove('is-active');
}

function syncScrimVisibility() {
  const anyOpen =
    els.capsule.dataset.expanded === 'true' ||
    !els.sheetLyrics.hidden ||
    !els.sheetSettings.hidden ||
    !els.sheetIos.hidden ||
    !els.offsetPopover.hidden;
  els.scrim.hidden = !anyOpen;
}

function updatePipVisibility(visible, badgeText = '影片預覽', showIosHint = false) {
  els.ytPipStage.classList.toggle('is-visible', visible);
  els.ytPipBadge.textContent = badgeText;
  els.ytPipHint.hidden = !showIosHint;
  els.optVideoPip.checked = visible;
  els.btnCapVideo.classList.toggle('is-active', visible);
}

function updatePlayStateUI(isPlaying) {
  els.icoPlay.hidden = isPlaying;
  els.icoPause.hidden = !isPlaying;
  els.eqBars.classList.toggle('is-playing', isPlaying);
}

function setOffset(newVal) {
  currentOffset = Math.round(Math.max(-10, Math.min(10, newVal)) * 20) / 20;
  if (currentTrack?.videoId) {
    if (Math.abs(currentOffset) < 0.01) {
      delete savedOffsets[currentTrack.videoId];
    } else {
      savedOffsets[currentTrack.videoId] = currentOffset;
    }
    saveJson(OFFSETS_KEY, savedOffsets);
  }
  updateOffsetUI();
}

function updateOffsetUI() {
  const sign = currentOffset > 0 ? '+' : '';
  els.offsetSlider.value = String(currentOffset);
  els.offsetReadout.textContent = `${sign}${currentOffset.toFixed(2)}s`;

  if (Math.abs(currentOffset) < 0.01) {
    els.offsetDesc.textContent = '目前與音樂同步';
    els.btnOpenOffset.textContent = '±0.0s';
    els.btnOpenOffset.classList.remove('has-offset');
  } else if (currentOffset > 0) {
    els.offsetDesc.textContent = `歌詞延後 ${currentOffset.toFixed(2)} 秒顯示`;
    els.btnOpenOffset.textContent = `+${currentOffset.toFixed(1)}s`;
    els.btnOpenOffset.classList.add('has-offset');
  } else {
    els.offsetDesc.textContent = `歌詞提早 ${Math.abs(currentOffset).toFixed(2)} 秒顯示`;
    els.btnOpenOffset.textContent = `${currentOffset.toFixed(1)}s`;
    els.btnOpenOffset.classList.add('has-offset');
  }
}

function applySettingsToUI() {
  document.body.dataset.fontSize = settings.fontSize || 'md';

  renderer.setOptions({
    showTranslation: settings.showTranslation,
    showRomanization: settings.showRomanization,
    enableBlur: settings.enableBlur,
    enableKaraoke: settings.enableKaraoke,
  });

  player.setWakeLockEnabled(settings.wakeLock);

  els.btnToggleTrans.classList.toggle('is-active', settings.showTranslation);
  els.btnToggleTrans.setAttribute('aria-pressed', String(settings.showTranslation));
  els.btnToggleRomaji.classList.toggle('is-active', settings.showRomanization);
  els.btnToggleRomaji.setAttribute('aria-pressed', String(settings.showRomanization));

  els.optDofBlur.checked = settings.enableBlur;
  els.optKaraoke.checked = settings.enableKaraoke;
  els.optTrans.checked = settings.showTranslation;
  els.optRomaji.checked = settings.showRomanization;
  els.optWakeLock.checked = settings.wakeLock;

  els.optFontSize.querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.size === settings.fontSize);
  });

  saveJson(SETTINGS_KEY, settings);
}

// ==========================================================================
// Event Bindings
// ==========================================================================

function bindEvents() {
  // Dynamic Capsule toggle
  els.capsuleBar.addEventListener('click', () => {
    setCapsuleExpanded(els.capsule.dataset.expanded !== 'true');
  });
  els.capsuleBar.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setCapsuleExpanded(els.capsule.dataset.expanded !== 'true');
    }
  });

  // Scrim closes active overlays
  els.scrim.addEventListener('click', () => {
    setCapsuleExpanded(false);
    closeAllSheets(false);
    closeOffsetPopover();
    syncScrimVisibility();
  });

  // Capsule tabs
  document.querySelectorAll('.capsule-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.capsule-tab').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.capsule-tab-pane').forEach((p) => {
        p.hidden = p.id !== `pane-${target}`;
      });
    });
  });

  // Link Forms (Capsule + Welcome)
  els.linkForm.addEventListener('submit', (e) => {
    e.preventDefault();
    handleLinkSubmit(els.ytUrlInput.value);
  });
  els.btnPaste.addEventListener('click', () => handlePasteAndPlay(els.ytUrlInput));
  els.btnAddQueue.addEventListener('click', () => {
    const parsed = parseYouTubeInput(els.ytUrlInput.value);
    if (!parsed) {
      showToast('請先在輸入框貼上 YouTube Music 單曲連結再加入待播');
      return;
    }
    if (!parsed.videoId) {
      showToast('歌單連結請直接按「立即播放」載入整份歌單');
      return;
    }
    player.addToQueue(parsed.videoId);
    els.ytUrlInput.value = '';
  });

  els.welcomeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    handleLinkSubmit(els.welcomeUrlInput.value);
  });
  els.btnWelcomePaste.addEventListener('click', () => handlePasteAndPlay(els.welcomeUrlInput));

  // Demo track & playlist clicks (delegated)
  const onDemoClick = (e) => {
    const card = e.target.closest('[data-demo-vid]');
    if (!card) return;
    const vid = card.dataset.demoVid;
    loadAndPlayParsed({
      type: 'video',
      videoId: vid,
      playlistId: null,
      index: 0,
      startSeconds: 0,
      originalUrl: `https://music.youtube.com/watch?v=${vid}`,
    });
  };
  els.welcomeDemoGrid.addEventListener('click', onDemoClick);
  els.demoList.addEventListener('click', onDemoClick);
  els.btnWelcomePlaylist.addEventListener('click', playDemoMultiLangPlaylist);
  els.btnPlayDemoPlaylist.addEventListener('click', playDemoMultiLangPlaylist);

  // Queue list clicks
  els.queueList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-queue-idx]');
    if (!btn) return;
    const idx = parseInt(btn.dataset.queueIdx, 10);
    setCapsuleExpanded(false);
    player.playQueueIndex(idx);
  });

  // History list clicks
  els.historyList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-history-idx]');
    if (!btn) return;
    const item = recentHistory[parseInt(btn.dataset.historyIdx, 10)];
    if (!item) return;
    loadAndPlayParsed({
      type: item.playlistId ? 'video_in_playlist' : 'video',
      videoId: item.videoId,
      playlistId: item.playlistId || null,
      index: 0,
      startSeconds: 0,
      originalUrl: '',
    });
  });

  // Capsule Footer utilities
  els.btnCapVideo.addEventListener('click', () => {
    const next = !els.ytPipStage.classList.contains('is-visible');
    pipOpenedManually = next;
    pipOpenedForAutoplay = false;
    updatePipVisibility(next, 'YouTube 迷你影片', false);
    if (next) setCapsuleExpanded(false);
  });

  els.btnClosePip.addEventListener('click', () => {
    pipOpenedManually = false;
    pipOpenedForAutoplay = false;
    updatePipVisibility(false);
  });

  els.btnCapShare.addEventListener('click', async () => {
    if (!currentTrack?.videoId) {
      showToast('請先播放一首歌曲再分享連結');
      return;
    }
    const shareUrl = buildShareUrl(currentTrack.videoId, currentTrack.playlistId);
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${currentTrack.cleanTitle} — YTM 靈動歌詞`,
          url: shareUrl,
        });
        return;
      }
      await navigator.clipboard.writeText(shareUrl);
      showToast('已複製靈動歌詞專屬分享連結');
    } catch {
      showToast('已產生網址，請從瀏覽器網址列複製分享');
    }
  });

  els.btnCapIos.addEventListener('click', () => openSheet(els.sheetIos));
  els.btnWelcomeIos.addEventListener('click', () => openSheet(els.sheetIos));
  els.btnSettingsIos.addEventListener('click', () => openSheet(els.sheetIos));

  // Transport controls
  els.btnPlay.addEventListener('click', () => {
    if (!currentTrack) {
      playDemoMultiLangPlaylist();
      return;
    }
    player.togglePlay();
  });
  els.btnPrev.addEventListener('click', () => player.prevTrack());
  els.btnNext.addEventListener('click', () => player.nextTrack());
  els.btnLoop.addEventListener('click', () => {
    const next = !player.loopOne;
    player.setLoopOne(next);
    els.btnLoop.classList.toggle('is-active', next);
    els.btnLoop.setAttribute('aria-pressed', String(next));
    showToast(next ? '已開啟單曲循環' : '已關閉單曲循環');
  });

  // Pure Lyrics full-screen toggle
  els.btnPureMode.addEventListener('click', () => {
    document.body.classList.add('is-pure-mode');
    els.btnExitPure.hidden = false;
    closeOffsetPopover();
    setCapsuleExpanded(false);
  });
  els.btnExitPure.addEventListener('click', () => {
    document.body.classList.remove('is-pure-mode');
    els.btnExitPure.hidden = true;
  });

  // Resume Sync & Audio Unlock pills
  els.btnResumeSync.addEventListener('click', () => renderer.exitBrowseMode(true));
  els.btnUnlockAudio.addEventListener('click', () => {
    pipOpenedForAutoplay = true;
    els.btnUnlockAudio.hidden = true;
    setCapsuleExpanded(false);
    closeOffsetPopover();
    updatePipVisibility(true, '輕點影片啟用音訊', true);
  });

  // Placeholder manual search button (delegated)
  els.lyricsList.addEventListener('click', (e) => {
    if (e.target.closest('#btn-placeholder-search')) {
      openSheet(els.sheetLyrics);
      els.lyricsSearchInput.focus();
    }
  });

  // Dock Tool Chips
  els.btnToggleTrans.addEventListener('click', () => {
    settings.showTranslation = !settings.showTranslation;
    applySettingsToUI();
  });
  els.btnToggleRomaji.addEventListener('click', () => {
    settings.showRomanization = !settings.showRomanization;
    applySettingsToUI();
  });
  els.btnOpenOffset.addEventListener('click', toggleOffsetPopover);
  els.btnOpenLyricsPicker.addEventListener('click', () => {
    renderLyricsCandidates();
    openSheet(els.sheetLyrics);
  });
  els.btnOpenSettings.addEventListener('click', () => openSheet(els.sheetSettings));

  // Offset Popover controls
  els.offsetSlider.addEventListener('input', () => {
    setOffset(parseFloat(els.offsetSlider.value));
  });
  els.btnOffsetReset.addEventListener('click', () => {
    setOffset(0);
    showToast('已重置時間偏移');
  });
  els.offsetPopover.addEventListener('click', (e) => {
    const stepBtn = e.target.closest('[data-delta]');
    if (!stepBtn) return;
    setOffset(currentOffset + parseFloat(stepBtn.dataset.delta));
  });

  // Sheet Close Buttons
  document.querySelectorAll('[data-close-sheet]').forEach((btn) => {
    btn.addEventListener('click', () => closeAllSheets(true));
  });

  // Lyrics Manual Search & Candidate Selection
  els.lyricsSearchForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = els.lyricsSearchInput.value.trim();
    if (!q) return;
    els.lyricsCandidatesList.innerHTML = '<p class="list-empty">搜尋 LRCLIB 中…</p>';
    const results = await manualSearchLrclib(q, currentTrack?.duration || player.getDuration());
    currentCandidates = results;
    renderLyricsCandidates();
  });

  els.lyricsCandidatesList.addEventListener('click', (e) => {
    const item = e.target.closest('[data-cand-idx]');
    if (!item) return;
    const cand = currentCandidates[parseInt(item.dataset.candIdx, 10)];
    if (!cand) return;
    closeAllSheets(true);
    applyLyricsCandidate(cand, lyricFetchSeq);
    showToast(`已切換歌詞：${cand.trackName}`);
  });

  // Settings Toggles
  els.optDofBlur.addEventListener('change', () => {
    settings.enableBlur = els.optDofBlur.checked;
    applySettingsToUI();
  });
  els.optKaraoke.addEventListener('change', () => {
    settings.enableKaraoke = els.optKaraoke.checked;
    applySettingsToUI();
  });
  els.optTrans.addEventListener('change', () => {
    settings.showTranslation = els.optTrans.checked;
    applySettingsToUI();
  });
  els.optRomaji.addEventListener('change', () => {
    settings.showRomanization = els.optRomaji.checked;
    applySettingsToUI();
  });
  els.optWakeLock.addEventListener('change', () => {
    settings.wakeLock = els.optWakeLock.checked;
    applySettingsToUI();
  });
  els.optVideoPip.addEventListener('change', () => {
    const next = els.optVideoPip.checked;
    pipOpenedManually = next;
    pipOpenedForAutoplay = false;
    updatePipVisibility(next, 'YouTube 迷你影片', false);
    if (next) closeAllSheets(true);
  });
  els.optFontSize.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-size]');
    if (!btn) return;
    settings.fontSize = btn.dataset.size;
    applySettingsToUI();
  });
  els.btnClearCache.addEventListener('click', () => {
    localStorage.removeItem('ytm_lyrics_tr_cache_v2');
    localStorage.removeItem(HISTORY_KEY);
    recentHistory = [];
    renderHistoryList();
    showToast('已清除翻譯快取與播放歷史');
  });

  // Interactive Scrubbing Bar (Pointer Events for iPhone Touch + Desktop Mouse)
  const updateScrubFromClientX = (clientX) => {
    const rect = els.scrubWrap.getBoundingClientRect();
    dragFraction = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const pct = dragFraction * 100;
    els.scrubFill.style.width = `${pct.toFixed(2)}%`;
    els.scrubThumb.style.left = `${pct.toFixed(2)}%`;
    const dur = player.getDuration();
    if (dur > 0) {
      els.timeCurrent.textContent = formatTime(dragFraction * dur);
    }
  };

  els.scrubWrap.addEventListener('pointerdown', (e) => {
    isDraggingScrub = true;
    els.scrubWrap.classList.add('is-dragging');
    els.scrubWrap.setPointerCapture?.(e.pointerId);
    updateScrubFromClientX(e.clientX);
  });

  els.scrubWrap.addEventListener('pointermove', (e) => {
    if (!isDraggingScrub) return;
    updateScrubFromClientX(e.clientX);
  });

  const finishScrub = (e) => {
    if (!isDraggingScrub) return;
    isDraggingScrub = false;
    els.scrubWrap.classList.remove('is-dragging');
    if (e.clientX) updateScrubFromClientX(e.clientX);
    const dur = player.getDuration();
    if (dur > 0) {
      player.seekTo(dragFraction * dur);
    }
  };

  els.scrubWrap.addEventListener('pointerup', finishScrub);
  els.scrubWrap.addEventListener('pointercancel', finishScrub);

  // Keyboard shortcuts (Desktop / iPad)
  document.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.key === 'Escape') {
      setCapsuleExpanded(false);
      closeAllSheets(false);
      closeOffsetPopover();
      syncScrimVisibility();
      if (document.body.classList.contains('is-pure-mode')) {
        document.body.classList.remove('is-pure-mode');
        els.btnExitPure.hidden = true;
      }
    } else if (e.key === ' ') {
      e.preventDefault();
      player.togglePlay();
    } else if (e.key === 'ArrowLeft') {
      player.seekTo(Math.max(0, player.getSmoothTime() - 5));
    } else if (e.key === 'ArrowRight') {
      player.seekTo(player.getSmoothTime() + 5);
    } else if (e.key === '[') {
      setOffset(currentOffset - 0.1);
    } else if (e.key === ']') {
      setOffset(currentOffset + 0.1);
    }
  });
}

// ==========================================================================
// Utilities
// ==========================================================================

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

let toastSeq = 0;
function showToast(message, duration = 2600) {
  const id = ++toastSeq;
  const el = document.createElement('div');
  el.className = 'toast-item';
  el.textContent = message;
  el.dataset.tid = String(id);
  els.toastHost.appendChild(el);

  // Keep max 2 visible toasts
  while (els.toastHost.children.length > 2) {
    els.toastHost.firstChild.remove();
  }

  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 260);
  }, duration);
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return Array.isArray(fallback) ? [...fallback] : { ...fallback };
    const parsed = JSON.parse(raw);
    if (Array.isArray(fallback)) {
      return Array.isArray(parsed) ? parsed : [...fallback];
    }
    return parsed && typeof parsed === 'object' ? { ...fallback, ...parsed } : { ...fallback };
  } catch {
    return Array.isArray(fallback) ? [...fallback] : { ...fallback };
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

bootstrap();
