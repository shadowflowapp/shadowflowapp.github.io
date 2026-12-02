(() => {
  'use strict';

  // =========================================================================
  // 0. CONFIGURATION & ANTI-COPY PROTECTION
  // =========================================================================
  const SUPABASE_CONFIG = {
    enabled: false,
    url: '',
    anonKey: ''
  };

  const CEFR_LEVELS = ['a1', 'a2', 'b1', 'b2', 'c1', 'c2'];

  // Calibrated fluency target & slow thresholds (seconds) per CEFR level
  const CEFR_TIME_RULES = {
    a1: { targetSec: 90,  slowSec: 150 },
    a2: { targetSec: 110, slowSec: 180 },
    b1: { targetSec: 135, slowSec: 210 },
    b2: { targetSec: 160, slowSec: 240 },
    c1: { targetSec: 190, slowSec: 280 },
    c2: { targetSec: 220, slowSec: 320 }
  };

  const CRITICAL_WARNING_SEC = 15; // Red rim flash starts 15s before targetSec
  const STORAGE_KEY = 'clozelingo_cefr_v3';

  // Block Ctrl+C / Cmd+C, Cut, Select All, View Source, and Context Menu
  function initAntiCopy() {
    ['copy', 'cut', 'contextmenu', 'dragstart'].forEach(evt => {
      document.addEventListener(evt, e => e.preventDefault());
    });

    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && ['c', 'x', 'a', 'u', 's'].includes(e.key.toLowerCase())) {
        e.preventDefault();
      }
    });
  }

  function makePassageKey(level, title) {
    return `${level}:${String(title || '').trim().toLowerCase()}`;
  }

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  // =========================================================================
  // 1. AUTH & DATA SERVICE (Google Auth Ready via Supabase)
  // =========================================================================
  const AuthService = {
    client: null,
    user: null,

    async init() {
      if (SUPABASE_CONFIG.enabled && window.supabase) {
        this.client = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey);
        const { data } = await this.client.auth.getSession();
        this.user = data?.session?.user || null;
        this.client.auth.onAuthStateChange((_event, session) => {
          this.user = session?.user || null;
          renderAuthUI();
        });
      }
      renderAuthUI();
    },

    async toggleGoogleAuth() {
      if (!this.client) {
        alert('Add your Supabase URL & anonKey in SUPABASE_CONFIG and uncomment the Supabase script in index.html to enable Google Sign-In.');
        return;
      }
      if (this.user) {
        await this.client.auth.signOut();
      } else {
        await this.client.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: window.location.origin }
        });
      }
    }
  };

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
        levelIndex: 0,
        highStreak: 0,
        lowStreak: 0,
        masteredKeys: [],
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
  // 2. AAA VISUAL FX ENGINE (Particles, Screen Shake, CoD Rim Vignette)
  // =========================================================================
  const appShell = document.getElementById('appShell');
  const fxCanvas = document.getElementById('fxCanvas');
  const fxCtx = fxCanvas.getContext('2d');
  const vignette = document.getElementById('vignetteOverlay');

  let particles = [];
  let fxRaf = null;

  function resizeFx() {
    const r = appShell.getBoundingClientRect();
    fxCanvas.width = r.width;
    fxCanvas.height = r.height;
  }

  function launchBurst(type) {
    resizeFx();
    const cx = fxCanvas.width / 2;
    const cy = fxCanvas.height * 0.42;

    const palette =
      type === 'perfect'
        ? ['#00e676', '#f5b700', '#00e5ff', '#ffffff']
        : type === 'good'
          ? ['#00e5ff', '#00e676', '#ffffff']
          : ['#ff2a4b', '#ff6b81', '#f5b700'];

    const count = type === 'perfect' ? 65 : type === 'good' ? 35 : 28;

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (type === 'perfect' ? 3.5 : 2.5) + Math.random() * 6;
      particles.push({
        x: cx + (Math.random() - 0.5) * 40,
        y: cy + (Math.random() - 0.5) * 30,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (type === 'wrong' ? 1 : 2.5),
        gravity: 0.16,
        life: 1,
        decay: 0.015 + Math.random() * 0.015,
        size: 3 + Math.random() * 4.5,
        color: palette[i % palette.length]
      });
    }

    if (!fxRaf) animateFx();
  }

  function animateFx() {
    fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.gravity;
      p.life -= p.decay;

      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }

      fxCtx.save();
      fxCtx.globalAlpha = p.life;
      fxCtx.shadowBlur = 10;
      fxCtx.shadowColor = p.color;
      fxCtx.fillStyle = p.color;
      fxCtx.beginPath();
      fxCtx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
      fxCtx.fill();
      fxCtx.restore();
    }

    if (particles.length > 0) fxRaf = requestAnimationFrame(animateFx);
    else fxRaf = null;
  }

  function triggerShake() {
    appShell.classList.remove('shake');
    void appShell.offsetWidth;
    appShell.classList.add('shake');
  }

  function triggerRimFlash(kind) {
    vignette.className = 'vignette-overlay';
    void vignette.offsetWidth;
    vignette.classList.add(kind === 'correct' ? 'hit-correct' : 'hit-wrong');
  }

  function clearVignette() {
    vignette.className = 'vignette-overlay';
  }

  // =========================================================================
  // 3. TIME-AWARE ADAPTIVE DIFFICULTY ENGINE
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
  // 4. TIMER + CALL OF DUTY CRITICAL RIM FLASH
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

    const remaining = targetSec - elapsedSec;
    const isCritical = remaining <= CRITICAL_WARNING_SEC && remaining >= 0;
    const isOvertime = remaining < 0;

    timerEl.classList.toggle('critical', isCritical || isOvertime);

    if (!submitted) {
      vignette.classList.toggle('cod-critical', isCritical);
      vignette.classList.toggle('cod-overtime', isOvertime);
    }
  }

  function startTimer(level) {
    stopTimer();
    clearVignette();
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

  function renderAuthUI() {
    const label = document.getElementById('authUserLabel');
    const sub = document.getElementById('authSubLabel');
    const btn = document.getElementById('googleAuthBtn');

    if (AuthService.user) {
      label.textContent = AuthService.user.email || 'Signed In';
      sub.textContent = 'Google account connected';
      btn.textContent = 'Sign Out';
    } else {
      label.textContent = 'Guest Player';
      sub.textContent = 'Local progress only';
      btn.textContent = 'Sign in with Google';
    }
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
    const targetLevel = CEFR_LEVELS[profile.levelIndex];
    let pool = await DataService.loadLevel(targetLevel);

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
      clearVignette();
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

    startPassage(filtered[0]);
  }

  function startPassage(passage) {
    // Permute options once per attempt so correct answer is never fixed in one slot
    currentPassage = {
      ...passage,
      blanks: passage.blanks.map(b => ({
        ...b,
        options: shuffleArray(b.options)
      }))
    };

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

      if (chosen === blank.answer) {
        return `<span class="blank-pill correct">${escapeHtml(chosen)}</span>`;
      }
      return `<span class="blank-pill wrong">${escapeHtml(chosen || '—')}</span><span class="correction-tag">${escapeHtml(blank.answer)}</span>`;
    });

    let bannerHtml = '';
    let bodyGlow = '';
    if (submitted) {
      const score = p.blanks.filter(b => userAnswers[b.id] === b.answer).length;
      const cls = isPerfect ? 'perfect' : 'partial';
      bodyGlow = isPerfect ? 'glow-perfect' : 'glow-wrong';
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
      ${bannerHtml}
      <div class="passage-body ${bodyGlow}">${renderedText}</div>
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

    // AAA Visual Feedback
    if (isPerfect) {
      triggerRimFlash('correct');
      launchBurst('perfect');
    } else if (score / total >= 0.8) {
      triggerRimFlash('correct');
      launchBurst('good');
    } else {
      triggerRimFlash('wrong');
      triggerShake();
      launchBurst('wrong');
    }

    renderHud();
    renderPassageUI();
    renderDockUI();
    passageArea.scrollTop = 0;
  }

  // =========================================================================
  // 6. STATS MODAL & BOOT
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

  document.getElementById('googleAuthBtn').addEventListener('click', () => AuthService.toggleGoogleAuth());

  document.getElementById('resetBtn').addEventListener('click', () => {
    if (confirm('Reset all CEFR progress?')) {
      localStorage.removeItem(STORAGE_KEY);
      profile = DataService.loadProfile();
      statsModal.classList.remove('open');
      pickNextPassage();
    }
  });

  async function init() {
    initAntiCopy();
    resizeFx();
    window.addEventListener('resize', resizeFx);
    await AuthService.init();
    await DataService.loadManifest();
    await pickNextPassage();
  }

  init();
})();
