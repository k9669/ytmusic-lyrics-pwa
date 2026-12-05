/**
 * Dynamic Lyrics Renderer — 60fps Word-by-Word Karaoke Glow Sweep,
 * Optical Depth-of-Field Blur, Touch-Scroll Auto-Deblur & Interlude Breathing Dots
 */

export class LyricsRenderer {
  constructor(scrollEl, listEl, { onSeek, onActiveLineChange, onUserBrowseChange } = {}) {
    this.scrollEl = scrollEl;
    this.listEl = listEl;
    this.cb = { onSeek, onActiveLineChange, onUserBrowseChange };

    this.parsed = null;
    this.lineEls = [];
    this.tokenEls = []; // Array<Array<{ el, start, end }>>
    this.interludeEls = new Map(); // lineIndex -> { el, start, end, dots: HTMLElement[] }
    this.activeIndex = -1;

    // Visual preferences
    this.showTranslation = true;
    this.showRomanization = true;
    this.enableBlur = true;
    this.enableKaraoke = true;

    // User manual browse / touch scroll state
    this.isUserBrowsing = false;
    this.browseTimer = null;
    this.isProgrammaticScroll = false;

    this._bindScrollInteraction();
  }

  setOptions({ showTranslation, showRomanization, enableBlur, enableKaraoke }) {
    if (typeof showTranslation === 'boolean') {
      this.showTranslation = showTranslation;
      this.listEl.classList.toggle('hide-translation', !showTranslation);
    }
    if (typeof showRomanization === 'boolean') {
      this.showRomanization = showRomanization;
      this.listEl.classList.toggle('hide-romanization', !showRomanization);
    }
    if (typeof enableBlur === 'boolean') {
      this.enableBlur = enableBlur;
      this.listEl.classList.toggle('no-dof-blur', !enableBlur);
    }
    if (typeof enableKaraoke === 'boolean') {
      this.enableKaraoke = enableKaraoke;
      this.listEl.classList.toggle('no-karaoke', !enableKaraoke);
    }
  }

  renderEmpty(title, subtitle, showAction = false) {
    this.parsed = null;
    this.lineEls = [];
    this.tokenEls = [];
    this.interludeEls.clear();
    this.activeIndex = -1;

    this.listEl.innerHTML = `
      <div class="lyrics-placeholder">
        <div class="placeholder-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
            <path d="M9 18V5l12-2v13" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="6" cy="18" r="3"/>
            <circle cx="18" cy="16" r="3"/>
          </svg>
        </div>
        <p class="placeholder-title">${escapeHtml(title)}</p>
        <p class="placeholder-sub">${escapeHtml(subtitle)}</p>
        ${showAction ? '<button type="button" class="placeholder-btn" id="btn-placeholder-search">手動搜尋 LRCLIB 歌詞</button>' : ''}
      </div>
    `;
  }

  renderLoading(trackName) {
    this.parsed = null;
    this.lineEls = [];
    this.tokenEls = [];
    this.interludeEls.clear();
    this.activeIndex = -1;

    this.listEl.innerHTML = `
      <div class="lyrics-loading" aria-live="polite">
        <div class="skeleton-line s1"></div>
        <div class="skeleton-line s2"></div>
        <div class="skeleton-line s3"></div>
        <div class="skeleton-line s4"></div>
        <p class="loading-caption">正在從 LRCLIB 匹配「${escapeHtml(trackName || '目前曲目')}」同步歌詞…</p>
      </div>
    `;
  }

  renderLyrics(parsed) {
    this.parsed = parsed;
    this.lineEls = [];
    this.tokenEls = [];
    this.interludeEls.clear();
    this.activeIndex = -1;

    if (!parsed || !parsed.lines || parsed.lines.length === 0) {
      this.renderEmpty('找不到同步歌詞', '可點下方「手動搜尋 LRCLIB 歌詞」輸入純歌名或歌手名查詢', true);
      return;
    }

    const frag = document.createDocumentFragment();

    // Top breathing spacer so first line centers naturally
    const topPad = document.createElement('div');
    topPad.className = 'lyrics-spacer-top';
    frag.appendChild(topPad);

    if (!parsed.synced) {
      const badge = document.createElement('div');
      badge.className = 'plain-lyrics-notice';
      badge.textContent = '純文字歌詞（LRCLIB 暫無時間軸，可點「歌詞」切換其他版本）';
      frag.appendChild(badge);
    }

    parsed.lines.forEach((line, idx) => {
      // Optional instrumental breathing dots before intro / long interlude
      if (parsed.synced && line.isInterludeBefore) {
        const inter = document.createElement('div');
        inter.className = 'interlude-indicator';
        inter.dataset.forLine = String(idx);
        inter.setAttribute('aria-hidden', 'true');
        inter.innerHTML = '<span class="i-dot"></span><span class="i-dot"></span><span class="i-dot"></span>';
        frag.appendChild(inter);
        this.interludeEls.set(idx, {
          el: inter,
          start: line.interludeStart,
          end: line.time,
          dots: Array.from(inter.querySelectorAll('.i-dot')),
        });
      }

      const row = document.createElement('button');
      row.type = 'button';
      row.className = parsed.synced ? 'lyric-line' : 'lyric-line is-plain';
      row.dataset.index = String(idx);
      if (parsed.synced) {
        row.dataset.time = line.time.toFixed(2);
      }

      // Romanization row (above main lyric line for effortless singing flow)
      const romEl = document.createElement('span');
      romEl.className = 'lyric-romaji';
      romEl.textContent = line.romanization || '';
      if (!line.romanization) romEl.hidden = true;
      row.appendChild(romEl);

      // Main lyric line with word/character karaoke tokens
      const mainEl = document.createElement('span');
      mainEl.className = 'lyric-main';

      const tokList = [];
      for (const tok of line.tokens) {
        const span = document.createElement('span');
        span.className = 'k-word';
        span.textContent = tok.text;
        span.style.setProperty('--p', '0%');
        mainEl.appendChild(span);
        tokList.push({ el: span, start: tok.start, end: tok.end });
      }
      row.appendChild(mainEl);

      // Traditional Chinese translation row
      const trEl = document.createElement('span');
      trEl.className = 'lyric-trans';
      trEl.textContent = line.translation || '';
      if (!line.translation) trEl.hidden = true;
      row.appendChild(trEl);

      if (parsed.synced) {
        row.addEventListener('click', () => {
          this.exitBrowseMode(false);
          this.cb.onSeek?.(line.time);
        });
      }

      frag.appendChild(row);
      this.lineEls.push(row);
      this.tokenEls.push(tokList);
    });

    const bottomPad = document.createElement('div');
    bottomPad.className = 'lyrics-spacer-bottom';
    frag.appendChild(bottomPad);

    this.listEl.innerHTML = '';
    this.listEl.appendChild(frag);
    this.scrollEl.scrollTop = 0;

    if (parsed.synced) {
      this._applyDepthOfField(0);
    }
  }

  /**
   * Stream translation & romanization onto an existing line DOM node without layout thrash
   */
  updateLineMeta(index, { translation, romanization }) {
    const row = this.lineEls[index];
    if (!row) return;

    if (typeof romanization === 'string') {
      const romEl = row.querySelector('.lyric-romaji');
      if (romEl) {
        romEl.textContent = romanization;
        romEl.hidden = !romanization;
      }
    }
    if (typeof translation === 'string') {
      const trEl = row.querySelector('.lyric-trans');
      if (trEl) {
        trEl.textContent = translation;
        trEl.hidden = !translation;
      }
    }
  }

  /**
   * 60fps tick — updates active line, depth-of-field classes, interlude breathing dots,
   * and continuous per-word/character karaoke glow sweep (--p CSS variable + gentle lift).
   */
  updateTime(mediaTime) {
    if (!this.parsed || !this.parsed.synced || this.parsed.lines.length === 0) return;

    const lines = this.parsed.lines;
    let nextActive = -1;

    // Binary search for current active line
    let lo = 0;
    let hi = lines.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].time <= mediaTime + 0.04) {
        nextActive = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    // Check if we are in an instrumental interlude before nextActive + 1
    let activeInterludeFor = -1;
    const upcomingIdx = nextActive + 1;
    if (this.interludeEls.has(upcomingIdx)) {
      const inter = this.interludeEls.get(upcomingIdx);
      if (mediaTime >= inter.start && mediaTime < inter.end - 0.15) {
        activeInterludeFor = upcomingIdx;
      }
    }

    // Update interlude breathing dots
    for (const [lineIdx, inter] of this.interludeEls.entries()) {
      const isActive = lineIdx === activeInterludeFor;
      inter.el.classList.toggle('is-active', isActive);
      if (isActive) {
        const progress = clamp((mediaTime - inter.start) / Math.max(0.5, inter.end - inter.start), 0, 1);
        inter.dots.forEach((dot, di) => {
          const segStart = di / 3;
          const segProg = clamp((progress - segStart) * 3, 0, 1);
          dot.style.opacity = String((0.24 + segProg * 0.76).toFixed(2));
          dot.style.transform = `scale(${(0.82 + segProg * 0.34).toFixed(3)})`;
        });
      }
    }

    // Active line transition
    if (nextActive !== this.activeIndex) {
      const prevIdx = this.activeIndex;
      this.activeIndex = nextActive;

      // Mark previous line tokens completed (or reset if sought backwards)
      if (prevIdx >= 0 && this.tokenEls[prevIdx]) {
        const fill = nextActive > prevIdx ? '100%' : '0%';
        for (const t of this.tokenEls[prevIdx]) {
          t.el.style.setProperty('--p', fill);
          t.el.classList.remove('is-sweeping', 'is-lit');
          if (fill === '100%') t.el.classList.add('is-lit');
        }
      }

      this._applyDepthOfField(nextActive);

      if (nextActive >= 0 && !this.isUserBrowsing) {
        this.scrollToActive(true);
      }

      this.cb.onActiveLineChange?.(nextActive >= 0 ? lines[nextActive] : null, nextActive);
    }

    // 60fps Per-Word Karaoke Glow Sweep on the active line!
    if (nextActive >= 0 && this.enableKaraoke) {
      const tokens = this.tokenEls[nextActive];
      if (tokens) {
        for (let i = 0; i < tokens.length; i++) {
          const t = tokens[i];
          if (mediaTime >= t.end) {
            t.el.style.setProperty('--p', '100%');
            t.el.classList.remove('is-sweeping');
            t.el.classList.add('is-lit');
          } else if (mediaTime <= t.start) {
            t.el.style.setProperty('--p', '0%');
            t.el.classList.remove('is-sweeping', 'is-lit');
          } else {
            const pct = clamp(((mediaTime - t.start) / Math.max(0.05, t.end - t.start)) * 100, 0, 100);
            t.el.style.setProperty('--p', `${pct.toFixed(1)}%`);
            t.el.classList.add('is-sweeping');
            t.el.classList.remove('is-lit');
          }
        }
      }
    }
  }

  _applyDepthOfField(activeIdx) {
    const focusIdx = activeIdx < 0 ? 0 : activeIdx;
    for (let i = 0; i < this.lineEls.length; i++) {
      const el = this.lineEls[i];
      const delta = i - focusIdx;
      const dist = Math.abs(delta);

      el.classList.toggle('is-active', i === activeIdx);
      el.classList.toggle('is-past', activeIdx >= 0 && i < activeIdx);
      el.dataset.dist = dist >= 4 ? '4' : String(dist);
    }
  }

  scrollToActive(smooth = true) {
    const targetIdx = this.activeIndex >= 0 ? this.activeIndex : 0;
    const el = this.lineEls[targetIdx];
    if (!el) return;

    const containerRect = this.scrollEl.getBoundingClientRect();
    const elTop = el.offsetTop;
    const elHeight = el.offsetHeight;
    // Place active line at golden optical focal point (~38% from top, accounting for Dynamic Capsule & Dock)
    const desiredTop = Math.max(0, elTop - containerRect.height * 0.37 + elHeight * 0.35);

    this.isProgrammaticScroll = true;
    this.scrollEl.scrollTo({
      top: desiredTop,
      behavior: smooth ? 'smooth' : 'auto',
    });
    clearTimeout(this._progScrollClear);
    this._progScrollClear = setTimeout(() => {
      this.isProgrammaticScroll = false;
    }, smooth ? 520 : 60);
  }

  exitBrowseMode(scrollBack = true) {
    clearTimeout(this.browseTimer);
    if (this.isUserBrowsing) {
      this.isUserBrowsing = false;
      this.listEl.classList.remove('is-browsing');
      this.cb.onUserBrowseChange?.(false);
    }
    if (scrollBack) this.scrollToActive(true);
  }

  _bindScrollInteraction() {
    const enterBrowse = () => {
      if (!this.parsed?.synced) return;
      if (!this.isUserBrowsing) {
        this.isUserBrowsing = true;
        this.listEl.classList.add('is-browsing');
        this.cb.onUserBrowseChange?.(true);
      }
      clearTimeout(this.browseTimer);
      this.browseTimer = setTimeout(() => {
        this.exitBrowseMode(true);
      }, 3200);
    };

    this.scrollEl.addEventListener('wheel', enterBrowse, { passive: true });
    this.scrollEl.addEventListener('touchstart', enterBrowse, { passive: true });
    this.scrollEl.addEventListener('touchmove', enterBrowse, { passive: true });
    this.scrollEl.addEventListener('scroll', () => {
      if (!this.isProgrammaticScroll && this.isUserBrowsing) {
        clearTimeout(this.browseTimer);
        this.browseTimer = setTimeout(() => {
          this.exitBrowseMode(true);
        }, 3200);
      }
    }, { passive: true });
  }
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
