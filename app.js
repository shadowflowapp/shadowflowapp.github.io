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

  const TIERS = [
    { level: 'a1', prize: '$1,000',     short: '$1K',   readSec: 30 },
    { level: 'a2', prize: '$10,000',    short: '$10K',  readSec: 35 },
    { level: 'b1', prize: '$50,000',    short: '$50K',  readSec: 40 },
    { level: 'b2', prize: '$250,000',   short: '$250K', readSec: 45 },
    { level: 'c1', prize: '$500,000',   short: '$500K', readSec: 50 },
    { level: 'c2', prize: '$1,000,000', short: '$1M',   readSec: 55 }
  ];

  const CRITICAL_SEC = 5; // CoD red rim flash on final 5 seconds
  const MAX_ATTEMPTS = 2;
  const STORAGE_KEY = 'speedread_1m_v1';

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

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  // =========================================================================
  // 1. GOOGLE AUTH & DATA SERVICE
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
        if (!p?.title || !p?.text || !p?.question || !Array.isArray(p?.options) || !p?.answer) return;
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
        tierIndex: 0,
        firstTryStreak: 0,
        failStreak: 0,
        streak: 0,
        bestStreak: 0,
        clearedKeys: [],
        totalPlayed: 0,
        firstTryWins: 0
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
  // 2. AAA FX ENGINE (Particles, Screen Shake, CoD Vignette)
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
    const cy = fxCanvas.height * 0.45;
    const palette =
      type === 'win'
        ? ['#00e676', '#f5b700', '#00e5ff', '#ffffff']
        : ['#ff2a4b', '#ff6b81', '#f5b700'];
    const count = type === 'win' ? 65 : 30;

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 6.5;
      particles.push({
        x: cx + (Math.random() - 0.5) * 40,
        y: cy + (Math.random() - 0.5) * 30,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2.5,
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
  // 3. ADAPTIVE ENGINE (2x 1st-Try Wins -> Promote | 2x Eliminated -> Demote)
  // =========================================================================
  function evaluateAdaptive(profile, outcome) {
    let msg = '';

    if (outcome === 'first_try') {
      profile.firstTryStreak++;
      profile.failStreak = 0;
      profile.firstTryWins++;
      profile.streak++;
      if (profile.streak > profile.bestStreak) profile.bestStreak = profile.streak;

      if (profile.firstTryStreak >= 2 && profile.tierIndex < TIERS.length - 1) {
        profile.tierIndex++;
        profile.firstTryStreak = 0;
        msg = `LEVEL UP! Welcome to the ${TIERS[profile.tierIndex].prize} Tier!`;
      } else if (profile.tierIndex < TIERS.length - 1) {
        msg = `1 more first-try clear to unlock ${TIERS[profile.tierIndex + 1].prize}!`;
      } else {
        msg = `Champion speed! You're dominating the $1,000,000 Tier.`;
      }
    } else if (outcome === 'second_try') {
      profile.firstTryStreak = 0;
      profile.failStreak = 0;
      profile.streak++;
      if (profile.streak > profile.bestStreak) profile.bestStreak = profile.streak;
      msg = `Clutch save! Clear on Attempt 1 to climb higher.`;
    } else {
      profile.firstTryStreak = 0;
      profile.failStreak++;
      profile.streak = 0;

      if (profile.failStreak >= 2 && profile.tierIndex > 0) {
        profile.tierIndex--;
        profile.failStreak = 0;
        msg = `Dropped to ${TIERS[profile.tierIndex].prize} Tier to rebuild momentum.`;
      } else {
        msg = `Streak reset. Read sharp on the next one!`;
      }
    }

    return msg;
  }

  // =========================================================================
  // 4. READING SPRINT COUNTDOWN & GAME LOOP
  // =========================================================================
  let profile = DataService.loadProfile();
  let currentPassage = null;
  let shuffledOptions = [];
  let timerId = null;
  let timeLeft = 0;
  let totalReadSec = 30;
  let attemptsLeft = MAX_ATTEMPTS;
  let phase = 'reading'; // 'reading' | 'question' | 'result'

  const arena = document.getElementById('arena');
  const dock = document.getElementById('dock');
  const timerFill = document.getElementById('timerFill');
  const statsModal = document.getElementById('statsModal');

  function stopCountdown() {
    if (timerId) {
      clearInterval(timerId);
      timerId = null;
    }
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
      label.textContent = 'Guest Challenger';
      sub.textContent = 'Local progress only';
      btn.textContent = 'Sign in with Google';
    }
  }

  function renderHud() {
    const tier = TIERS[profile.tierIndex];
    document.getElementById('hudTier').textContent = `${tier.prize} • ${tier.level.toUpperCase()}`;
    document.getElementById('hudStreak').textContent = `🔥 ${profile.streak}`;

    document.getElementById('ladderBar').innerHTML = TIERS.map((t, idx) => {
      const cls = idx < profile.tierIndex ? 'passed' : idx === profile.tierIndex ? 'active' : '';
      return `<div class="ladder-step ${cls}">${t.short}</div>`;
    }).join('');
  }

  async function loadNextChallenge() {
    stopCountdown();
    clearVignette();

    const targetTier = TIERS[profile.tierIndex];
    let pool = await DataService.loadLevel(targetTier.level);

    if (pool.length === 0) {
      for (const t of TIERS) {
        const alt = await DataService.loadLevel(t.level);
        if (alt.length > 0) {
          pool = alt;
          break;
        }
      }
    }

    if (pool.length === 0) {
      renderHud();
      timerFill.style.width = '0%';
      arena.innerHTML = `
        <div class="empty-state">
          No challenges found.<br/>
          Add passages to <code>db/a1/a1_batch001.jsonl</code> and register it in <code>db/manifest.json</code>.
        </div>`;
      dock.innerHTML = '';
      return;
    }

    const clearedSet = new Set(profile.clearedKeys);
    const fresh = pool.filter(p => !clearedSet.has(p.key));
    const candidates = fresh.length > 0 ? fresh : pool;
    const filtered = candidates.length > 1 && currentPassage
      ? candidates.filter(p => p.key !== currentPassage.key)
      : candidates;

    startReadingSprint(filtered[0]);
  }

  function startReadingSprint(passage) {
    stopCountdown();
    clearVignette();

    currentPassage = passage;
    shuffledOptions = shuffleArray(passage.options);
    attemptsLeft = MAX_ATTEMPTS;
    phase = 'reading';

    const tierObj = TIERS.find(t => t.level === passage.level) || TIERS[0];
    totalReadSec = tierObj.readSec;
    timeLeft = totalReadSec;

    renderHud();
    renderReadingPhase();

    timerId = setInterval(() => {
      timeLeft--;
      updateCountdownUI();
      if (timeLeft <= 0) {
        triggerBlackout();
      }
    }, 1000);
  }

  function updateCountdownUI() {
    const pct = Math.max(0, (timeLeft / totalReadSec) * 100);
    const isCritical = timeLeft <= CRITICAL_SEC && timeLeft > 0;

    timerFill.style.width = `${pct}%`;
    timerFill.classList.toggle('critical', isCritical);

    const numEl = document.getElementById('countdownNum');
    if (numEl) {
      numEl.textContent = `${timeLeft}s`;
      numEl.classList.toggle('critical', isCritical);
    }

    vignette.classList.toggle('cod-critical', isCritical);
  }

  function renderReadingPhase() {
    arena.innerHTML = `
      <div class="sprint-header">
        <div class="passage-title">${escapeHtml(currentPassage.title)}</div>
        <div class="countdown-num" id="countdownNum">${timeLeft}s</div>
      </div>
      <div class="passage-card">${escapeHtml(currentPassage.text)}</div>
    `;

    dock.innerHTML = `
      <button class="btn-primary ready-btn" id="btnReady">I'M READY</button>
    `;

    updateCountdownUI();
    document.getElementById('btnReady').addEventListener('click', triggerBlackout);
  }

  function triggerBlackout() {
    if (phase !== 'reading') return;
    stopCountdown();
    clearVignette();
    phase = 'question';
    timerFill.style.width = '0%';
    timerFill.classList.remove('critical');

    renderQuestionPhase();
  }

  function renderQuestionPhase() {
    arena.innerHTML = `
      <div class="blackout-badge">TEXT LOCKED • ANSWER FROM MEMORY</div>
      <div class="attempts-row" id="attemptsRow">
        <span class="life-dot" id="life1">ATTEMPT 1</span>
        <span class="life-dot" id="life2">ATTEMPT 2</span>
      </div>
      <div class="question-card">${escapeHtml(currentPassage.question)}</div>
      <div class="options-list" id="optionsList">
        ${shuffledOptions
          .map(
            (opt, i) => `
          <button type="button" class="opt-btn" data-index="${i}" data-opt="${escapeHtml(opt)}">
            ${escapeHtml(opt)}
          </button>`
          )
          .join('')}
      </div>
    `;

    dock.innerHTML = '';

    arena.querySelectorAll('.opt-btn').forEach(btn => {
      btn.addEventListener('click', () => handleAnswer(btn));
    });
  }

  function handleAnswer(btn) {
    if (phase !== 'question' || btn.disabled) return;

    const chosen = btn.dataset.opt;
    const isCorrect = chosen === currentPassage.answer;

    if (isCorrect) {
      phase = 'result';
      const outcome = attemptsLeft === MAX_ATTEMPTS ? 'first_try' : 'second_try';
      btn.classList.add('correct');
      arena.querySelectorAll('.opt-btn').forEach(b => {
        b.disabled = true;
        if (b !== btn) b.classList.add('dim');
      });

      profile.totalPlayed++;
      if (!profile.clearedKeys.includes(currentPassage.key)) {
        profile.clearedKeys.push(currentPassage.key);
      }

      const msg = evaluateAdaptive(profile, outcome);
      DataService.saveProfile(profile);

      triggerRimFlash('correct');
      launchBurst('win');
      renderHud();
      showResultBanner('win', outcome === 'first_try' ? 'CHALLENGE CLEARED!' : 'SURVIVED!', msg);
    } else {
      attemptsLeft--;
      btn.disabled = true;
      btn.classList.add('wrong');
      triggerRimFlash('wrong');
      triggerShake();

      if (attemptsLeft > 0) {
        const life1 = document.getElementById('life1');
        if (life1) life1.classList.add('lost');
        const badge = arena.querySelector('.blackout-badge');
        if (badge) badge.textContent = 'FINAL CHANCE • 1 ATTEMPT LEFT';
      } else {
        phase = 'result';
        const life2 = document.getElementById('life2');
        if (life2) life2.classList.add('lost');

        arena.querySelectorAll('.opt-btn').forEach(b => {
          b.disabled = true;
          if (b.dataset.opt === currentPassage.answer) b.classList.add('correct');
          else if (b !== btn) b.classList.add('dim');
        });

        profile.totalPlayed++;
        const msg = evaluateAdaptive(profile, 'eliminated');
        DataService.saveProfile(profile);

        launchBurst('wrong');
        renderHud();
        showResultBanner('eliminated', 'ELIMINATED', msg);
      }
    }
  }

  function showResultBanner(type, headline, subtext) {
    const banner = document.createElement('div');
    banner.className = `result-banner ${type}`;
    banner.innerHTML = `<h3>${escapeHtml(headline)}</h3><p>${escapeHtml(subtext)}</p>`;
    arena.prepend(banner);
    arena.scrollTop = 0;

    dock.innerHTML = `
      <button class="btn-primary" id="btnNextChallenge">Next Challenge</button>
    `;
    document.getElementById('btnNextChallenge').addEventListener('click', loadNextChallenge);
  }

  // =========================================================================
  // 5. PROFILE MODAL & BOOT
  // =========================================================================
  document.getElementById('statsBtn').addEventListener('click', () => {
    const acc = profile.totalPlayed ? Math.round((profile.firstTryWins / profile.totalPlayed) * 100) : 0;
    document.getElementById('statTier').textContent = TIERS[profile.tierIndex].prize;
    document.getElementById('statCleared').textContent = profile.clearedKeys.length;
    document.getElementById('statAcc').textContent = `${acc}%`;
    document.getElementById('statBestStreak').textContent = `🔥 ${profile.bestStreak}`;
    statsModal.classList.add('open');
  });

  document.getElementById('closeStatsBtn').addEventListener('click', () => statsModal.classList.remove('open'));
  statsModal.addEventListener('click', e => {
    if (e.target === statsModal) statsModal.classList.remove('open');
  });

  document.getElementById('googleAuthBtn').addEventListener('click', () => AuthService.toggleGoogleAuth());

  document.getElementById('resetBtn').addEventListener('click', () => {
    if (confirm('Reset all challenge progress?')) {
      stopCountdown();
      localStorage.removeItem(STORAGE_KEY);
      profile = DataService.loadProfile();
      statsModal.classList.remove('open');
      loadNextChallenge();
    }
  });

  async function init() {
    initAntiCopy();
    resizeFx();
    window.addEventListener('resize', resizeFx);
    await AuthService.init();
    await DataService.loadManifest();
    await loadNextChallenge();
  }

  init();
})();
