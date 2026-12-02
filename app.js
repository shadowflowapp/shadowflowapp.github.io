(() => {
  'use strict';

  const CEFR_LEVELS = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2'];
  const STORAGE_KEY = 'clozelingo_cefr_v1';

  // =========================================================================
  // 1. DATA SERVICE (db/{level}/{level}_batch001.jsonl via db/manifest.json)
  // =========================================================================
  const DataService = {
    manifest: {},
    cache: new Map(),

    async loadManifest() {
      try {
        const res = await fetch('./db/manifest.json');
        if (!res.ok) throw new Error('Missing db/manifest.json');
        this.manifest = await res.json();
      } catch (err) {
        console.error('Manifest load error:', err);
        this.manifest = {};
      }
    },

    async loadLevel(level) {
      if (this.cache.has(level)) return this.cache.get(level);

      const files = this.manifest[level] || [];
      if (files.length === 0) {
        this.cache.set(level, []);
        return [];
      }

      const arrays = await Promise.all(
        files.map(async file => {
          try {
            const res = await fetch(`./db/${level}/${file}`);
            if (!res.ok) return [];
            const text = await res.text();
            return text
              .split('\n')
              .map(l => l.trim())
              .filter(Boolean)
              .map(line => JSON.parse(line));
          } catch {
            return [];
          }
        })
      );

      // Deduplicate by id (or title), preserving natural order (no A-Z sort)
      const map = new Map();
      arrays.flat().forEach(p => {
        if (!p?.title || !p?.text || !Array.isArray(p?.blanks)) return;
        const key = p.id || p.title;
        if (!map.has(key)) map.set(key, { ...p, id: key, level });
      });

      const list = Array.from(map.values());
      this.cache.set(level, list);
      return list;
    },

    loadProfile() {
      const defaults = {
        levelIndex: 0,       // 0 = a1 ... 5 = c2
        highStreak: 0,       // consecutive >= 90% scores
        lowStreak: 0,        // consecutive <= 50% scores
        masteredIds: [],     // passage IDs solved with 10/10
        attempts: 0,
        totalScoreSum: 0,
        totalTimeSec: 0
      };
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
      } catch {
        return defaults;
      }
    },

    saveProfile(profile) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    }
  };

  // =========================================================================
  // 2. ADAPTIVE DIFFICULTY ENGINE
  // =========================================================================
  function evaluateAdaptiveLevel(profile, score, total) {
    const pct = score / total;
    let levelChange = null;

    if (pct >= 0.9) {
      profile.highStreak++;
      profile.lowStreak = 0;
      if (profile.highStreak >= 2 && profile.levelIndex < CEFR_LEVELS.length - 1) {
        profile.levelIndex++;
        profile.highStreak = 0;
        levelChange = `Promoted to CEFR ${CEFR_LEVELS[profile.levelIndex].toUpperCase()}!`;
      }
    } else if (pct <= 0.3) {
      profile.lowStreak = 0;
      profile.highStreak = 0;
      if (profile.levelIndex > 0) {
        profile.levelIndex--;
        levelChange = `Adjusted down to CEFR ${CEFR_LEVELS[profile.levelIndex].toUpperCase()} for practice.`;
      }
    } else if (pct <= 0.5) {
      profile.lowStreak++;
      profile.highStreak = 0;
      if (profile.lowStreak >= 2 && profile.levelIndex > 0) {
        profile.levelIndex--;
        profile.lowStreak = 0;
        levelChange = `Adjusted down to CEFR ${CEFR_LEVELS[profile.levelIndex].toUpperCase()} for practice.`;
      }
    } else {
      profile.highStreak = 0;
      profile.lowStreak = 0;
    }

    return levelChange;
  }

  // =========================================================================
  // 3. US ENGLISH FULL-PASSAGE TTS (UNLOCKED ONLY ON 10/10)
  // =========================================================================
  let preferredVoice = null;

  function initVoices() {
    if (!('speechSynthesis' in window)) return;
    const pick = () => {
      const voices = window.speechSynthesis.getVoices();
      preferredVoice =
        voices.find(v => v.lang === 'en-US' && /Google|Samantha|Aria|Natural/i.test(v.name)) ||
        voices.find(v => v.lang === 'en-US') ||
        voices.find(v => v.lang.startsWith('en'));
    };
    pick();
    window.speechSynthesis.onvoiceschanged = pick;
  }

  function speakPassage(text, rate = 0.95) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.rate = rate;
    if (preferredVoice) utter.voice = preferredVoice;
    window.speechSynthesis.speak(utter);
  }

  function stopAudio() {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  // =========================================================================
  // 4. TIMER
  // =========================================================================
  let timerId = null;
  let elapsedSec = 0;

  function formatTime(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function startTimer() {
    stopTimer();
    elapsedSec = 0;
    document.getElementById('hudTimer').textContent = '00:00';
    timerId = setInterval(() => {
      elapsedSec++;
      document.getElementById('hudTimer').textContent = formatTime(elapsedSec);
    }, 1000);
  }

  function stopTimer() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  // =========================================================================
  // 5. APP STATE & RENDERING
  // =========================================================================
  let profile = DataService.loadProfile();
  let currentPassage = null;
  let activeBlankId = 1;
  let userAnswers = {};
  let submitted = false;
  let isPerfect = false;
  let lastLevelMsg = null;

  const passageArea = document.getElementById('passageArea');
  const dock = document.getElementById('dock');
  const statsModal = document.getElementById('statsModal');

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function buildFullPassageText(passage) {
    return passage.text.replace(/\{\{(\d+)\}\}/g, (_, num) => {
      const b = passage.blanks.find(x => x.id === Number(num));
      return b ? b.answer : '';
    });
  }

  function renderHud() {
    const lvl = CEFR_LEVELS[profile.levelIndex];
    document.getElementById('hudLevel').textContent = `CEFR ${lvl.toUpperCase()}`;

    document.getElementById('cefrBar').innerHTML = CEFR_LEVELS.map((code, idx) => {
      const cls = idx < profile.levelIndex ? 'passed' : idx === profile.levelIndex ? 'active' : '';
      return `<div class="cefr-step ${cls}">${code.toUpperCase()}</div>`;
    }).join('');
  }

  async function pickNextPassage() {
    stopAudio();
    const targetLevel = CEFR_LEVELS[profile.levelIndex];
    let pool = await DataService.loadLevel(targetLevel);

    // Fallback: if target level has no passages yet, search nearest available level
    if (pool.length === 0) {
      for (const lvl of CEFR_LEVELS) {
        const alt = await DataService.loadLevel(lvl);
        if (alt.length > 0) {
          pool = alt;
          break;
        }
      }
    }

    if (pool.length === 0) {
      stopTimer();
      renderHud();
      passageArea.innerHTML = `
        <div class="empty-state">
          No passages found.<br/>
          Add <code>db/a1/a1_batch001.jsonl</code> and list it in <code>db/manifest.json</code>.
        </div>`;
      dock.innerHTML = '';
      return;
    }

    const masteredSet = new Set(profile.masteredIds);
    const unmastered = pool.filter(p => !masteredSet.has(p.id));
    const candidates = unmastered.length > 0 ? unmastered : pool;

    // Avoid repeating the exact same passage back-to-back if possible
    const filtered = candidates.length > 1 && currentPassage
      ? candidates.filter(p => p.id !== currentPassage.id)
      : candidates;

    currentPassage = filtered[0];
    startPassage(currentPassage);
  }

  function startPassage(passage) {
    stopAudio();
    currentPassage = passage;
    activeBlankId = 1;
    userAnswers = {};
    submitted = false;
    isPerfect = false;
    lastLevelMsg = null;

    renderHud();
    startTimer();
    renderPassageUI();
    renderDockUI();
  }

  function renderPassageUI() {
    const p = currentPassage;
    const filledCount = Object.keys(userAnswers).length;
    const total = p.blanks.length;

    const renderedText = escapeHtml(p.text).replace(/\{\{(\d+)\}\}/g, (_, numStr) => {
      const id = Number(numStr);
      const blank = p.blanks.find(b => b.id === id);
      const chosen = userAnswers[id];

      if (!submitted) {
        const cls = id === activeBlankId ? 'active' : chosen ? 'filled' : '';
        const label = chosen ? escapeHtml(chosen) : `[ ${id} ]`;
        return `<button type="button" class="blank-pill ${cls}" data-blank="${id}">${label}</button>`;
      }

      const right = chosen === blank.answer;
      if (right) {
        return `<span class="blank-pill correct">${escapeHtml(chosen)}</span>`;
      }
      return `<span class="blank-pill wrong">${escapeHtml(chosen || '—')}</span><span class="correction-tag">${escapeHtml(blank.answer)}</span>`;
    });

    const audioBarHtml = isPerfect
      ? `
        <div class="audio-bar unlocked">
          <span>🔓 Full Passage Audio Unlocked</span>
          <div class="audio-controls">
            <button class="audio-pill" id="btnPlayAudio">▶ Play</button>
            <button class="audio-pill" id="btnSlowAudio">0.8x</button>
            <button class="audio-pill stop" id="btnStopAudio">■</button>
          </div>
        </div>`
      : `
        <div class="audio-bar">
          <span>🔒 Audio locked — score 10/10 to unlock</span>
        </div>`;

    let bannerHtml = '';
    if (submitted) {
      const score = p.blanks.filter(b => userAnswers[b.id] === b.answer).length;
      const cls = isPerfect ? 'perfect' : 'partial';
      bannerHtml = `
        <div class="result-banner show ${cls}">
          <strong>Score: ${score} / ${total}</strong> in ${formatTime(elapsedSec)}
          ${lastLevelMsg ? `<div style="margin-top:4px; color:var(--gold); font-weight:600;">${escapeHtml(lastLevelMsg)}</div>` : ''}
        </div>`;
    }

    passageArea.innerHTML = `
      <div class="passage-header">
        <div class="passage-title">${escapeHtml(p.title)}</div>
        <div class="fill-counter">${filledCount} / ${total}</div>
      </div>
      ${audioBarHtml}
      ${bannerHtml}
      <div class="passage-body">${renderedText}</div>
    `;

    // Bind blank taps
    if (!submitted) {
      passageArea.querySelectorAll('.blank-pill').forEach(btn => {
        btn.addEventListener('click', () => {
          activeBlankId = Number(btn.dataset.blank);
          renderPassageUI();
          renderDockUI();
        });
      });
    }

    // Bind unlocked audio controls
    if (isPerfect) {
      const fullText = buildFullPassageText(p);
      document.getElementById('btnPlayAudio').addEventListener('click', () => speakPassage(fullText, 0.95));
      document.getElementById('btnSlowAudio').addEventListener('click', () => speakPassage(fullText, 0.8));
      document.getElementById('btnStopAudio').addEventListener('click', stopAudio);
    }
  }

  function renderDockUI() {
    const p = currentPassage;
    const total = p.blanks.length;

    if (submitted) {
      dock.innerHTML = `
        <div class="dock-actions">
          ${!isPerfect ? `<button class="btn-secondary" id="btnRetry">Retry Passage</button>` : ''}
          <button class="btn-primary" id="btnNextPassage">Next Passage</button>
        </div>
      `;
      const retryBtn = document.getElementById('btnRetry');
      if (retryBtn) retryBtn.addEventListener('click', () => startPassage(p));
      document.getElementById('btnNextPassage').addEventListener('click', pickNextPassage);
      return;
    }

    const blank = p.blanks.find(b => b.id === activeBlankId) || p.blanks[0];
    const filledCount = Object.keys(userAnswers).length;
    const allFilled = filledCount === total;

    dock.innerHTML = `
      <div class="dock-header">
        <span>BLANK #${blank.id} OF ${total}</span>
        <span>${allFilled ? 'READY TO SUBMIT' : 'SELECT AN OPTION'}</span>
      </div>
      <div class="options-grid">
        ${blank.options
          .map(opt => {
            const sel = userAnswers[blank.id] === opt ? 'selected' : '';
            return `<button type="button" class="opt-btn ${sel}" data-opt="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`;
          })
          .join('')}
      </div>
      <div class="dock-actions">
        <button class="btn-primary" id="btnSubmit" ${allFilled ? '' : 'disabled'}>
          Submit (${filledCount}/${total})
        </button>
      </div>
    `;

    dock.querySelectorAll('.opt-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        userAnswers[blank.id] = btn.dataset.opt;

        // Auto-advance to next unfilled blank
        const nextUnfilled = p.blanks.find(b => !userAnswers[b.id]);
        if (nextUnfilled) activeBlankId = nextUnfilled.id;

        renderPassageUI();
        renderDockUI();
      });
    });

    document.getElementById('btnSubmit').addEventListener('click', handleSubmit);
  }

  function handleSubmit() {
    if (submitted || !currentPassage) return;
    stopTimer();
    submitted = true;

    const total = currentPassage.blanks.length;
    const score = currentPassage.blanks.filter(b => userAnswers[b.id] === b.answer).length;
    isPerfect = score === total;

    profile.attempts++;
    profile.totalScoreSum += (score / total) * 100;
    profile.totalTimeSec += elapsedSec;

    if (isPerfect && !profile.masteredIds.includes(currentPassage.id)) {
      profile.masteredIds.push(currentPassage.id);
    }

    lastLevelMsg = evaluateAdaptiveLevel(profile, score, total);
    DataService.saveProfile(profile);

    renderHud();
    renderPassageUI();
    renderDockUI();
    passageArea.scrollTop = 0;
  }

  // =========================================================================
  // 6. STATS MODAL
  // =========================================================================
  document.getElementById('statsBtn').addEventListener('click', () => {
    const avgAcc = profile.attempts ? Math.round(profile.totalScoreSum / profile.attempts) : 0;
    const avgSec = profile.attempts ? Math.round(profile.totalTimeSec / profile.attempts) : 0;

    document.getElementById('statLevel').textContent = CEFR_LEVELS[profile.levelIndex].toUpperCase();
    document.getElementById('statPerfect').textContent = profile.masteredIds.length;
    document.getElementById('statAcc').textContent = `${avgAcc}%`;
    document.getElementById('statTime').textContent = formatTime(avgSec);
    statsModal.classList.add('open');
  });

  document.getElementById('closeStatsBtn').addEventListener('click', () => statsModal.classList.remove('open'));
  statsModal.addEventListener('click', e => {
    if (e.target === statsModal) statsModal.classList.remove('open');
  });

  document.getElementById('resetBtn').addEventListener('click', () => {
    if (confirm('Reset all CEFR progress?')) {
      localStorage.removeItem(STORAGE_KEY);
      profile = DataService.loadProfile();
      statsModal.classList.remove('open');
      pickNextPassage();
    }
  });

  // Boot
  async function init() {
    initVoices();
    await DataService.loadManifest();
    await pickNextPassage();
  }

  init();
})();
