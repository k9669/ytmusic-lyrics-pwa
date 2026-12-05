/**
 * Album Artwork Resolution & Fluid Ambient Palette Extractor
 * Resolves high-res YouTube thumbnails (skipping 120x90 placeholder maxres),
 * extracts 3 harmonious vibrant hues + deep obsidian base via offscreen Canvas,
 * and drives CSS variables + dynamic iOS PWA theme-color.
 */

const DEFAULT_PALETTE = {
  base: '#0b0a0e',
  c1: 'hsl(348, 62%, 28%)',
  c2: 'hsl(22, 68%, 24%)',
  c3: 'hsl(206, 52%, 22%)',
  accent: 'hsl(350, 88%, 68%)',
  accentSoft: 'hsla(350, 88%, 68%, 0.24)',
};

const thumbCache = new Map();

/**
 * Resolve best non-placeholder YouTube thumbnail URL and whether it has 4:3 letterbox bars
 * @param {string} videoId
 * @returns {Promise<{ url: string, isLetterboxed: boolean, img: HTMLImageElement | null }>}
 */
export async function resolveBestThumbnail(videoId) {
  if (!videoId) {
    return { url: '', isLetterboxed: false, img: null };
  }
  if (thumbCache.has(videoId)) {
    return thumbCache.get(videoId);
  }

  const candidates = [
    { url: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, isLetterboxed: false },
    { url: `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`, isLetterboxed: true },
    { url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, isLetterboxed: true },
  ];

  for (const cand of candidates) {
    const img = await loadCorsImage(cand.url);
    // YouTube returns a 120x90 gray placeholder with HTTP 200 when maxres/sd is absent
    if (img && img.naturalWidth > 160) {
      const result = { url: cand.url, isLetterboxed: cand.isLetterboxed, img };
      thumbCache.set(videoId, result);
      return result;
    }
  }

  const fallback = {
    url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    isLetterboxed: true,
    img: null,
  };
  return fallback;
}

function loadCorsImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Extract 3 balanced ambient hues + obsidian base from a loaded CORS image
 * @param {HTMLImageElement | null} img
 * @returns {{ base: string, c1: string, c2: string, c3: string, accent: string, accentSoft: string }}
 */
export function extractPaletteFromImage(img) {
  if (!img || !img.naturalWidth) return { ...DEFAULT_PALETTE };

  try {
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { ...DEFAULT_PALETTE };

    // Crop inner 72% to skip black letterboxing bars on 4:3 thumbnails
    const sx = Math.floor(img.naturalWidth * 0.14);
    const sy = Math.floor(img.naturalHeight * 0.16);
    const sw = Math.floor(img.naturalWidth * 0.72);
    const sh = Math.floor(img.naturalHeight * 0.68);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, size, size);

    const { data } = ctx.getImageData(0, 0, size, size);

    // 24 hue buckets (15 deg each)
    const buckets = Array.from({ length: 24 }, () => ({
      weight: 0,
      hSin: 0,
      hCos: 0,
      sSum: 0,
      lSum: 0,
      count: 0,
    }));

    let avgH = 0;
    let totalWeight = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const [h, s, l] = rgbToHsl(r, g, b);

      // Ignore near-black and blown-out white pixels
      if (l < 0.08 || l > 0.92) continue;

      const vibrancy = (0.25 + s * 1.4) * (1 - Math.abs(l - 0.48) * 1.15);
      const weight = Math.max(0.05, vibrancy);
      const bIdx = Math.floor((h / 360) * 24) % 24;
      const rad = (h * Math.PI) / 180;

      buckets[bIdx].weight += weight;
      buckets[bIdx].hSin += Math.sin(rad) * weight;
      buckets[bIdx].hCos += Math.cos(rad) * weight;
      buckets[bIdx].sSum += s * weight;
      buckets[bIdx].lSum += l * weight;
      buckets[bIdx].count += 1;
      totalWeight += weight;
    }

    if (totalWeight < 1) return { ...DEFAULT_PALETTE };

    const ranked = buckets
      .filter((b) => b.count > 0)
      .map((b) => {
        let hue = (Math.atan2(b.hSin, b.hCos) * 180) / Math.PI;
        if (hue < 0) hue += 360;
        const sat = b.sSum / b.weight;
        const lig = b.lSum / b.weight;
        return { hue, sat, lig, score: b.weight * (0.45 + sat) };
      })
      .sort((a, b) => b.score - a.score);

    const primary = ranked[0] || { hue: 348, sat: 0.58, lig: 0.42 };
    avgH = primary.hue;

    // Pick secondary & tertiary with pleasant hue separation
    let secondary = ranked.find((c) => hueDistance(c.hue, primary.hue) >= 34);
    if (!secondary) {
      secondary = { hue: (primary.hue + 38) % 360, sat: Math.max(0.38, primary.sat * 0.85), lig: 0.36 };
    }

    let tertiary = ranked.find(
      (c) => hueDistance(c.hue, primary.hue) >= 58 && hueDistance(c.hue, secondary.hue) >= 34
    );
    if (!tertiary) {
      tertiary = { hue: (primary.hue + 195) % 360, sat: Math.max(0.32, primary.sat * 0.72), lig: 0.30 };
    }

    // Clamp saturation & lightness into rich Apple-Music-style dark atmospheric bounds
    const c1s = clamp(Math.round(primary.sat * 100), 36, 78);
    const c1l = clamp(Math.round(primary.lig * 66), 22, 36);

    const c2s = clamp(Math.round(secondary.sat * 100), 34, 76);
    const c2l = clamp(Math.round(secondary.lig * 62), 18, 32);

    const c3s = clamp(Math.round(tertiary.sat * 100), 30, 68);
    const c3l = clamp(Math.round(tertiary.lig * 58), 16, 28);

    const baseRgb = hslToHex(avgH, clamp(c1s * 0.45, 14, 34), 7);
    const accentSat = clamp(Math.round(Math.max(primary.sat, 0.55) * 100), 58, 92);

    return {
      base: baseRgb,
      c1: `hsl(${Math.round(primary.hue)}, ${c1s}%, ${c1l}%)`,
      c2: `hsl(${Math.round(secondary.hue)}, ${c2s}%, ${c2l}%)`,
      c3: `hsl(${Math.round(tertiary.hue)}, ${c3s}%, ${c3l}%)`,
      accent: `hsl(${Math.round(primary.hue)}, ${accentSat}%, 68%)`,
      accentSoft: `hsla(${Math.round(primary.hue)}, ${accentSat}%, 68%, 0.24)`,
    };
  } catch {
    return { ...DEFAULT_PALETTE };
  }
}

export function applyAmbientPalette(palette, artworkUrl) {
  const root = document.documentElement;
  root.style.setProperty('--bg-base', palette.base);
  root.style.setProperty('--bg-c1', palette.c1);
  root.style.setProperty('--bg-c2', palette.c2);
  root.style.setProperty('--bg-c3', palette.c3);
  root.style.setProperty('--accent', palette.accent);
  root.style.setProperty('--accent-soft', palette.accentSoft);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', palette.base);
  }

  // Crossfade ambient artwork layers
  const artLayerA = document.getElementById('ambient-art-a');
  const artLayerB = document.getElementById('ambient-art-b');
  if (artLayerA && artLayerB && artworkUrl) {
    artLayerA.style.backgroundImage = `url("${artworkUrl}")`;
    artLayerB.style.backgroundImage = `url("${artworkUrl}")`;
    artLayerA.classList.add('has-art');
    artLayerB.classList.add('has-art');
  }
}

export function resetAmbientPalette() {
  applyAmbientPalette(DEFAULT_PALETTE, '');
}

function hueDistance(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return [h, s, l];
}

function hslToHex(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => {
    const col = l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return Math.round(255 * col)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}
