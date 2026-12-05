/**
 * YouTube IFrame Player Engine + Playlist/Queue Manager + 60fps Clock Interpolator
 * Handles iOS Safari playsinline & gesture-unlock fallback, Media Session API, and Screen Wake Lock.
 */

import { isEphemeralMixList } from './url-parser.js';

let ytApiPromise = null;
const oembedCache = new Map();

function loadYouTubeIframeAPI() {
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    if (window.YT && window.YT.Player) {
      resolve(window.YT);
      return;
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === 'function') prev();
      resolve(window.YT);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

export async function fetchTrackOembed(videoId) {
  if (!videoId) return null;
  if (oembedCache.has(videoId)) return oembedCache.get(videoId);

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const endpoints = [
    `https://noembed.com/embed?url=${encodeURIComponent(watchUrl)}`,
    `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
  ];

  for (const ep of endpoints) {
    try {
      const res = await fetch(ep);
      if (!res.ok) continue;
      const data = await res.json();
      if (data && data.title) {
        const info = {
          videoId,
          title: data.title,
          author: data.author_name || '',
          thumbnail: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        };
        oembedCache.set(videoId, info);
        return info;
      }
    } catch {
      // try fallback
    }
  }
  return null;
}

export class PlayerEngine {
  constructor(containerId, callbacks = {}) {
    this.containerId = containerId;
    this.cb = callbacks;
    this.player = null;
    this.ready = false;
    this.state = -1; // YT.PlayerState
    this.currentVideoId = '';
    this.currentPlaylistId = '';
    this.isNativePlaylist = false;
    this.pendingFallbackVideoId = null;

    // Unified queue: Array<{ videoId, title, author }>
    this.queue = [];
    this.queueIndex = -1;
    this.loopOne = false;

    // High-precision 60fps clock interpolation state
    this.anchorMediaTime = 0;
    this.anchorPerfTime = performance.now();
    this.lastRawTime = 0;
    this.duration = 0;
    this.playbackRate = 1;

    // iOS autoplay / gesture watchdog
    this.autoplayTimer = null;

    // Wake Lock
    this.wakeLockEnabled = true;
    this.wakeLockSentinel = null;
    this._bindVisibilityWakeLock();
  }

  async init() {
    const YT = await loadYouTubeIframeAPI();
    return new Promise((resolve) => {
      this.player = new YT.Player(this.containerId, {
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 0,
          controls: 1,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          fs: 0,
          iv_load_policy: 3,
          enablejsapi: 1,
          origin: location.origin,
        },
        events: {
          onReady: () => {
            this.ready = true;
            try {
              const iframe = this.player.getIframe?.();
              if (iframe) {
                iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                iframe.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
              }
            } catch {
              // ignore
            }
            this._setupMediaSession();
            this.cb.onReady?.();
            resolve();
          },
          onStateChange: (e) => this._handleStateChange(e.data),
          onError: (e) => this._handleError(e.data),
          onPlaybackRateChange: (e) => {
            this.playbackRate = e.data || 1;
          },
        },
      });
    });
  }

  /**
   * Load parsed YouTube / YouTube Music single track or playlist
   */
  async loadParsed(parsed, { autoPlay = true } = {}) {
    if (!this.ready) await this.init();
    if (!parsed) return;

    this._clearAutoplayWatchdog();
    this.cb.onAutoplayBlocked?.(false);

    const { type, videoId, playlistId, index, startSeconds } = parsed;

    // Ephemeral mixes (RD..., LM) often reject third-party playlist embed; play videoId reliably!
    if (playlistId && isEphemeralMixList(playlistId) && videoId) {
      this.isNativePlaylist = false;
      this.currentPlaylistId = '';
      this.pendingFallbackVideoId = null;
      this._setSingleQueue(videoId);
      this.cb.onNotice?.('偵測到電台混音連結，已自動切換為單曲穩定播放');
      this._playVideoDirect(videoId, startSeconds, autoPlay);
      return;
    }

    if (type === 'playlist' || (type === 'video_in_playlist' && playlistId)) {
      this.isNativePlaylist = true;
      this.currentPlaylistId = playlistId;
      this.pendingFallbackVideoId = videoId || null;
      this.targetVideoAfterPlaylistLoad = videoId || null;

      try {
        if (autoPlay) {
          this.player.loadPlaylist({ list: playlistId, listType: 'playlist', index: index || 0 });
        } else {
          this.player.cuePlaylist({ list: playlistId, listType: 'playlist', index: index || 0 });
        }
        if (autoPlay) this._armAutoplayWatchdog();
      } catch {
        if (videoId) {
          this.isNativePlaylist = false;
          this._setSingleQueue(videoId);
          this._playVideoDirect(videoId, startSeconds, autoPlay);
        }
      }
      return;
    }

    if (videoId) {
      this.isNativePlaylist = false;
      this.currentPlaylistId = '';
      this.pendingFallbackVideoId = null;
      this._setSingleQueue(videoId);
      this._playVideoDirect(videoId, startSeconds, autoPlay);
    }
  }

  _playVideoDirect(videoId, startSeconds = 0, autoPlay = true) {
    this.anchorMediaTime = startSeconds || 0;
    this.anchorPerfTime = performance.now();
    this.lastRawTime = startSeconds || 0;

    if (autoPlay) {
      this.player.loadVideoById({ videoId, startSeconds: startSeconds || 0 });
      try {
        this.player.playVideo();
      } catch {
        // ignore
      }
      this._armAutoplayWatchdog();
    } else {
      this.player.cueVideoById({ videoId, startSeconds: startSeconds || 0 });
    }
    this._emitTrackIfChanged(videoId);
  }

  _setSingleQueue(videoId) {
    const existingIdx = this.queue.findIndex((q) => q.videoId === videoId);
    if (existingIdx >= 0 && !this.isNativePlaylist) {
      this.queueIndex = existingIdx;
    } else {
      this.queue = [{ videoId, title: '', author: '' }];
      this.queueIndex = 0;
    }
    this.cb.onQueueChange?.(this.queue, this.queueIndex);
    this._hydrateQueueItem(videoId);
  }

  /**
   * Load an explicit list of tracks (e.g. from signed-in private/public YouTube playlist or Liked Music)
   */
  async loadCustomQueue(tracks, startIndex = 0) {
    if (!Array.isArray(tracks) || tracks.length === 0) return;
    if (!this.ready) await this.init();

    this._clearAutoplayWatchdog();
    this.cb.onAutoplayBlocked?.(false);

    this.isNativePlaylist = false;
    this.currentPlaylistId = '';
    this.pendingFallbackVideoId = null;
    this.queue = tracks.map((t) => ({
      videoId: t.videoId,
      title: t.title || '',
      author: t.author || '',
    }));
    const idx = Math.max(0, Math.min(this.queue.length - 1, startIndex));
    this.playQueueIndex(idx);
  }

  /**
   * Append a single track to the local queue (doesn't interrupt playback if already playing)
   */
  async addToQueue(videoId, meta = null) {
    if (!videoId) return;
    if (this.queue.some((q) => q.videoId === videoId)) {
      this.cb.onNotice?.('此曲目已在待播清單中');
      return;
    }
    this.isNativePlaylist = false;
    this.queue.push({
      videoId,
      title: meta?.title || '載入中…',
      author: meta?.author || '',
    });
    this.cb.onQueueChange?.(this.queue, this.queueIndex);
    this.cb.onNotice?.('已加入待播清單');
    if (!meta?.title) {
      await this._hydrateQueueItem(videoId);
    }
    if (!this.currentVideoId) {
      this.playQueueIndex(0);
    }
  }

  playQueueIndex(idx) {
    if (idx < 0 || idx >= this.queue.length) return;
    this.queueIndex = idx;
    this.cb.onQueueChange?.(this.queue, this.queueIndex);

    if (this.isNativePlaylist && this.player?.playVideoAt) {
      this._clearAutoplayWatchdog();
      this.player.playVideoAt(idx);
      this._armAutoplayWatchdog();
    } else {
      const item = this.queue[idx];
      this._playVideoDirect(item.videoId, 0, true);
    }
  }

  togglePlay() {
    if (!this.ready || !this.player) return;
    if (this.state === window.YT?.PlayerState?.PLAYING) {
      this.player.pauseVideo();
    } else {
      this.player.playVideo();
      this._armAutoplayWatchdog();
    }
  }

  nextTrack() {
    if (!this.ready || !this.player) return;
    if (this.isNativePlaylist) {
      this.player.nextVideo();
    } else if (this.queue.length > 1) {
      const next = (this.queueIndex + 1) % this.queue.length;
      this.playQueueIndex(next);
    } else {
      this.seekTo(0);
    }
  }

  prevTrack() {
    if (!this.ready || !this.player) return;
    if (this.getSmoothTime() > 4) {
      this.seekTo(0);
      return;
    }
    if (this.isNativePlaylist) {
      this.player.previousVideo();
    } else if (this.queue.length > 1) {
      const prev = (this.queueIndex - 1 + this.queue.length) % this.queue.length;
      this.playQueueIndex(prev);
    } else {
      this.seekTo(0);
    }
  }

  seekTo(seconds) {
    if (!this.ready || !this.player) return;
    const clamped = Math.max(0, Math.min(this.duration || 99999, seconds));
    this.anchorMediaTime = clamped;
    this.anchorPerfTime = performance.now();
    this.lastRawTime = clamped;
    this.seekLockUntil = performance.now() + 450;
    this.player.seekTo(clamped, true);
  }

  setLoopOne(val) {
    this.loopOne = Boolean(val);
  }

  setWakeLockEnabled(val) {
    this.wakeLockEnabled = Boolean(val);
    if (!this.wakeLockEnabled) {
      this._releaseWakeLock();
    } else if (this.isPlaying()) {
      this._requestWakeLock();
    }
  }

  isPlaying() {
    return this.state === (window.YT?.PlayerState?.PLAYING ?? 1);
  }

  /**
   * 60fps butter-smooth interpolated media time
   */
  getSmoothTime() {
    if (!this.ready || !this.player) return 0;
    const now = performance.now();
    if (this.seekLockUntil && now < this.seekLockUntil) {
      const elapsed = this.isPlaying() ? ((now - this.anchorPerfTime) / 1000) * this.playbackRate : 0;
      return Math.max(0, this.anchorMediaTime + elapsed);
    }
    let raw = 0;
    try {
      raw = Number(this.player.getCurrentTime?.() || 0);
      const d = Number(this.player.getDuration?.() || 0);
      if (d > 0) this.duration = d;
    } catch {
      return this.anchorMediaTime;
    }

    if (this.isPlaying()) {
      // Re-anchor whenever YouTube's bridged media clock ticks
      if (Math.abs(raw - this.lastRawTime) > 0.002) {
        this.lastRawTime = raw;
        this.anchorMediaTime = raw;
        this.anchorPerfTime = now;
        return raw;
      }
      const elapsed = ((now - this.anchorPerfTime) / 1000) * this.playbackRate;
      const predicted = this.anchorMediaTime + Math.min(elapsed, 0.45);
      return Math.max(0, predicted);
    }

    this.lastRawTime = raw;
    this.anchorMediaTime = raw;
    this.anchorPerfTime = now;
    return raw;
  }

  getDuration() {
    if (!this.ready || !this.player) return 0;
    try {
      const d = Number(this.player.getDuration?.() || 0);
      if (d > 0) this.duration = d;
    } catch {
      // ignore
    }
    return this.duration;
  }

  _handleStateChange(state) {
    this.state = state;
    const YTState = window.YT?.PlayerState || { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

    if (state === YTState.PLAYING) {
      this._clearAutoplayWatchdog();
      this.cb.onAutoplayBlocked?.(false);
      this.anchorMediaTime = Number(this.player.getCurrentTime?.() || 0);
      this.anchorPerfTime = performance.now();
      this.lastRawTime = this.anchorMediaTime;
      this.playbackRate = Number(this.player.getPlaybackRate?.() || 1);
      if (this.wakeLockEnabled) this._requestWakeLock();
    } else if (state === YTState.PAUSED || state === YTState.ENDED) {
      this._releaseWakeLock();
    }

    // Sync native playlist tracks once loaded
    if (this.isNativePlaylist && (state === YTState.PLAYING || state === YTState.CUED || state === YTState.BUFFERING)) {
      this._syncNativePlaylist();
    }

    // Check if active track changed
    const data = this._safeGetVideoData();
    if (data?.video_id) {
      this._emitTrackIfChanged(data.video_id, data);
    }

    // Handle loop-one or custom queue auto-advance on ENDED
    if (state === YTState.ENDED) {
      if (this.loopOne) {
        this.seekTo(0);
        this.player.playVideo();
      } else if (!this.isNativePlaylist && this.queue.length > 1) {
        const nextIdx = (this.queueIndex + 1) % this.queue.length;
        this.playQueueIndex(nextIdx);
      }
    }

    this.cb.onStateChange?.(state, this.isPlaying());
  }

  _handleError(code) {
    this._clearAutoplayWatchdog();
    // If playlist failed and we had a fallback videoId, recover immediately!
    if (this.isNativePlaylist && this.pendingFallbackVideoId) {
      const fallbackId = this.pendingFallbackVideoId;
      this.pendingFallbackVideoId = null;
      this.isNativePlaylist = false;
      this.currentPlaylistId = '';
      this.cb.onNotice?.('此歌單無法嵌入播放（可能為私人或限時電台），已自動改播該單曲');
      this._setSingleQueue(fallbackId);
      this._playVideoDirect(fallbackId, 0, true);
      return;
    }

    const messages = {
      2: '無效的 YouTube 影片或歌單 ID',
      5: 'HTML5 播放器暫時無法載入此媒體',
      100: '找不到此歌曲（可能已被移除或設為私人）',
      101: '此版權歌曲禁止外部網站嵌入播放，請換另一版本或貼上其他連結',
      150: '此版權歌曲禁止外部網站嵌入播放，請換另一版本（例如官方音訊或 MV）',
    };
    this.cb.onError?.(code, messages[code] || `播放發生錯誤 (代碼 ${code})`);
  }

  _syncNativePlaylist() {
    try {
      const ids = this.player.getPlaylist?.();
      if (!Array.isArray(ids) || ids.length === 0) return;

      // If user pasted a watch?v=X&list=Y link and playlist started at 0, jump to X!
      if (this.targetVideoAfterPlaylistLoad) {
        const wanted = this.targetVideoAfterPlaylistLoad;
        this.targetVideoAfterPlaylistLoad = null;
        const foundIdx = ids.indexOf(wanted);
        const curIdx = this.player.getPlaylistIndex?.() ?? 0;
        if (foundIdx >= 0 && foundIdx !== curIdx) {
          this.player.playVideoAt(foundIdx);
        }
      }

      const curIdx = this.player.getPlaylistIndex?.() ?? 0;
      const sameList =
        this.queue.length === ids.length &&
        this.queue.every((q, i) => q.videoId === ids[i]);

      if (!sameList) {
        this.queue = ids.map((vid) => {
          const cached = oembedCache.get(vid);
          return {
            videoId: vid,
            title: cached?.title || '',
            author: cached?.author || '',
          };
        });
        this._hydratePlaylistBatch(ids, curIdx);
      }
      this.queueIndex = curIdx;
      this.cb.onQueueChange?.(this.queue, this.queueIndex);
    } catch {
      // ignore
    }
  }

  async _hydratePlaylistBatch(ids, focusIndex = 0) {
    // Hydrate current + nearby 18 items first
    const ordered = [];
    const maxCount = Math.min(ids.length, 30);
    for (let offset = 0; offset < maxCount; offset++) {
      const idx = (focusIndex + offset) % ids.length;
      if (!ordered.includes(ids[idx])) ordered.push(ids[idx]);
    }

    for (const vid of ordered) {
      await this._hydrateQueueItem(vid);
    }
  }

  async _hydrateQueueItem(videoId) {
    const info = await fetchTrackOembed(videoId);
    if (!info) return;
    let changed = false;
    for (const item of this.queue) {
      if (item.videoId === videoId && (!item.title || item.title === '載入中…')) {
        item.title = info.title;
        item.author = info.author;
        changed = true;
      }
    }
    if (changed) {
      this.cb.onQueueChange?.(this.queue, this.queueIndex);
    }
  }

  async _emitTrackIfChanged(videoId, videoData = null) {
    if (!videoId) return;
    const isNewTrack = videoId !== this.currentVideoId;
    if (!isNewTrack && this._lastTrackHadMeta) return;

    this.currentVideoId = videoId;
    let title = videoData?.title || '';
    let author = videoData?.author || '';

    if (!title) {
      const oembed = await fetchTrackOembed(videoId);
      if (oembed && this.currentVideoId === videoId) {
        title = oembed.title;
        author = oembed.author;
      }
    }

    this._lastTrackHadMeta = Boolean(title);
    const duration = this.getDuration();

    // Sync title into queue entry
    const qItem = this.queue.find((q) => q.videoId === videoId);
    if (qItem && title) {
      qItem.title = title;
      qItem.author = author;
      this.cb.onQueueChange?.(this.queue, this.queueIndex);
    }

    if (title || isNewTrack) {
      this._updateMediaSession(title || 'YouTube Music', author || 'YTM 靈動歌詞', videoId);
      this.cb.onTrackChange?.({
        videoId,
        playlistId: this.currentPlaylistId,
        rawTitle: title,
        rawAuthor: author,
        duration,
      });
    }
  }

  _safeGetVideoData() {
    try {
      return this.player?.getVideoData?.() || null;
    } catch {
      return null;
    }
  }

  _armAutoplayWatchdog() {
    this._clearAutoplayWatchdog();
    this.autoplayTimer = setTimeout(() => {
      const YTState = window.YT?.PlayerState || { PLAYING: 1, BUFFERING: 3 };
      if (this.state !== YTState.PLAYING && this.state !== YTState.BUFFERING && this.currentVideoId) {
        this.cb.onAutoplayBlocked?.(true);
      }
    }, 1700);
  }

  _clearAutoplayWatchdog() {
    if (this.autoplayTimer) {
      clearTimeout(this.autoplayTimer);
      this.autoplayTimer = null;
    }
  }

  _setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => this.togglePlay());
      navigator.mediaSession.setActionHandler('pause', () => this.togglePlay());
      navigator.mediaSession.setActionHandler('previoustrack', () => this.prevTrack());
      navigator.mediaSession.setActionHandler('nexttrack', () => this.nextTrack());
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') this.seekTo(details.seekTime);
      });
    } catch {
      // ignore unsupported actions on older iOS
    }
  }

  _updateMediaSession(title, artist, videoId) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist,
        album: 'YouTube Music 靈動歌詞',
        artwork: [
          { src: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' },
          { src: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, sizes: '1280x720', type: 'image/jpeg' },
        ],
      });
    } catch {
      // ignore
    }
  }

  async _requestWakeLock() {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      this.wakeLockSentinel = await navigator.wakeLock.request('screen');
      this.wakeLockSentinel.addEventListener('release', () => {
        this.wakeLockSentinel = null;
      });
    } catch {
      // ignore battery saver / unsupported
    }
  }

  async _releaseWakeLock() {
    try {
      if (this.wakeLockSentinel) {
        await this.wakeLockSentinel.release();
        this.wakeLockSentinel = null;
      }
    } catch {
      // ignore
    }
  }

  _bindVisibilityWakeLock() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wakeLockEnabled && this.isPlaying()) {
        this._requestWakeLock();
      }
    });
  }
}
