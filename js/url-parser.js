/**
 * YouTube & YouTube Music URL / Share Text Parser
 * Supports single tracks, playlists, albums (OLAK5uy_), browse/VL links, shorts, and raw IDs.
 */

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^(PL|OLAK5uy_|RD|UU|LL|FL|WL|EL)[A-Za-z0-9_-]{8,}$/;
const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"')]+/i;

export function isEphemeralMixList(listId) {
  if (!listId) return false;
  return listId === 'LM' || /^RD[A-Za-z0-9_-]+$/.test(listId);
}

export function extractVideoId(input) {
  const parsed = parseYouTubeInput(input);
  return parsed ? parsed.videoId : null;
}

/**
 * Parse arbitrary user input (URL, iOS Share Sheet text, or raw ID)
 * @param {string} rawInput
 * @returns {{
 *   type: 'video' | 'playlist' | 'video_in_playlist',
 *   videoId: string | null,
 *   playlistId: string | null,
 *   index: number,
 *   startSeconds: number,
 *   originalUrl: string
 * } | null}
 */
export function parseYouTubeInput(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // 1. Raw Video ID
  if (VIDEO_ID_RE.test(trimmed)) {
    return {
      type: 'video',
      videoId: trimmed,
      playlistId: null,
      index: 0,
      startSeconds: 0,
      originalUrl: `https://music.youtube.com/watch?v=${trimmed}`,
    };
  }

  // 2. Raw Playlist ID
  if (PLAYLIST_ID_RE.test(trimmed)) {
    return {
      type: 'playlist',
      videoId: null,
      playlistId: trimmed,
      index: 0,
      startSeconds: 0,
      originalUrl: `https://music.youtube.com/playlist?list=${trimmed}`,
    };
  }

  // 3. Extract URL from share text (e.g. iOS YouTube Music Share Sheet)
  let candidateUrl = trimmed;
  const urlMatch = trimmed.match(URL_IN_TEXT_RE);
  if (urlMatch) {
    candidateUrl = urlMatch[0].replace(/[.,!?;:]+$/, '');
  } else if (/^(music\.|www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(trimmed)) {
    candidateUrl = `https://${trimmed}`;
  }

  let url;
  try {
    url = new URL(candidateUrl);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const isYT =
    host === 'youtu.be' ||
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com';

  if (!isYT) return null;

  let videoId = null;
  let playlistId = url.searchParams.get('list') || null;
  const rawIndex = url.searchParams.get('index');
  const index = rawIndex && /^\d+$/.test(rawIndex) ? Math.max(0, parseInt(rawIndex, 10) - 1) : 0;
  const startSeconds = parseTimestampParam(url.searchParams.get('t') || url.searchParams.get('start'));

  const pathParts = url.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    if (pathParts[0] && VIDEO_ID_RE.test(pathParts[0])) {
      videoId = pathParts[0];
    }
  } else {
    const vParam = url.searchParams.get('v');
    if (vParam && VIDEO_ID_RE.test(vParam)) {
      videoId = vParam;
    } else if (pathParts[0] === 'shorts' || pathParts[0] === 'embed' || pathParts[0] === 'live' || pathParts[0] === 'v') {
      if (pathParts[1] && VIDEO_ID_RE.test(pathParts[1])) {
        videoId = pathParts[1];
      }
    } else if (pathParts[0] === 'browse' && pathParts[1]) {
      // YouTube Music browse playlist link: /browse/VLPL... or /browse/VLOLAK5uy_...
      const browseId = pathParts[1];
      if (browseId.startsWith('VL') && browseId.length > 4) {
        playlistId = browseId.slice(2);
      }
    }
  }

  if (playlistId) {
    playlistId = playlistId.trim();
  }

  if (!videoId && !playlistId) return null;

  const type = videoId && playlistId
    ? 'video_in_playlist'
    : playlistId
      ? 'playlist'
      : 'video';

  return {
    type,
    videoId,
    playlistId,
    index,
    startSeconds,
    originalUrl: candidateUrl,
  };
}

function parseTimestampParam(val) {
  if (!val) return 0;
  if (/^\d+$/.test(val)) return parseInt(val, 10);
  let total = 0;
  const h = val.match(/(\d+)h/i);
  const m = val.match(/(\d+)m/i);
  const s = val.match(/(\d+)s/i);
  if (h) total += parseInt(h[1], 10) * 3600;
  if (m) total += parseInt(m[1], 10) * 60;
  if (s) total += parseInt(s[1], 10);
  return total;
}

export function buildShareUrl(videoId, playlistId) {
  const base = `${location.origin}${location.pathname}`;
  const params = new URLSearchParams();
  if (videoId) params.set('v', videoId);
  if (playlistId && !isEphemeralMixList(playlistId)) params.set('list', playlistId);
  return `${base}?${params.toString()}`;
}
