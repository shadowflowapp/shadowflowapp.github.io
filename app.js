(() => {
  'use strict';

  const CEFR_LEVELS = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2'];

  // Calibrated fluency target & slow thresholds (in seconds) per CEFR level
  const CEFR_TIME_RULES = {
    a1: { targetSec: 90,  slowSec: 150 },
    a2: { targetSec: 110, slowSec: 180 },
    b1: { targetSec: 135, slowSec: 210 },
    b2: { targetSec: 160, slowSec: 240 },
    c1: { targetSec: 190, slowSec: 280 },
    c2: { targetSec: 220, slowSec: 320 }
  };

  const STORAGE_KEY = 'clozelingo_cefr_v2';

  // Deterministic key from level + title (no manual id needed in .jsonl)
  function makePassageKey(level, title) {
    return `${level}:${String(title || '').trim().toLowerCase()}`;
  }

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

      // Deduplicate by (level + title), preserving natural order
      const map = new Map();
      arrays.flat().forEach(p => {
        if (!p?.title || !p?.text || !Array.isArray(p?.blanks)) return;
        const key = makePassageKey(level, p.title);
        if (!map.has(key)) {
          map.set(key, { ...p, key, level });
        }
      });

      const list = Array.from(map.values());
      this.cache.set(level, list);
      return list;
    },

    loadProfile() {
      const defaults = {
        levelIndex: 0,       // 0 = a1 ... 5 = c2
        highStreak: 0,       // consecutive >= 90% AND within targetSec
        lowStreak: 0,        // consecutive <= 50%
        masteredKeys: [],    // passage keys solved with 10/10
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
  // 2. TIME-AWARE ADAPTIVE DIFFICULTY ENGINE
  // =========================================================================
  function evaluateAdaptiveLevel(profile, score, total, elapsedSec, level) {
    const pct = score / total;
    const { targetSec, slowSec } = CEFR_TIME_RULES[level] || CEFR_TIME_RULES.a1;
    let feedback = null;

    if (pct >= 0.9) {
      profile.lowStreak = 0;

      if (elapsedSec <= targetSec) {
        profile.highStreak++;
        if (profile.highStreak >= 2 && profile.levelIndex < CEFR_LEVELS.length - 1) {
          profile.levelIndex++;
          profile.highStreak = 0;
          feedback = `Promoted to CEFR ${CEFR_LEVELS[profile.levelIndex].toUpperCase()}!`;
        } else if (profile.levelIndex < CEFR_LEVELS.length - 1) {
          feedback = `Fast & accurate! 1 more like this to reach ${CEFR_LEVELS[profile.levelIndex + 1].toUpperCase()}.`;
        }
      } else if (elapsedSec > slowSec) {
        profile.highStreak = 0;
        feedback = `Great accuracy! Aim for under ${formatTime(targetSec)} to level up.`;
      } else {
        profile.highStreak = 0;
        feedback = `Strong score! Finish within ${formatTime(targetSec)} to advance.`;
      }
    } else if (pct <= 0.3) {
      profile.highStreak = 0;
      profile.lowStreak = 0;
      if (profile.levelIndex > 0) {
        profile.levelIndex--;
        feedback = `Adjusted down to CEFR ${CEFR_LEVELS[profile.levelIndex].toUpperCase()} for practice.`;
      }
    } else if (pct <= 0.5) {
      profile.lowStreak++;
      profile.highStreak = 0;
      if (profile.lowStreak >= 2 && profile.levelIndex > 0) {
        profile.levelIndex--;
        profile.lowStreak = 0;
        feedback = `Adjusted down to CEFR ${CEFR_LEVELS[profile.levelIndex].toUpperCase()} for practice.`;
      }
    } else {
      profile.highStreak = 0;
      profile.lowStreak = 0;
    }

    return feedback;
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
  // 4. TIMER (WITH LEVEL TARGET PACE)
  // =========================================================================
  let timerId = null;
  let elapsedSec = 0;

  function formatTime(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function updateTimerDisplay(level) {
    const { targetSec } = CEFR_TIME_RULES[level] || CEFR_TIME_RULES.a1;
    const timerEl = document.getElementById('hudTimer');
    timerEl.textContent = `${formatTime(elapsedSec)} / ${formatTime(targetSec)}`;
    timerEl.classList.toggle('overtime', elapsedSec > targetSec);
  }

  function startTimer(level) {
    stopTimer();
    elapsedSec = 0;
    updateTimerDisplay(level);
    timerId = setInterval(() => {
      elapsedSec++;
      updateTimerDisplay(level);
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
  let lastAdaptiveMsg = null;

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

    // Fallback to nearest available level if target level has no passages yet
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

    const masteredSet = new Set(profile.masteredKeys);
    const unmastered = pool.filter(p => !masteredSet.has(p.key));
    const candidates = unmastered.length > 0 ? unmastered : pool;

    const filtered = candidates.length > 1 && currentPassage
      ? candidates.filter(p => p.key !== currentPassage.key)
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
    lastAdaptiveMsg = null;

    renderHud();
    startTimer(passage.level);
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
          ${lastAdaptiveMsg ? `<div style="margin-top:4px; color:var(--gold); font-weight:600;">${escapeHtml(lastAdaptiveMsg)}</div>` : ''}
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

    if (!submitted) {
      passageArea.querySelectorAll('.blank-pill').forEach(btn => {
        btn.addEventListener('click', () => {
          activeBlankId = Number(btn.dataset.blank);
          renderPassageUI();
          renderDockUI();
        });
      });
    }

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

    if (isPerfect && !profile.masteredKeys.includes(currentPassage.key)) {
      profile.masteredKeys.push(currentPassage.key);
    }

    lastAdaptiveMsg = evaluateAdaptiveLevel(profile, score, total, elapsedSec, currentPassage.level);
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
    document.getElementById('statPerfect').textContent = profile.masteredKeys.length;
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
