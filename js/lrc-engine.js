/**
 * LRCLIB Synced Lyrics Fetcher, Smart Duration-Aware Scorer,
 * LRC / Enhanced-LRC (<mm:ss.xx>) Parser & Word-Level Karaoke Tokenizer
 */

const LRCLIB_API = 'https://lrclib.net/api';

const NOISE_PATTERNS = [
  /\s*[\(\[【「]?\s*(official\s*(music\s*)?video|official\s*mv|official\s*audio|official\s*lyric\s*video|official\s*visualizer|music\s*video|lyric\s*video|lyrics?|mv|m\/v|audio|visualizer|full\s*ver\.?|short\s*ver\.?|live|4k|hd|hq|remastered|side\s*[ab]|ver\.?|公式|完整版|高音質|動態歌詞)\s*[\)\]】」]?/gi,
  /\s*[\(\[【]([^)\]】]*(official|mv|m\/v|audio|video|lyric|ver\.|4k|hd|topic|sub|cc)[^)\]】]*)[\)\]】]/gi,
];

/**
 * Clean YouTube / YouTube Music title & channel author into structured { track, artist, queries }
 */
export function parseTrackMetadata(rawTitle = '', rawAuthor = '') {
  let title = (rawTitle || '').normalize('NFKC').trim();
  let artist = (rawAuthor || '')
    .normalize('NFKC')
    .replace(/\s*[-–—]\s*Topic$/i, '')
    .replace(/\s*(Official|VEVO|Music|Channel|LABELS|Entertainment|Records)\s*$/i, '')
    .trim();

  // Extract bracketed Japanese / Chinese song titles: e.g. YOASOBI「アイドル」 Official Music Video
  // or 周杰倫 Jay Chou【晴天 Sunny Day】-Official Music Video
  const jpBracket = title.match(/^(.+?)\s*[「『【]([^」』】]+)[」』】]/);
  const singleQuote = title.match(/^(.+?)\s*['‘]([^'’]{2,})['’]/);

  let parsedArtist = '';
  let parsedTrack = '';

  if (jpBracket) {
    parsedArtist = jpBracket[1].trim();
    parsedTrack = jpBracket[2].trim();
  } else if (singleQuote && singleQuote[1].length <= 42) {
    parsedArtist = singleQuote[1].trim();
    parsedTrack = singleQuote[2].trim();
  } else {
    // Strip noise tags first before splitting by " - "
    const cleaned = stripNoiseTags(title);
    const sepMatch = cleaned.match(/^(.+?)\s+[-–—|]\s+(.+)$/);
    if (sepMatch) {
      parsedArtist = sepMatch[1].trim();
      parsedTrack = sepMatch[2].trim();
    } else {
      parsedTrack = cleaned;
      parsedArtist = artist;
    }
  }

  // Clean noise from extracted track & artist
  parsedTrack = stripNoiseTags(parsedTrack);
  parsedArtist = stripNoiseTags(parsedArtist)
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If parsedTrack contains both Chinese + English like "晴天 Sunny Day", also prepare primary token
  const primaryTrack = parsedTrack.split(/\s{2,}|\s*\/\s*/)[0].trim();
  const cjkOnlyTrack = (() => {
    const m = parsedTrack.match(/^([\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\s]+?)\s+[A-Za-z][A-Za-z0-9\s']+$/);
    return m ? m[1].trim() : '';
  })();
  const primaryArtist = (() => {
    const m = parsedArtist.match(/^([\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]+)\s+[A-Za-z]/);
    return m ? m[1].trim() : parsedArtist;
  })();

  const finalArtist = parsedArtist || artist;
  const finalTrack = parsedTrack || stripNoiseTags(title) || rawTitle;

  const queries = [];
  const pushQ = (q) => {
    const clean = (q || '').replace(/\s+/g, ' ').trim();
    if (clean.length >= 2 && !queries.includes(clean)) queries.push(clean);
  };

  if (primaryArtist && cjkOnlyTrack) pushQ(`${primaryArtist} ${cjkOnlyTrack}`);
  if (finalArtist && finalTrack) pushQ(`${finalArtist} ${finalTrack}`);
  if (artist && finalTrack && artist.toLowerCase() !== finalArtist.toLowerCase()) {
    pushQ(`${artist} ${finalTrack}`);
  }
  if (cjkOnlyTrack) pushQ(cjkOnlyTrack);
  if (primaryTrack) pushQ(primaryTrack);
  pushQ(stripNoiseTags(title));

  return {
    track: finalTrack,
    artist: finalArtist,
    cleanDisplayTitle: cjkOnlyTrack || finalTrack || rawTitle,
    cleanDisplayArtist: finalArtist || artist || 'YouTube Music',
    queries,
    wantsInstrumental: /\b(inst|instrumental|off\s*vocal|karaoke)\b|伴奏|純音樂/i.test(rawTitle),
  };
}

function stripNoiseTags(str) {
  let out = str || '';
  for (const re of NOISE_PATTERNS) {
    out = out.replace(re, ' ');
  }
  return out
    .replace(/\s*[-–—|:]\s*$/, '')
    .replace(/^\s*[-–—|:]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Fetch and rank LRCLIB candidates for a YouTube Music track
 * @param {{ rawTitle: string, rawAuthor: string, duration?: number }} info
 */
export async function searchLyricsForTrack({ rawTitle, rawAuthor, duration = 0 }) {
  const meta = parseTrackMetadata(rawTitle, rawAuthor);
  const candidateMap = new Map();

  // 1. Try exact /api/get if we have track + artist + duration
  if (meta.track && meta.artist && duration > 20) {
    try {
      const params = new URLSearchParams({
        track_name: meta.track,
        artist_name: meta.artist,
        duration: String(Math.round(duration)),
      });
      const res = await fetch(`${LRCLIB_API}/get?${params.toString()}`);
      if (res.ok) {
        const item = await res.json();
        if (item && item.id) candidateMap.set(item.id, item);
      }
    } catch {
      // ignore exact lookup miss
    }
  }

  // 2. Run top 2-3 search queries in parallel / sequence until we have strong synced matches
  for (const q of meta.queries.slice(0, 3)) {
    try {
      const res = await fetch(`${LRCLIB_API}/search?q=${encodeURIComponent(q)}`);
      if (!res.ok) continue;
      const items = await res.json();
      if (Array.isArray(items)) {
        for (const it of items) {
          if (it && it.id && !candidateMap.has(it.id)) {
            candidateMap.set(it.id, it);
          }
        }
      }
      // Stop early if we already found a strong synced duration-close match
      const rankedSoFar = rankCandidates([...candidateMap.values()], meta, duration);
      if (rankedSoFar.length > 0 && rankedSoFar[0]._score >= 155) {
        break;
      }
    } catch {
      // continue to next query
    }
  }

  const ranked = rankCandidates([...candidateMap.values()], meta, duration);
  return {
    meta,
    best: ranked[0] || null,
    candidates: ranked.slice(0, 20),
  };
}

/**
 * Manual search query on LRCLIB (for user lyrics picker)
 */
export async function manualSearchLrclib(query, duration = 0) {
  const q = (query || '').trim();
  if (!q) return [];
  const res = await fetch(`${LRCLIB_API}/search?q=${encodeURIComponent(q)}`);
  if (!res.ok) return [];
  const items = await res.json();
  if (!Array.isArray(items)) return [];
  const meta = { track: q, artist: '', wantsInstrumental: /\b(inst|instrumental)\b/i.test(q) };
  return rankCandidates(items, meta, duration).slice(0, 25);
}

function rankCandidates(items, meta, targetDuration) {
  const trackTokens = tokenizeMatch(meta.track);
  const artistTokens = tokenizeMatch(meta.artist);

  return items
    .map((item) => {
      let score = 0;
      const synced = item.syncedLyrics || '';
      const plain = item.plainLyrics || '';
      const syncedLines = synced ? (synced.match(/\[\d{1,2}:\d{2}/g) || []).length : 0;

      if (syncedLines >= 6) {
        score += 110;
      } else if (syncedLines > 0) {
        score += 55;
      } else if (plain.trim().length > 20) {
        score += 25;
      } else {
        score -= 80;
      }

      // Bonus for word-level enhanced LRC timestamps <mm:ss.xx>
      if (synced && /<\d{1,2}:\d{2}(?:\.\d{1,3})?>/.test(synced)) {
        score += 18;
      }

      // Penalize instrumental versions unless specifically requested
      const titleLower = `${item.trackName || ''} ${item.albumName || ''}`.toLowerCase();
      const isInst =
        Boolean(item.instrumental) ||
        /\b(inst|instrumental|off\s*vocal|karaoke|backing\s*track)\b|\(inst\)|伴奏/i.test(titleLower);
      if (isInst && !meta.wantsInstrumental) {
        score -= 160;
      }

      // Duration matching (huge signal for MV vs Studio Audio alignment!)
      if (targetDuration > 20 && typeof item.duration === 'number' && item.duration > 0) {
        const diff = Math.abs(item.duration - targetDuration);
        if (diff <= 2) score += 55;
        else if (diff <= 5) score += 42;
        else if (diff <= 10) score += 26;
        else if (diff <= 20) score += 12;
        else if (diff > 45) score -= 22;
      }

      // Track & artist relevance
      const candTrackNorm = normalizeForMatch(item.trackName || '');
      const candArtistNorm = normalizeForMatch(item.artistName || '');
      const targetTrackNorm = normalizeForMatch(meta.track || '');

      if (targetTrackNorm && candTrackNorm === targetTrackNorm) {
        score += 34;
      } else {
        const trackHits = trackTokens.filter((t) => candTrackNorm.includes(t)).length;
        if (trackTokens.length > 0) {
          score += Math.round((trackHits / trackTokens.length) * 28);
        }
      }

      if (artistTokens.length > 0) {
        const artistHits = artistTokens.filter((t) => candArtistNorm.includes(t) || candTrackNorm.includes(t)).length;
        score += Math.round((artistHits / artistTokens.length) * 22);
      }

      return { ...item, _score: score, _syncedLineCount: syncedLines };
    })
    .sort((a, b) => b._score - a._score);
}

function normalizeForMatch(str) {
  return (str || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function tokenizeMatch(str) {
  return normalizeForMatch(str)
    .split(/\s+/)
    .filter((t) => t.length >= 1);
}

/**
 * Parse LRC / Enhanced-LRC (or plain lyrics) into renderable timed lines with word-level karaoke tokens
 * @param {object} lrclibRecord
 * @param {number} [trackDuration=0]
 */
export function parseLyricsRecord(lrclibRecord, trackDuration = 0) {
  if (!lrclibRecord) {
    return { synced: false, enhanced: false, lines: [], plainText: '' };
  }

  if (lrclibRecord.syncedLyrics && lrclibRecord.syncedLyrics.trim()) {
    return parseLrc(lrclibRecord.syncedLyrics, trackDuration);
  }

  if (lrclibRecord.plainLyrics && lrclibRecord.plainLyrics.trim()) {
    const rawLines = lrclibRecord.plainLyrics
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return {
      synced: false,
      enhanced: false,
      plainText: lrclibRecord.plainLyrics,
      lines: rawLines.map((text, idx) => ({
        index: idx,
        time: -1,
        endTime: -1,
        text,
        tokens: tokenizeForKaraoke(text, 0, 1),
        translation: '',
        romanization: '',
        isInterludeBefore: false,
      })),
    };
  }

  return { synced: false, enhanced: false, lines: [], plainText: '' };
}

/**
 * Parse standard & enhanced LRC format
 */
export function parseLrc(lrcText, trackDuration = 0) {
  const rawLines = lrcText.split(/\r?\n/);
  let lrcOffsetSec = 0;
  let hasEnhancedTags = false;
  const entries = [];

  const lineTimeRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const enhancedTagRe = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Parse [offset:±ms]
    const offsetMatch = trimmed.match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
    if (offsetMatch) {
      lrcOffsetSec = parseInt(offsetMatch[1], 10) / 1000;
      continue;
    }

    // Skip metadata tags like [ar:...] [ti:...]
    if (/^\[(ar|ti|al|by|re|ve|length|au):/i.test(trimmed)) continue;

    const times = [];
    lineTimeRe.lastIndex = 0;
    let m;
    while ((m = lineTimeRe.exec(trimmed)) !== null) {
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const frac = m[3] ? parseFracMs(m[3]) : 0;
      times.push(Math.max(0, min * 60 + sec + frac + lrcOffsetSec));
    }

    if (times.length === 0) continue;

    const content = trimmed.replace(lineTimeRe, '').trim();
    // Skip pure empty spacer timestamps (we handle instrumental gaps dynamically)
    if (!content || /^[♪♫🎵🎶\s\-~•·.…]+$/.test(content)) {
      // Keep as empty marker to terminate previous line's karaoke sweep accurately!
      for (const t of times) {
        entries.push({ time: t, text: '', rawContent: '', isSpacer: true });
      }
      continue;
    }

    const isEnhanced = enhancedTagRe.test(content);
    enhancedTagRe.lastIndex = 0;
    if (isEnhanced) hasEnhancedTags = true;

    const cleanText = content.replace(enhancedTagRe, '').replace(/\s+/g, ' ').trim();
    for (const t of times) {
      entries.push({
        time: t,
        text: cleanText,
        rawContent: content,
        isEnhanced,
        isSpacer: false,
      });
    }
  }

  // Sort chronologically
  entries.sort((a, b) => a.time - b.time);

  // Deduplicate identical-time identical-text lines and compute exact endTimes using spacers
  const lines = [];
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    if (cur.isSpacer) continue;

    // Look ahead for next entry (even a spacer!) to bound end time
    const nextEntry = entries[i + 1];
    const nextLyric = entries.slice(i + 1).find((e) => !e.isSpacer);

    const rawWindow = nextEntry
      ? Math.max(0.45, nextEntry.time - cur.time)
      : trackDuration > cur.time + 1
        ? Math.min(8, trackDuration - cur.time)
        : 5.0;

    // Estimate realistic singing duration so long instrumental gaps don't stretch karaoke sweep
    const charWeight = estimateLineWeight(cur.text);
    const maxNaturalDur = Math.max(2.6, Math.min(9.5, charWeight * 0.34 + 1.2));
    const endTime = cur.time + Math.min(rawWindow * 0.94, rawWindow > 8.5 ? maxNaturalDur : rawWindow * 0.94);

    // Check if there's an instrumental gap >= 5.2s before this line
    const prevLyric = lines[lines.length - 1];
    const gapBefore = prevLyric ? cur.time - prevLyric.endTime : cur.time;
    const isInterludeBefore = lines.length === 0 ? cur.time >= 4.2 : gapBefore >= 4.8;

    const tokens = cur.isEnhanced
      ? parseEnhancedTokens(cur.rawContent, cur.time, endTime)
      : tokenizeForKaraoke(cur.text, cur.time, endTime);

    lines.push({
      index: lines.length,
      time: cur.time,
      endTime,
      nextTime: nextLyric ? nextLyric.time : endTime + 4,
      text: cur.text,
      tokens,
      translation: '',
      romanization: '',
      isInterludeBefore,
      interludeStart: prevLyric ? prevLyric.endTime + 0.35 : 0.4,
    });
  }

  return {
    synced: lines.length > 0,
    enhanced: hasEnhancedTags,
    lines,
    plainText: lines.map((l) => l.text).join('\n'),
  };
}

function parseFracMs(fracStr) {
  if (fracStr.length === 1) return parseInt(fracStr, 10) / 10;
  if (fracStr.length === 2) return parseInt(fracStr, 10) / 100;
  return parseInt(fracStr.slice(0, 3), 10) / 1000;
}

function parseEnhancedTokens(rawContent, lineStart, lineEnd) {
  const re = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;
  const parts = [];
  let lastIdx = 0;
  let lastTime = lineStart;
  let m;

  while ((m = re.exec(rawContent)) !== null) {
    const chunk = rawContent.slice(lastIdx, m.index);
    const nextTime = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + (m[3] ? parseFracMs(m[3]) : 0);
    if (chunk) {
      parts.push({ text: chunk, start: lastTime, end: Math.max(lastTime + 0.08, nextTime) });
    }
    lastTime = nextTime;
    lastIdx = re.lastIndex;
  }

  const tail = rawContent.slice(lastIdx);
  if (tail) {
    parts.push({ text: tail, start: lastTime, end: Math.max(lastTime + 0.25, lineEnd) });
  }

  return parts.length > 0 ? parts : tokenizeForKaraoke(rawContent.replace(re, ''), lineStart, lineEnd);
}

/**
 * Split a lyric line into word/character karaoke tokens with weighted natural vocal timing.
 * - Spaced languages (EN, KR, Romaji): splits cleanly into words (keeps spaces attached, never breaks words)
 * - Unspaced CJK (JA, ZH): splits into individual characters (attaching trailing punctuation) so every glyph glides smoothly
 */
export function tokenizeForKaraoke(text, startTime, endTime) {
  if (!text) return [];

  const units = [];
  // Match: Latin/number word + optional punctuation + trailing space, OR Hangul word + space, OR single CJK char + punctuation + optional space
  const tokenRe = /([A-Za-z0-9À-ÖØ-öø-ÿ'’\-]+[,.;!?…"”)\]]*\s*|[\uAC00-\uD7AF]+[,.;!?…"”)\]]*\s*|[\u3040-\u30FF\u4E00-\u9FFF\u3400-\u4DBF][っッーぁぃぅぇぉゃゅょァィゥェォャュョ、。！？…,.!?;:）」』】]*\s*|[^\s]+\s*)/g;

  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m[0]) units.push(m[0]);
  }

  if (units.length === 0) {
    return [{ text, start: startTime, end: endTime }];
  }

  const weights = units.map((u) => {
    const trimmed = u.trim();
    if (!trimmed) return 0.2;
    let w = 0;
    for (const ch of trimmed) {
      if (/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(ch)) {
        w += 1.25;
      } else if (/[A-Za-z0-9]/.test(ch)) {
        w += 0.34;
      } else if (/[,，、。！？!?…]/.test(ch)) {
        w += 0.75; // slight breathing pause on punctuation
      } else {
        w += 0.15;
      }
    }
    if (/\s$/.test(u)) w += 0.18;
    return Math.max(0.35, w);
  });

  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const dur = Math.max(0.35, endTime - startTime);

  let cursor = startTime;
  return units.map((unit, idx) => {
    const sliceDur = (weights[idx] / totalWeight) * dur;
    const tok = {
      text: unit,
      start: cursor,
      end: idx === units.length - 1 ? endTime : cursor + sliceDur,
    };
    cursor += sliceDur;
    return tok;
  });
}

function estimateLineWeight(text) {
  let w = 0;
  for (const ch of text) {
    if (/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(ch)) w += 1.0;
    else if (/[A-Za-z0-9]/.test(ch)) w += 0.28;
    else if (/[,，、]/.test(ch)) w += 0.6;
  }
  return Math.max(2, w);
}
