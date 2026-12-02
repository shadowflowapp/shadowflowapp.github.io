(() => {
  'use strict';

  const SUPABASE_CONFIG = {
    enabled: false,
    url: '',
    anonKey: ''
  };

  const STORAGE_KEY = 'swipelago_az_en_v1';
  const ALPHABET = 'abcdefghijklmnopqrstuvwxyz'.split('');

  // Composite key: allows same headword with different POS (e.g. "address|n." vs "address|v.")
  function makeItemKey(en, pos) {
    return `${String(en || '').trim().toLowerCase()}|${String(pos || '').trim().toLowerCase()}`;
  }

  // =========================================================================
  // 1. DATA SERVICE (Auto-Deduplicate + Auto-Sort A-Z + Inflected Form Support)
  // =========================================================================
  const DataService = {
    supabase: null,
    manifest: {},
    letterCache: new Map(),

    init() {
      if (SUPABASE_CONFIG.enabled && window.supabase) {
        this.supabase = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey);
      }
    },

    async signInWithGoogle() {
      if (!this.supabase) {
        alert('Add your Supabase URL & anonKey in SUPABASE_CONFIG to enable Google Sign-In.');
        return;
      }
      await this.supabase.auth.signInWithOAuth({ provider: 'google' });
    },

    async loadManifest() {
      if (this.supabase) return;
      try {
        const res = await fetch('./db/manifest.json');
        if (!res.ok) throw new Error('Missing db/manifest.json');
        this.manifest = await res.json();
      } catch (err) {
        console.error('Manifest load error:', err);
        this.manifest = {};
      }
    },

    async loadLetter(letter) {
      if (this.letterCache.has(letter)) return this.letterCache.get(letter);

      let rawItems = [];

      if (this.supabase) {
        const { data, error } = await this.supabase.rpc('get_letter_vocab', { target_letter: letter });
        if (!error && data) rawItems = data;
      } else {
        const files = this.manifest[letter] || [];
        if (files.length > 0) {
          const arrays = await Promise.all(
            files.map(async file => {
              try {
                const res = await fetch(`./db/${letter}/${file}`);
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
          rawItems = arrays.flat();
        }
      }

      // 1) Deduplicate by (en + pos)
      const uniqueMap = new Map();
      rawItems.forEach(item => {
        if (!item?.en || !item?.sentence || !item?.wrong) return;
        const cleanEn = item.en.trim();
        const cleanPos = (item.pos || '').trim();
        const key = makeItemKey(cleanEn, cleanPos);

        if (!uniqueMap.has(key)) {
          uniqueMap.set(key, {
            key,
            en: cleanEn,
            pos: cleanPos,
            // Optional inflected form (e.g. "went" for "go"); defaults to headword
            answer: (item.answer || cleanEn).trim(),
            wrong: item.wrong.trim(),
            sentence: item.sentence.trim(),
            def: (item.def || '').trim()
          });
        }
      });

      // 2) Sort strictly alphabetically by headword (en), then by pos
      const sorted = Array.from(uniqueMap.values()).sort((a, b) => {
        const cmp = a.en.localeCompare(b.en, 'en', { sensitivity: 'base' });
        return cmp !== 0 ? cmp : a.pos.localeCompare(b.pos, 'en', { sensitivity: 'base' });
      });

      this.letterCache.set(letter, sorted);
      return sorted;
    },

    loadProfile() {
      const defaults = {
        userId: null,
        currentLetterIndex: 0,
        masteredByLetter: {},
        retryByLetter: {},
        streak: 0,
        bestStreak: 0,
        totalAnswered: 0,
        totalCorrect: 0,
        soundEnabled: true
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
  // 2. HOMING PARTICLES (Card -> Mastery Bar)
  // =========================================================================
  const phoneShell = document.getElementById('phoneShell');
  const fxCanvas = document.getElementById('fxCanvas');
  const fxCtx = fxCanvas.getContext('2d');
  const progressTrack = document.getElementById('progressTrack');
  let particles = [];
  let fxRaf = null;

  function resizeFx() {
    const r = phoneShell.getBoundingClientRect();
    fxCanvas.width = r.width;
    fxCanvas.height = r.height;
  }

  function launchParticles(fromEl) {
    resizeFx();
    const shellRect = phoneShell.getBoundingClientRect();
    const cardRect = fromEl.getBoundingClientRect();
    const barRect = progressTrack.getBoundingClientRect();

    const startX = cardRect.left - shellRect.left + cardRect.width / 2;
    const startY = cardRect.top - shellRect.top + cardRect.height / 2;
    const targetX = barRect.left - shellRect.left + barRect.width * 0.4;
    const targetY = barRect.top - shellRect.top + barRect.height / 2;
    const colors = ['#00e676', '#00e5ff', '#f5b700', '#ffffff'];

    for (let i = 0; i < 20; i++) {
      const sx = startX + (Math.random() - 0.5) * cardRect.width * 0.65;
      const sy = startY + (Math.random() - 0.5) * cardRect.height * 0.4;
      particles.push({
        sx,
        sy,
        cx: sx + (Math.random() - 0.5) * 130,
        cy: sy - 70 - Math.random() * 80,
        tx: targetX + (Math.random() - 0.5) * 80,
        ty: targetY,
        t: 0,
        speed: 0.03 + Math.random() * 0.018,
        size: 3 + Math.random() * 3,
        color: colors[i % colors.length]
      });
    }

    if (!fxRaf) animateParticles();
  }

  function animateParticles() {
    fxCtx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
    let arrived = false;

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.t += p.speed;
      if (p.t >= 1) {
        particles.splice(i, 1);
        arrived = true;
        continue;
      }
      const inv = 1 - p.t;
      const x = inv * inv * p.sx + 2 * inv * p.t * p.cx + p.t * p.t * p.tx;
      const y = inv * inv * p.sy + 2 * inv * p.t * p.cy + p.t * p.t * p.ty;

      fxCtx.save();
      fxCtx.shadowBlur = 10;
      fxCtx.shadowColor = p.color;
      fxCtx.fillStyle = p.color;
      fxCtx.globalAlpha = 1 - p.t * 0.25;
      fxCtx.beginPath();
      fxCtx.arc(x, y, p.size * (1 - p.t * 0.35), 0, Math.PI * 2);
      fxCtx.fill();
      fxCtx.restore();
    }

    if (arrived) {
      progressTrack.classList.add('pulse');
      setTimeout(() => progressTrack.classList.remove('pulse'), 180);
    }

    if (particles.length > 0) fxRaf = requestAnimationFrame(animateParticles);
    else fxRaf = null;
  }

  // =========================================================================
  // 3. AUDIO (US English Full-Sentence TTS & SFX)
  // =========================================================================
  let preferredVoice = null;
  let audioCtx = null;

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

  function speakEnglish(text, rate = 0.95, btnEl = null) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-US';
    utter.rate = rate;
    if (preferredVoice) utter.voice = preferredVoice;

    if (btnEl) {
      btnEl.classList.add('playing');
      utter.onend = () => btnEl.classList.remove('playing');
      utter.onerror = () => btnEl.classList.remove('playing');
    }
    window.speechSynthesis.speak(utter);
  }

  function playSfx(type) {
    if (!player.soundEnabled) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === 'correct') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.14);
        gain.gain.setValueAtTime(0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.23);
      } else {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(160, now);
        osc.frequency.exponentialRampToValueAtTime(90, now + 0.22);
        gain.gain.setValueAtTime(0.11, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.26);
      }
    } catch { /* ignore */ }
  }

  // =========================================================================
  // 4. TYPOGRAPHY & SENTENCE HELPERS
  // =========================================================================
  function getSentenceFontSize(text) {
    const len = text.length;
    if (len <= 42) return '1.38rem';
    if (len <= 68) return '1.22rem';
    return '1.08rem';
  }

  function getOptionFontSize(text) {
    const len = text.length;
    if (len <= 14) return '1.25rem';
    if (len <= 22) return '1.1rem';
    return '0.98rem';
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function formatSentenceHtml(sentence, filledWord = null) {
    const safeSentence = escapeHtml(sentence);
    const replacement = filledWord
      ? `<span class="blank-filled">${escapeHtml(filledWord)}</span>`
      : `<span class="blank-slot">_____</span>`;
    return safeSentence.replace(/___+/, replacement);
  }

  function buildFullSentence(sentence, answerWord) {
    return sentence.replace(/___+/, answerWord);
  }

  // =========================================================================
  // 5. A-Z PROGRESSION & CONTEXT-CLOZE ENGINE
  // =========================================================================
  let player = DataService.loadProfile();
  let currentItems = [];
  let queue = [];
  let currentCard = null;
  let isLocked = false;
  let awaitingContinue = false;

  const arena = document.getElementById('arena');
  const azJourney = document.getElementById('azJourney');
  const dashboardModal = document.getElementById('dashboardModal');

  function currentLetter() {
    return ALPHABET[Math.min(25, Math.max(0, player.currentLetterIndex))];
  }

  function getMasteredSet(letter) {
    return new Set(player.masteredByLetter[letter] || []);
  }

  function getRetrySet(letter) {
    return new Set(player.retryByLetter[letter] || []);
  }

  function renderHud() {
    const letter = currentLetter();
    const masteredSet = getMasteredSet(letter);
    const validMasteredCount = currentItems.filter(i => masteredSet.has(i.key)).length;
    const total = currentItems.length;
    const pct = total > 0 ? Math.min(100, (validMasteredCount / total) * 100) : 0;

    document.getElementById('hudLetter').textContent = `LETTER ${letter.toUpperCase()}`;
    document.getElementById('hudCount').textContent = `${validMasteredCount} / ${total}`;
    document.getElementById('hudStreak').textContent = `🔥 ${player.streak}`;
    document.getElementById('progressFill').style.width = `${pct}%`;
    document.getElementById('soundToggleBtn').textContent = player.soundEnabled ? '🔊' : '🔇';

    azJourney.innerHTML = ALPHABET.map((ch, idx) => {
      const cls = idx < player.currentLetterIndex ? 'done' : idx === player.currentLetterIndex ? 'active' : '';
      return `<div class="az-seg ${cls}" title="${ch.toUpperCase()}"></div>`;
    }).join('');
  }

  async function loadCurrentLetterStage() {
    const letter = currentLetter();
    currentItems = await DataService.loadLetter(letter);
    const mastered = getMasteredSet(letter);

    queue = currentItems.filter(item => !mastered.has(item.key));
    renderHud();

    if (currentItems.length === 0) {
      arena.innerHTML = `
        <div class="state-box">
          <h2>LETTER ${letter.toUpperCase()}</h2>
          <p>No entries found yet.<br/>Add <code>db/${letter}/${letter}_001.jsonl</code> and register it in <code>db/manifest.json</code>.</p>
        </div>`;
      return;
    }

    if (queue.length === 0) {
      renderLetterCleared();
      return;
    }

    renderQuestion();
  }

  function renderLetterCleared() {
    const letter = currentLetter().toUpperCase();
    const isLast = player.currentLetterIndex >= 25;

    arena.innerHTML = `
      <div class="state-box">
        <h2>LETTER ${letter} CLEARED</h2>
        <p>${isLast ? 'You mastered the entire A–Z vault!' : `All ${currentItems.length} entries mastered. Ready for ${ALPHABET[player.currentLetterIndex + 1].toUpperCase()}?`}</p>
        ${
          isLast
            ? ''
            : `<button class="primary-btn" id="nextLetterBtn">Unlock Letter ${ALPHABET[player.currentLetterIndex + 1].toUpperCase()}</button>`
        }
      </div>`;

    const nextBtn = document.getElementById('nextLetterBtn');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        player.currentLetterIndex++;
        DataService.saveProfile(player);
        loadCurrentLetterStage();
      });
    }
  }

  function renderQuestion() {
    if (queue.length === 0) {
      renderLetterCleared();
      return;
    }

    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    isLocked = false;
    awaitingContinue = false;
    currentCard = queue[0];

    const letter = currentLetter();
    const isRetry = getRetrySet(letter).has(currentCard.key);
    const sentenceSize = getSentenceFontSize(currentCard.sentence);
    const showBaseFormNote = currentCard.answer.toLowerCase() !== currentCard.en.toLowerCase();

    const options = Math.random() < 0.5
      ? [
          { text: currentCard.answer, isCorrect: true },
          { text: currentCard.wrong, isCorrect: false }
        ]
      : [
          { text: currentCard.wrong, isCorrect: false },
          { text: currentCard.answer, isCorrect: true }
        ];

    arena.innerHTML = `
      <div class="vocab-card" id="vocabCard">
        ${isRetry ? '<span class="retry-tag">RETRY</span>' : ''}
        ${currentCard.pos ? `<span class="pos-badge">${escapeHtml(currentCard.pos)}</span>` : ''}
        <div class="sentence-text" id="sentenceText" style="font-size:${sentenceSize};">
          ${formatSentenceHtml(currentCard.sentence)}
        </div>

        <div class="reveal-box" id="revealBox">
          ${showBaseFormNote ? `<div class="def-headword">${escapeHtml(currentCard.en)} (${escapeHtml(currentCard.pos)})</div>` : ''}
          ${currentCard.def ? `<div class="def-text">${escapeHtml(currentCard.def)}</div>` : ''}
          <div class="audio-row">
            <button class="audio-btn" id="btnAudioNormal" aria-label="Listen to full sentence">🔊 Listen</button>
            <button class="audio-btn slow" id="btnAudioSlow" aria-label="Listen slowly">0.75x</button>
          </div>
        </div>
      </div>

      <div class="choices" id="choicesBox">
        ${options
          .map(
            (opt, i) => `
          <button class="choice-btn" data-index="${i}" data-correct="${opt.isCorrect}" style="font-size:${getOptionFontSize(opt.text)};">
            ${escapeHtml(opt.text)}
          </button>`
          )
          .join('')}
        <button class="continue-btn" id="continueBtn">Next</button>
      </div>
    `;

    const fullSentence = buildFullSentence(currentCard.sentence, currentCard.answer);
    const btnNormal = document.getElementById('btnAudioNormal');
    const btnSlow = document.getElementById('btnAudioSlow');

    btnNormal.addEventListener('click', () => speakEnglish(fullSentence, 0.95, btnNormal));
    btnSlow.addEventListener('click', () => speakEnglish(fullSentence, 0.75, btnNormal));

    document.querySelectorAll('.choice-btn').forEach(btn => {
      btn.addEventListener('click', () => handleChoice(btn));
    });

    document.getElementById('continueBtn').addEventListener('click', () => {
      if (awaitingContinue) renderQuestion();
    });
  }

  function handleChoice(selectedBtn) {
    if (isLocked || !currentCard) return;
    isLocked = true;

    const isCorrect = selectedBtn.dataset.correct === 'true';
    const cardEl = document.getElementById('vocabCard');
    const sentenceEl = document.getElementById('sentenceText');
    const revealBox = document.getElementById('revealBox');
    const continueBtn = document.getElementById('continueBtn');
    const allBtns = Array.from(document.querySelectorAll('.choice-btn'));
    const letter = currentLetter();

    allBtns.forEach(b => (b.disabled = true));
    player.totalAnswered++;

    // Fill the blank in the sentence & reveal plain-English definition + audio
    sentenceEl.innerHTML = formatSentenceHtml(currentCard.sentence, currentCard.answer);
    revealBox.classList.add('show');

    queue.shift();

    if (isCorrect) {
      player.totalCorrect++;
      player.streak++;
      if (player.streak > player.bestStreak) player.bestStreak = player.streak;

      const mastered = getMasteredSet(letter);
      mastered.add(currentCard.key);
      player.masteredByLetter[letter] = Array.from(mastered);

      const retries = getRetrySet(letter);
      retries.delete(currentCard.key);
      player.retryByLetter[letter] = Array.from(retries);

      DataService.saveProfile(player);
      playSfx('correct');

      selectedBtn.classList.add('correct');
      allBtns.filter(b => b !== selectedBtn).forEach(b => b.classList.add('dim'));
      cardEl.classList.add('glow-correct');
      launchParticles(cardEl);

      setTimeout(renderHud, 200);
      awaitingContinue = true;
      continueBtn.textContent = 'Next';
      continueBtn.classList.add('show');
    } else {
      player.streak = 0;

      const retries = getRetrySet(letter);
      retries.add(currentCard.key);
      player.retryByLetter[letter] = Array.from(retries);

      // Re-insert into queue 3 spots later
      const insertAt = Math.min(queue.length, 3);
      queue.splice(insertAt, 0, currentCard);

      DataService.saveProfile(player);
      playSfx('wrong');
      renderHud();

      selectedBtn.classList.add('wrong');
      const correctBtn = allBtns.find(b => b.dataset.correct === 'true');
      if (correctBtn) correctBtn.classList.add('correct');
      cardEl.classList.add('glow-wrong');

      awaitingContinue = true;
      continueBtn.textContent = 'Continue';
      continueBtn.classList.add('wrong-mode', 'show');
    }
  }

  // =========================================================================
  // 6. DASHBOARD & KEYBOARD SHORTCUTS
  // =========================================================================
  function openDashboard() {
    const totalMastered = Object.values(player.masteredByLetter).reduce((sum, arr) => sum + arr.length, 0);
    const acc = player.totalAnswered ? Math.round((player.totalCorrect / player.totalAnswered) * 100) : 0;

    document.getElementById('statMastered').textContent = totalMastered;
    document.getElementById('statAcc').textContent = `${acc}%`;
    document.getElementById('statBestStreak').textContent = `🔥 ${player.bestStreak}`;
    document.getElementById('statLetter').textContent = currentLetter().toUpperCase();

    document.getElementById('azGrid').innerHTML = ALPHABET.map((ch, idx) => {
      const cls = idx < player.currentLetterIndex ? 'done' : idx === player.currentLetterIndex ? 'active' : '';
      return `<div class="az-chip ${cls}">${ch.toUpperCase()}</div>`;
    }).join('');

    dashboardModal.classList.add('open');
  }

  document.getElementById('openDashboardBtn').addEventListener('click', openDashboard);
  document.getElementById('statsBtn').addEventListener('click', openDashboard);
  document.getElementById('closeDashboardBtn').addEventListener('click', () => dashboardModal.classList.remove('open'));
  dashboardModal.addEventListener('click', e => {
    if (e.target === dashboardModal) dashboardModal.classList.remove('open');
  });

  document.getElementById('soundToggleBtn').addEventListener('click', () => {
    player.soundEnabled = !player.soundEnabled;
    DataService.saveProfile(player);
    renderHud();
  });

  document.getElementById('googleAuthBtn').addEventListener('click', () => DataService.signInWithGoogle());

  document.getElementById('resetBtn').addEventListener('click', () => {
    if (confirm('Reset all A–Z progress?')) {
      localStorage.removeItem(STORAGE_KEY);
      player = DataService.loadProfile();
      dashboardModal.classList.remove('open');
      loadCurrentLetterStage();
    }
  });

  window.addEventListener('keydown', e => {
    if (dashboardModal.classList.contains('open')) return;
    if (awaitingContinue) {
      if (e.key === 'Enter') {
        e.preventDefault();
        renderQuestion();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (currentCard) {
          const fullSentence = buildFullSentence(currentCard.sentence, currentCard.answer);
          speakEnglish(fullSentence, 0.95, document.getElementById('btnAudioNormal'));
        }
      }
      return;
    }
    const btns = document.querySelectorAll('.choice-btn');
    if ((e.key === '1' || e.key === 'ArrowUp') && btns[0]) handleChoice(btns[0]);
    else if ((e.key === '2' || e.key === 'ArrowDown') && btns[1]) handleChoice(btns[1]);
  });

  // Boot
  async function init() {
    DataService.init();
    initVoices();
    resizeFx();
    window.addEventListener('resize', resizeFx);
    await DataService.loadManifest();
    await loadCurrentLetterStage();
  }

  init();
})();
