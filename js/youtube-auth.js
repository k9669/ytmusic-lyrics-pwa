/**
 * Google OAuth 2.0 (GIS Popup + iOS PWA Redirect Fallback) & YouTube Data API v3 Client
 * Enables reading user's public/unlisted/private playlists, Liked Music, and in-app music search
 * purely from a static GitHub Pages PWA with zero backend required.
 */

const CLIENT_ID_KEY = 'ytm_lyrics_google_client_id_v1';
const TOKEN_KEY = 'ytm_lyrics_google_token_v1';
const OAUTH_STATE_KEY = 'ytm_lyrics_oauth_state_v1';
const YT_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
const YT_API_BASE = 'https://www.googleapis.com/youtube/v3';

let gisPromise = null;

export function getSavedClientId() {
  try {
    return (localStorage.getItem(CLIENT_ID_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveClientId(clientId) {
  const clean = (clientId || '').trim();
  try {
    if (clean) localStorage.setItem(CLIENT_ID_KEY, clean);
    else localStorage.removeItem(CLIENT_ID_KEY);
  } catch {
    // ignore
  }
  return clean;
}

export function isValidClientId(clientId) {
  return /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/i.test((clientId || '').trim());
}

export function getExpectedOrigin() {
  return location.origin;
}

export function getExpectedRedirectUri() {
  return `${location.origin}${location.pathname}`;
}

function loadGisScript() {
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) {
      resolve(window.google.accounts.oauth2);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.oauth2) {
        resolve(window.google.accounts.oauth2);
      } else {
        reject(new Error('Google Identity Services 未能正確初始化'));
      }
    };
    script.onerror = () => {
      gisPromise = null;
      reject(new Error('無法載入 Google 登入元件，請檢查網路連線'));
    };
    document.head.appendChild(script);
  });
  return gisPromise;
}

export class YouTubeAccountClient {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.accessToken = '';
    this.expiresAt = 0;
    this.profile = null;
    this.playlistsCache = null;
    this.playlistItemsCache = new Map();
    this.likedCache = null;

    this._restoreToken();
    this._consumeRedirectHash();
  }

  isSignedIn() {
    return Boolean(this.accessToken && Date.now() < this.expiresAt - 15000);
  }

  getRemainingMinutes() {
    if (!this.isSignedIn()) return 0;
    return Math.max(1, Math.round((this.expiresAt - Date.now()) / 60000));
  }

  _restoreToken() {
    try {
      const raw = localStorage.getItem(TOKEN_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data?.accessToken && data?.expiresAt && Date.now() < data.expiresAt - 15000) {
        this.accessToken = data.accessToken;
        this.expiresAt = data.expiresAt;
        this.profile = data.profile || null;
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    } catch {
      // ignore
    }
  }

  _persistToken() {
    try {
      if (this.accessToken) {
        localStorage.setItem(
          TOKEN_KEY,
          JSON.stringify({
            accessToken: this.accessToken,
            expiresAt: this.expiresAt,
            profile: this.profile,
          })
        );
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    } catch {
      // ignore
    }
  }

  /**
   * Handle OAuth 2.0 Redirect fallback response (#access_token=...&expires_in=...&state=...)
   */
  _consumeRedirectHash() {
    if (!location.hash || !location.hash.includes('access_token=')) return false;
    const hashParams = new URLSearchParams(location.hash.slice(1));
    const token = hashParams.get('access_token');
    const expiresIn = parseInt(hashParams.get('expires_in') || '3600', 10);
    const state = hashParams.get('state') || '';

    // Always strip token from URL bar immediately
    try {
      history.replaceState(null, '', `${location.pathname}${location.search}`);
    } catch {
      // ignore
    }

    const expectedState = sessionStorage.getItem(OAUTH_STATE_KEY) || '';
    sessionStorage.removeItem(OAUTH_STATE_KEY);

    if (!token || (expectedState && state !== expectedState)) {
      return false;
    }

    this.accessToken = token;
    this.expiresAt = Date.now() + Math.max(300, expiresIn) * 1000;
    this.clearDataCache();
    this._persistToken();
    return true;
  }

  /**
   * Primary sign-in via Google Identity Services Popup (only requires Authorized JS Origin)
   */
  async signInPopup(clientId, { prompt = 'select_account' } = {}) {
    const cid = saveClientId(clientId);
    if (!isValidClientId(cid)) {
      throw new Error('Client ID 格式不正確，應以 .apps.googleusercontent.com 結尾');
    }

    const oauth2 = await loadGisScript();
    return new Promise((resolve, reject) => {
      try {
        const tokenClient = oauth2.initTokenClient({
          client_id: cid,
          scope: YT_SCOPE,
          prompt,
          callback: async (resp) => {
            if (resp.error) {
              reject(new Error(mapOAuthError(resp.error, resp.error_description)));
              return;
            }
            if (!resp.access_token) {
              reject(new Error('未收到 Google 存取權杖，請再試一次'));
              return;
            }
            this.accessToken = resp.access_token;
            this.expiresAt = Date.now() + Math.max(300, Number(resp.expires_in || 3600)) * 1000;
            this.clearDataCache();
            this._persistToken();
            try {
              await this.fetchMyProfile(true);
            } catch {
              // profile is optional if channel hasn't been created
            }
            this.cb.onAuthChange?.(true, this.profile);
            resolve(this.profile);
          },
          error_callback: (err) => {
            if (err?.type === 'popup_closed') {
              reject(new Error('已取消 Google 登入視窗'));
            } else if (err?.type === 'popup_failed_to_open') {
              reject(new Error('彈出視窗遭瀏覽器阻擋，請改用下方「跳轉頁面登入」'));
            } else {
              reject(new Error('Google 登入未完成，請確認已加入目前網址至已授權來源'));
            }
          },
        });
        tokenClient.requestAccessToken();
      } catch (e) {
        reject(e);
      }
    });
  }

  /**
   * Redirect fallback sign-in (works reliably if popup is blocked on iOS Safari / PWA)
   */
  signInRedirect(clientId) {
    const cid = saveClientId(clientId);
    if (!isValidClientId(cid)) {
      throw new Error('Client ID 格式不正確，應以 .apps.googleusercontent.com 結尾');
    }

    const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try {
      sessionStorage.setItem(OAUTH_STATE_KEY, state);
    } catch {
      // ignore
    }

    const params = new URLSearchParams({
      client_id: cid,
      redirect_uri: getExpectedRedirectUri(),
      response_type: 'token',
      scope: YT_SCOPE,
      include_granted_scopes: 'true',
      prompt: 'select_account',
      state,
    });
    window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  }

  signOut() {
    const oldToken = this.accessToken;
    this.accessToken = '';
    this.expiresAt = 0;
    this.profile = null;
    this.clearDataCache();
    this._persistToken();

    if (oldToken && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(oldToken, () => {});
      } catch {
        // ignore
      }
    }
    this.cb.onAuthChange?.(false, null);
  }

  clearDataCache() {
    this.playlistsCache = null;
    this.playlistItemsCache.clear();
    this.likedCache = null;
  }

  async _apiFetch(path, params = {}) {
    if (!this.isSignedIn()) {
      const err = new Error('登入憑證已過期，請重新登入 Google 帳號');
      err.code = 401;
      throw err;
    }

    const url = new URL(`${YT_API_BASE}/${path}`);
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    });

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });

    if (res.status === 401) {
      this.accessToken = '';
      this.expiresAt = 0;
      this._persistToken();
      this.cb.onAuthChange?.(false, null);
      const err = new Error('Google 登入已逾時（約 1 小時），請再點一次登入續約');
      err.code = 401;
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const apiMsg = data?.error?.message || `YouTube API 錯誤 (${res.status})`;
      if (res.status === 403 && /quota/i.test(apiMsg)) {
        throw new Error('今日 YouTube API 免費配額已達上限，明日將自動重置');
      }
      if (res.status === 403 && /accessNotConfigured|not been used/i.test(apiMsg)) {
        throw new Error('請先在 Google Cloud 啟用「YouTube Data API v3」');
      }
      throw new Error(apiMsg);
    }

    return data;
  }

  async fetchMyProfile(force = false) {
    if (this.profile && !force) return this.profile;
    const data = await this._apiFetch('channels', {
      part: 'snippet',
      mine: 'true',
      maxResults: 1,
    });
    const ch = data.items?.[0];
    this.profile = ch
      ? {
          id: ch.id,
          title: ch.snippet?.title || 'YouTube 帳號',
          handle: ch.snippet?.customUrl || '',
          avatar: ch.snippet?.thumbnails?.default?.url || '',
        }
      : {
          id: 'me',
          title: '已連結 Google 帳號',
          handle: '',
          avatar: '',
        };
    this._persistToken();
    return this.profile;
  }

  /**
   * Fetch all user playlists (Public, Unlisted, and Private!)
   */
  async fetchMyPlaylists({ force = false } = {}) {
    if (this.playlistsCache && !force) return this.playlistsCache;

    const all = [];
    let pageToken = '';
    for (let page = 0; page < 4; page++) {
      const data = await this._apiFetch('playlists', {
        part: 'snippet,contentDetails,status',
        mine: 'true',
        maxResults: 50,
        pageToken,
      });
      const items = (data.items || []).map((p) => ({
        id: p.id,
        title: p.snippet?.title || '未命名歌單',
        channel: p.snippet?.channelTitle || '',
        count: p.contentDetails?.itemCount ?? 0,
        privacy: p.status?.privacyStatus || 'public',
        thumb:
          p.snippet?.thumbnails?.medium?.url ||
          p.snippet?.thumbnails?.default?.url ||
          '',
      }));
      all.push(...items);
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }

    this.playlistsCache = all;
    return all;
  }

  /**
   * Fetch tracks inside any playlist (including private playlists!)
   */
  async fetchPlaylistTracks(playlistId, { force = false, pageToken = '' } = {}) {
    const cacheKey = `${playlistId}:${pageToken}`;
    if (!force && this.playlistItemsCache.has(cacheKey)) {
      return this.playlistItemsCache.get(cacheKey);
    }

    const data = await this._apiFetch('playlistItems', {
      part: 'snippet,contentDetails,status',
      playlistId,
      maxResults: 50,
      pageToken,
    });

    const tracks = (data.items || [])
      .map((it) => {
        const vid = it.contentDetails?.videoId || it.snippet?.resourceId?.videoId || '';
        const title = it.snippet?.title || '';
        const privacy = it.status?.privacyStatus || '';
        if (!vid || title === 'Deleted video' || title === 'Private video' || privacy === 'private') {
          return null;
        }
        return {
          videoId: vid,
          title,
          author: it.snippet?.videoOwnerChannelTitle || it.snippet?.channelTitle || '',
          thumb:
            it.snippet?.thumbnails?.medium?.url ||
            it.snippet?.thumbnails?.default?.url ||
            `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        };
      })
      .filter(Boolean);

    const result = {
      tracks,
      nextPageToken: data.nextPageToken || '',
      totalResults: data.pageInfo?.totalResults ?? tracks.length,
    };
    this.playlistItemsCache.set(cacheKey, result);
    return result;
  }

  /**
   * Fetch user's Liked Music / Liked Videos (uses videos?myRating=like which works reliably across all accounts)
   */
  async fetchLikedTracks({ force = false, pageToken = '' } = {}) {
    if (!force && !pageToken && this.likedCache) {
      return this.likedCache;
    }

    const data = await this._apiFetch('videos', {
      part: 'snippet,status',
      myRating: 'like',
      maxResults: 50,
      pageToken,
    });

    const tracks = (data.items || [])
      .map((v) => {
        if (!v.id || v.status?.privacyStatus === 'private' || v.status?.embeddable === false) {
          return null;
        }
        return {
          videoId: v.id,
          title: v.snippet?.title || '',
          author: v.snippet?.channelTitle || '',
          categoryId: v.snippet?.categoryId || '',
          thumb:
            v.snippet?.thumbnails?.medium?.url ||
            v.snippet?.thumbnails?.default?.url ||
            `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
        };
      })
      .filter(Boolean);

    const result = {
      tracks,
      nextPageToken: data.nextPageToken || '',
      totalResults: data.pageInfo?.totalResults ?? tracks.length,
    };

    if (!pageToken) {
      this.likedCache = result;
    }
    return result;
  }

  /**
   * In-app YouTube Music Search (prioritizes embeddable Music category tracks)
   */
  async searchMusic(query) {
    const q = (query || '').trim();
    if (!q) return [];

    const data = await this._apiFetch('search', {
      part: 'snippet',
      type: 'video',
      videoCategoryId: '10', // Music
      videoEmbeddable: 'true',
      maxResults: 20,
      q,
    });

    return (data.items || [])
      .map((it) => {
        const vid = it.id?.videoId;
        if (!vid) return null;
        return {
          videoId: vid,
          title: decodeHtmlEntities(it.snippet?.title || ''),
          author: decodeHtmlEntities(it.snippet?.channelTitle || ''),
          thumb:
            it.snippet?.thumbnails?.medium?.url ||
            it.snippet?.thumbnails?.default?.url ||
            `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        };
      })
      .filter(Boolean);
  }
}

function mapOAuthError(code, desc) {
  if (code === 'access_denied') return '您已取消授權存取 YouTube 資料';
  if (code === 'invalid_client') return '找不到此 Client ID，請重新檢查是否複製完整';
  return desc || `Google 授權失敗 (${code})`;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
