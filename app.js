/**
 * MATH DOOM: 60s Slayer MVP
 * Core Engine: Adaptive Learning (ZPD Elo), 60s Countdown, WebAudio SFX,
 * Supabase Auth Template, and Free/Paid Tier Gating.
 */

// ============================================================================
// 1. SUPABASE CONFIGURATION TEMPLATE
// ============================================================================
const SUPABASE_CONFIG = {
  URL: 'https://YOUR_PROJECT_ID.supabase.co',
  ANON_KEY: 'YOUR_PUBLIC_ANON_KEY',
  USE_LIVE_SUPABASE: false // Flip to true after adding real credentials & uncommenting SDK in index.html
};

class AuthAndTierService {
  constructor() {
    this.supabase = null;
    this.user = null;
    this.isPro = false;
    this.dailySolved = 0;
    this.FREE_DAILY_LIMIT = 10;

    if (SUPABASE_CONFIG.USE_LIVE_SUPABASE && window.supabase) {
      this.supabase = window.supabase.createClient(SUPABASE_CONFIG.URL, SUPABASE_CONFIG.ANON_KEY);
    }
    this.loadLocalSession();
  }

  loadLocalSession() {
    const saved = localStorage.getItem('math_doom_user');
    const savedPro = localStorage.getItem('math_doom_is_pro');
    const savedQuota = localStorage.getItem('math_doom_daily_quota');
    const today = new Date().toDateString();

    if (saved) this.user = JSON.parse(saved);
    if (savedPro === 'true') this.isPro = true;

    if (savedQuota) {
      const parsed = JSON.parse(savedQuota);
      this.dailySolved = parsed.date === today ? parsed.count : 0;
    }
  }

  saveQuota() {
    localStorage.setItem('math_doom_daily_quota', JSON.stringify({
      date: new Date().toDateString(),
      count: this.dailySolved
    }));
  }

  async signInWithGoogle() {
    // LIVE SUPABASE OAUTH FLOW:
    if (this.supabase) {
      const { data, error } = await this.supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin }
      });
      if (error) console.error('Supabase Auth Error:', error.message);
      return data;
    }

    // MOCK OAUTH FLOW FOR GITHUB STATIC MVP:
    this.user = {
      id: 'usr_thai_slayer_01',
      email: 'slayer.bkk@gmail.com',
      name: 'Slayer นักล่าคณิต',
      avatar: 'SL'
    };
    localStorage.setItem('math_doom_user', JSON.stringify(this.user));
    return this.user;
  }

  async signOut() {
    if (this.supabase) {
      await this.supabase.auth.signOut();
    }
    this.user = null;
    localStorage.removeItem('math_doom_user');
  }

  toggleProTier() {
    this.isPro = !this.isPro;
    localStorage.setItem('math_doom_is_pro', String(this.isPro));
    return this.isPro;
  }

  canPlayNextQuestion() {
    if (this.isPro) return true;
    return this.dailySolved < this.FREE_DAILY_LIMIT;
  }

  incrementDailyCount() {
    this.dailySolved++;
    this.saveQuota();
  }

  // Template method to sync user progress to Supabase `profiles` table
  async syncProgressToCloud(stats) {
    if (!this.supabase || !this.user) return;
    /*
      Expected Supabase Table: `profiles`
      Columns: id (uuid), elo (int), xp (int), is_pro (bool), topic_mastery (jsonb)
    */
    await this.supabase.from('profiles').upsert({
      id: this.user.id,
      elo: stats.elo,
      xp: stats.xp,
      is_pro: this.isPro,
      topic_mastery: stats.topicMastery,
      updated_at: new Date().toISOString()
    });
  }
}

// ============================================================================
// 2. RETRO DOOM WEB AUDIO SYNTHESIZER (No external MP3 files needed)
// ============================================================================
class DoomAudioEngine {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  playTone(freq, type, duration, gainVal = 0.15, slideTo = null) {
    if (!this.enabled) return;
    this.init();
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    }

    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playShotgunHit() {
    this.playTone(180, 'sawtooth', 0.18, 0.25, 45);
    setTimeout(() => this.playTone(523.25, 'square', 0.12, 0.15), 70);
    setTimeout(() => this.playTone(659.25, 'square', 0.2, 0.15), 150);
  }

  playDamage() {
    this.playTone(110, 'sawtooth', 0.35, 0.28, 38);
  }

  playHeartbeat(critical = false) {
    this.playTone(critical ? 75 : 58, 'sine', 0.12, critical ? 0.28 : 0.18, 32);
  }
}

// ============================================================================
// 3. ADAPTIVE LEARNING ALGORITHM (ZPD + CUMULATIVE PREREQUISITE ENGINE)
// ============================================================================
class AdaptiveMathEngine {
  constructor(questions) {
    this.questions = questions;
    this.seenIds = new Set();
    this.state = this.loadState();
  }

  loadState() {
    const raw = localStorage.getItem('math_doom_adaptive_state');
    if (raw) return JSON.parse(raw);
    return {
      elo: 250,
      xp: 0,
      hp: 100,
      streak: 0,
      totalAnswered: 0,
      totalCorrect: 0,
      topicMastery: {
        Arithmetic: 250,
        Algebra: 250,
        Geometry: 250,
        Probability: 250,
        Functions: 250,
        Calculus: 250
      }
    };
  }

  saveState() {
    localStorage.setItem('math_doom_adaptive_state', JSON.stringify(this.state));
  }

  getRankTitle() {
    const e = this.state.elo;
    if (e < 250) return 'RECRUIT (พลทหาร)';
    if (e < 400) return 'MARINE (นาวิกโยธิน)';
    if (e < 580) return 'SERGEANT (จ่าสิบเอก)';
    if (e < 780) return 'COMMANDO (หน่วยรบพิเศษ)';
    return 'DOOM SLAYER (เทพคณิต)';
  }

  /**
   * Selects the next question in the user's Zone of Proximal Development (ZPD):
   * - Targets slightly harder than user's current Elo (+20 to +65 Elo)
   * - Respects Free Tier difficulty ceiling (Elo <= 600) unless Pro
   * - Avoids repeating recently solved questions
   */
  selectNextQuestion(isPro, mode = 'adaptive') {
    let pool = this.questions.filter(q => isPro || !q.pro_only);

    if (mode === 'hell' && isPro) {
      pool = pool.filter(q => q.difficulty >= 600);
    }

    let unseen = pool.filter(q => !this.seenIds.has(q.id));
    if (unseen.length === 0) {
      this.seenIds.clear();
      unseen = pool;
    }

    // Target slightly harder than current user Elo (+35 sweet spot)
    const targetElo = mode === 'hell'
      ? Math.max(this.state.elo + 80, 650)
      : this.state.elo + 35;

    // Score each candidate by closeness to ZPD target + cumulative prerequisite check
    const scored = unseen.map(q => {
      const dist = Math.abs(q.difficulty - targetElo);
      // Slight bonus if question is harder than user rather than easier
      const zpdBias = q.difficulty >= this.state.elo ? -15 : 25;
      // Check if user has mastered prerequisite topic
      const prereqSkill = q.prereq ? (this.state.topicMastery[q.prereq] || 250) : 999;
      const prereqPenalty = prereqSkill < (q.difficulty - 120) ? 120 : 0;

      return {
        question: q,
        score: dist + zpdBias + prereqPenalty + (Math.random() * 25)
      };
    });

    scored.sort((a, b) => a.score - b.score);
    const chosen = scored[0].question;
    this.seenIds.add(chosen.id);
    return chosen;
  }

  /**
   * Updates Elo, Topic Mastery, XP, Streak, and Health after an answer
   */
  recordOutcome(question, isCorrect, timeLeftSec, mode = 'adaptive') {
    this.state.totalAnswered++;

    // Expected probability of success (Elo formula)
    const expected = 1 / (1 + Math.pow(10, (question.difficulty - this.state.elo) / 400));
    const kFactor = 36;

    if (isCorrect) {
      this.state.totalCorrect++;
      this.state.streak++;

      // Speed bonus: faster solve within 60s yields higher Elo & XP
      const speedMultiplier = 1 + (timeLeftSec / 60) * 0.4;
      const eloGain = Math.max(12, Math.round(kFactor * (1 - expected) * speedMultiplier));
      const modeMult = mode === 'hell' ? 2 : 1;
      const xpGain = Math.round((50 + timeLeftSec * 2 + this.state.streak * 10) * modeMult);

      this.state.elo = Math.min(1200, this.state.elo + eloGain);
      this.state.xp += xpGain;
      this.state.hp = Math.min(100, this.state.hp + 5); // Small siphon heal on kill

      const currTopic = this.state.topicMastery[question.topic] || 250;
      this.state.topicMastery[question.topic] = Math.min(1200, currTopic + eloGain);

      this.saveState();
      return { eloDelta: eloGain, xpDelta: xpGain };
    } else {
      // Wrong or Timeout: drop Elo slightly so adaptive engine steps back to reinforce basics
      this.state.streak = 0;
      const eloLoss = Math.max(10, Math.round(kFactor * expected * 0.85));
      this.state.elo = Math.max(100, this.state.elo - eloLoss);
      this.state.hp = Math.max(0, this.state.hp - 25);

      const currTopic = this.state.topicMastery[question.topic] || 250;
      this.state.topicMastery[question.topic] = Math.max(100, currTopic - eloLoss);

      this.saveState();
      return { eloDelta: -eloLoss, xpDelta: 0 };
    }
  }

  respawn() {
    this.state.hp = 100;
    this.state.streak = 0;
    this.saveState();
  }
}

// ============================================================================
// 4. UI CONTROLLER & 60-SECOND TIMER LOOP
// ============================================================================
class MathDoomApp {
  constructor() {
    this.auth = new AuthAndTierService();
    this.audio = new DoomAudioEngine();
    this.engine = null;

    this.mode = 'adaptive';
    this.currentQuestion = null;
    this.timerInterval = null;
    this.timeLeft = 60.0;
    this.lastHeartbeatSec = 60;
    this.isQuestionLocked = false;

    this.init();
  }

  async init() {
    const questions = await this.loadDatabase();
    this.engine = new AdaptiveMathEngine(questions);
    document.getElementById('db-count-badge').textContent = `DB: ${questions.length} TARGETS`;

    this.bindEvents();
    this.renderHUD();
    this.renderLobby();
  }

  async loadDatabase() {
    try {
      // Fetch JSONL file from GitHub / static host
      const res = await fetch('db.jsonl');
      if (!res.ok) throw new Error('Failed to load db.jsonl');
      const text = await res.text();
      return text
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => JSON.parse(line));
    } catch (err) {
      console.warn('Fallback inline DB active:', err);
      return [
        {
          id: 'Q001',
          topic: 'Arithmetic',
          prereq: null,
          difficulty: 120,
          pro_only: false,
          question_th: 'ถ้าซื้อน้ำดื่ม 3 ขวด ราคาขวดละ 14 บาท จ่ายธนบัตร 100 บาท จะได้รับเงินทอนกี่บาท?',
          question_en: 'If you buy 3 bottles of water at 14 THB each and pay with a 100 THB bill, how much change do you get?',
          choices: ['42 บาท', '58 บาท', '62 บาท', '68 บาท'],
          answer_index: 1,
          explanation_th: '3 × 14 = 42 บาท ดังนั้นเงินทอนคือ 100 - 42 = 58 บาท'
        }
      ];
    }
  }

  bindEvents() {
    // Start Battle
    document.getElementById('btn-start-battle').addEventListener('click', () => {
      this.audio.init();
      this.startRound();
    });

    // Next Question
    document.getElementById('btn-next-question').addEventListener('click', () => {
      this.startRound();
    });

    // Quit Battle
    document.getElementById('btn-quit-battle').addEventListener('click', () => {
      this.stopTimer();
      this.clearDangerEffects();
      this.switchScreen('lobby');
      this.renderLobby();
    });

    // Respawn
    document.getElementById('btn-respawn').addEventListener('click', () => {
      this.engine.respawn();
      this.renderHUD();
      this.startRound();
    });

    // Mode Selection
    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const chosen = btn.dataset.mode;
        if (chosen === 'hell' && !this.auth.isPro) {
          this.openModal('modal-tier');
          return;
        }
        this.mode = chosen;
        document.querySelectorAll('.mode-btn').forEach(b => {
          b.classList.remove('border-amber-500', 'bg-red-950/30');
        });
        btn.classList.add('border-amber-500', 'bg-red-950/30');
      });
    });

    // Sound Toggle
    document.getElementById('btn-sound-toggle').addEventListener('click', (e) => {
      this.audio.enabled = !this.audio.enabled;
      e.target.textContent = `SFX: ${this.audio.enabled ? 'ON' : 'OFF'}`;
    });

    // Modals: Auth & Tier
    document.getElementById('btn-auth-modal').addEventListener('click', () => this.openModal('modal-auth'));
    document.getElementById('btn-tier-modal').addEventListener('click', () => this.openModal('modal-tier'));
    document.querySelectorAll('.close-modal').forEach(btn => {
      btn.addEventListener('click', () => {
        document.getElementById('modal-auth').classList.add('hidden');
        document.getElementById('modal-tier').classList.add('hidden');
      });
    });

    // Google Sign In / Sign Out
    document.getElementById('btn-google-signin').addEventListener('click', async () => {
      await this.auth.signInWithGoogle();
      this.renderHUD();
      document.getElementById('modal-auth').classList.add('hidden');
    });

    document.getElementById('btn-signout').addEventListener('click', async () => {
      await this.auth.signOut();
      this.renderHUD();
      document.getElementById('modal-auth').classList.add('hidden');
    });

    // Pro Tier Demo Toggle
    document.getElementById('btn-toggle-pro').addEventListener('click', () => {
      const isPro = this.auth.toggleProTier();
      document.getElementById('btn-toggle-pro').textContent = isPro
        ? 'PRO ACTIVE (คลิกเพื่อกลับเป็น FREE)'
        : 'ACTIVATE PRO DEMO (ทดลองใช้ PRO ฟรี)';
      this.renderHUD();
      this.renderLobby();
      document.getElementById('modal-tier').classList.add('hidden');
    });
  }

  openModal(id) {
    this.renderHUD();
    document.getElementById(id).classList.remove('hidden');
  }

  switchScreen(screenName) {
    ['lobby', 'battle', 'gameover'].forEach(s => {
      document.getElementById(`screen-${s}`).classList.add('hidden');
    });
    document.getElementById(`screen-${screenName}`).classList.remove('hidden');
  }

  renderHUD() {
    const st = this.engine.state;
    document.getElementById('hud-streak').textContent = `${st.streak}x`;
    document.getElementById('hud-hp').textContent = `${st.hp}%`;
    document.getElementById('hud-elo').textContent = st.elo;
    document.getElementById('hud-xp').textContent = st.xp;

    // Health color
    const hpEl = document.getElementById('hud-hp');
    hpEl.className = st.hp > 50
      ? 'font-doom text-xs text-emerald-400'
      : st.hp > 25
        ? 'font-doom text-xs text-amber-400'
        : 'font-doom text-xs text-red-500';

    // Doomguy SVG expression based on HP & streak
    this.renderDoomguyAvatar(st.hp, st.streak);

    // Tier Badge
    const tierBadge = document.getElementById('tier-badge-text');
    const tierBtn = document.getElementById('btn-tier-modal');
    if (this.auth.isPro) {
      tierBadge.textContent = '🔥 PRO';
      tierBtn.className = 'px-2 py-1 text-[10px] font-bold uppercase tracking-wider rounded border border-amber-400 bg-amber-950/70 text-amber-300';
    } else {
      tierBadge.textContent = 'FREE TIER';
      tierBtn.className = 'px-2 py-1 text-[10px] font-bold uppercase tracking-wider rounded border border-zinc-600 bg-zinc-800 text-zinc-200';
    }

    // Auth Header Button & Modal State
    const authDot = document.getElementById('auth-status-dot');
    const authLabel = document.getElementById('auth-btn-label');
    if (this.auth.user) {
      authDot.className = 'w-2 h-2 rounded-full bg-emerald-400';
      authLabel.textContent = 'SYNCED';
      document.getElementById('auth-logged-out-view').classList.add('hidden');
      document.getElementById('auth-logged-in-view').classList.remove('hidden');
      document.getElementById('user-display-name').textContent = this.auth.user.name;
      document.getElementById('user-display-email').textContent = this.auth.user.email;
      document.getElementById('user-avatar-initials').textContent = this.auth.user.avatar;
    } else {
      authDot.className = 'w-2 h-2 rounded-full bg-zinc-500';
      authLabel.textContent = 'SIGN IN';
      document.getElementById('auth-logged-out-view').classList.remove('hidden');
      document.getElementById('auth-logged-in-view').classList.add('hidden');
    }
  }

  renderDoomguyAvatar(hp, streak) {
    const eyeColor = streak >= 3 ? '#ff2a2a' : '#f8fafc';
    const bloodOpacity = hp < 60 ? 0.85 : 0;
    const mouthPath = hp <= 25
      ? 'M 14 31 Q 22 26 30 31'
      : streak >= 2
        ? 'M 13 28 L 31 28 L 28 33 L 16 33 Z'
        : 'M 15 30 L 29 30';

    document.getElementById('doomguy-frame').innerHTML = `
      <svg viewBox="0 0 44 44" class="w-10 h-10">
        <!-- Hair -->
        <rect x="10" y="4" width="24" height="8" fill="#5c3a21"/>
        <!-- Face -->
        <rect x="11" y="10" width="22" height="26" rx="2" fill="#e0a986"/>
        <!-- Brow -->
        <path d="M 13 16 L 20 18 M 31 16 L 24 18" stroke="#3b2314" stroke-width="2.2"/>
        <!-- Eyes -->
        <rect x="14" y="19" width="5" height="3" fill="${eyeColor}"/>
        <rect x="25" y="19" width="5" height="3" fill="${eyeColor}"/>
        <!-- Nose -->
        <rect x="20" y="21" width="4" height="5" fill="#c48864"/>
        <!-- Blood splatter when hurt -->
        <circle cx="15" cy="27" r="2.2" fill="#dc2626" opacity="${bloodOpacity}"/>
        <rect x="27" y="25" width="2.5" height="5" fill="#dc2626" opacity="${bloodOpacity}"/>
        <!-- Mouth -->
        <path d="${mouthPath}" stroke="#27150c" stroke-width="2" fill="${streak >= 2 ? '#ffffff' : 'none'}"/>
      </svg>
    `;
  }

  renderLobby() {
    const st = this.engine.state;
    document.getElementById('lobby-elo').textContent = st.elo;
    document.getElementById('lobby-rank').textContent = this.engine.getRankTitle().split(' ')[0];

    const quotaText = this.auth.isPro
      ? '∞ UNLIMITED'
      : `${Math.max(0, this.auth.FREE_DAILY_LIMIT - this.auth.dailySolved)}/${this.auth.FREE_DAILY_LIMIT}`;
    document.getElementById('lobby-quota').textContent = quotaText;

    const acc = st.totalAnswered > 0
      ? Math.round((st.totalCorrect / st.totalAnswered) * 100)
      : 0;
    document.getElementById('lobby-accuracy').textContent = `ACC: ${acc}%`;

    const topicsEl = document.getElementById('topic-bars');
    topicsEl.innerHTML = Object.entries(st.topicMastery).map(([topic, val]) => {
      const pct = Math.min(100, Math.round(((val - 100) / 900) * 100));
      return `
        <div>
          <div class="flex justify-between text-[10px] mb-0.5">
            <span class="text-zinc-300 font-semibold">${topic}</span>
            <span class="font-mono-tech text-amber-400">Elo ${val}</span>
          </div>
          <div class="w-full h-1.5 bg-zinc-900 rounded-full overflow-hidden">
            <div class="h-full bg-gradient-to-r from-red-600 to-amber-500" style="width: ${pct}%"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  startRound() {
    // Check Free Tier Daily Limit
    if (!this.auth.canPlayNextQuestion()) {
      this.openModal('modal-tier');
      return;
    }

    if (this.engine.state.hp <= 0) {
      this.showGameOver();
      return;
    }

    this.isQuestionLocked = false;
    this.clearDangerEffects();
    document.getElementById('feedback-box').classList.add('hidden');
    this.switchScreen('battle');

    this.currentQuestion = this.engine.selectNextQuestion(this.auth.isPro, this.mode);
    const q = this.currentQuestion;

    // Populate Question Card
    document.getElementById('q-topic-badge').textContent = q.topic;
    document.getElementById('q-diff-badge').textContent = `LVL ${q.difficulty}`;
    document.getElementById('q-id-label').textContent = `TARGET #${q.id}`;

    const delta = q.difficulty - this.engine.state.elo;
    document.getElementById('q-target-delta').textContent = delta >= 0
      ? `ZPD +${delta} ELO`
      : `REVIEW ${delta} ELO`;

    document.getElementById('q-text-th').textContent = q.question_th;
    document.getElementById('q-text-en').textContent = q.question_en || '';
    document.getElementById('battle-streak-badge').textContent = `STREAK: ${this.engine.state.streak}x`;

    // Render 4 Multiple Choice Buttons
    const labels = ['A', 'B', 'C', 'D'];
    const choicesEl = document.getElementById('choices-container');
    choicesEl.innerHTML = q.choices.map((choiceText, idx) => `
      <button data-idx="${idx}" class="choice-btn doom-btn w-full p-3 rounded text-left flex items-center gap-3 cursor-pointer">
        <span class="w-6 h-6 rounded-sm bg-zinc-900 border border-zinc-600 flex items-center justify-center font-doom text-[10px] text-amber-400 shrink-0">
          ${labels[idx]}
        </span>
        <span class="text-sm font-bold text-zinc-100">${choiceText}</span>
      </button>
    `).join('');

    document.querySelectorAll('.choice-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (this.isQuestionLocked) return;
        this.handleAnswer(Number(btn.dataset.idx));
      });
    });

    this.startTimer();
  }

  startTimer() {
    this.stopTimer();
    this.timeLeft = 60.0;
    this.lastHeartbeatSec = 60;
    this.updateTimerUI();

    const startTimestamp = performance.now();
    this.timerInterval = setInterval(() => {
      const elapsed = (performance.now() - startTimestamp) / 1000;
      this.timeLeft = Math.max(0, 60.0 - elapsed);
      this.updateTimerUI();

      // Visual & Audio Low-Time Escalation (< 15s warning, < 5s critical)
      const chassis = document.getElementById('mobile-chassis');
      const vignette = document.getElementById('danger-vignette');
      const wholeSec = Math.ceil(this.timeLeft);

      if (this.timeLeft <= 15 && this.timeLeft > 5) {
        vignette.classList.add('vignette-warn');
        vignette.classList.remove('vignette-critical');
        if (wholeSec < this.lastHeartbeatSec) {
          this.audio.playHeartbeat(false);
          this.lastHeartbeatSec = wholeSec;
        }
      } else if (this.timeLeft <= 5 && this.timeLeft > 0) {
        vignette.classList.remove('vignette-warn');
        vignette.classList.add('vignette-critical');
        chassis.classList.add('shake-panic');
        if (wholeSec < this.lastHeartbeatSec) {
          this.audio.playHeartbeat(true);
          this.lastHeartbeatSec = wholeSec;
        }
      }

      if (this.timeLeft <= 0) {
        this.stopTimer();
        this.handleAnswer(-1); // Timeout
      }
    }, 50);
  }

  stopTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  clearDangerEffects() {
    document.getElementById('danger-vignette').classList.remove('vignette-warn', 'vignette-critical');
    document.getElementById('mobile-chassis').classList.remove('shake-panic', 'shake-hit');
  }

  updateTimerUI() {
    const pct = (this.timeLeft / 60) * 100;
    const bar = document.getElementById('timer-bar');
    const digits = document.getElementById('timer-digits');

    bar.style.width = `${pct}%`;
    digits.textContent = this.timeLeft.toFixed(1);

    if (this.timeLeft > 25) {
      bar.className = 'h-full bg-gradient-to-r from-emerald-500 to-lime-400';
      digits.className = 'font-doom text-sm text-emerald-400';
    } else if (this.timeLeft > 15) {
      bar.className = 'h-full bg-gradient-to-r from-amber-500 to-yellow-400';
      digits.className = 'font-doom text-sm text-amber-400';
    } else {
      bar.className = 'h-full bg-gradient-to-r from-red-600 to-orange-500';
      digits.className = 'font-doom text-sm text-red-500';
    }
  }

  handleAnswer(selectedIndex) {
    this.isQuestionLocked = true;
    this.stopTimer();
    this.clearDangerEffects();
    this.auth.incrementDailyCount();

    const q = this.currentQuestion;
    const isCorrect = selectedIndex === q.answer_index;
    const result = this.engine.recordOutcome(q, isCorrect, this.timeLeft, this.mode);

    // Highlight buttons
    document.querySelectorAll('.choice-btn').forEach(btn => {
      btn.disabled = true;
      const idx = Number(btn.dataset.idx);
      if (idx === q.answer_index) {
        btn.classList.add('!border-emerald-400', '!bg-emerald-950/80');
      } else if (idx === selectedIndex && !isCorrect) {
        btn.classList.add('!border-red-500', '!bg-red-950/80');
      }
    });

    // Audio & Screen Shake
    if (isCorrect) {
      this.audio.playShotgunHit();
    } else {
      this.audio.playDamage();
      const chassis = document.getElementById('mobile-chassis');
      chassis.classList.add('shake-hit');
      setTimeout(() => chassis.classList.remove('shake-hit'), 400);
    }

    this.renderHUD();
    this.auth.syncProgressToCloud(this.engine.state);

    // Show Feedback Drawer
    const fbBox = document.getElementById('feedback-box');
    const fbTitle = document.getElementById('feedback-title');
    const fbDelta = document.getElementById('feedback-delta');
    const fbExp = document.getElementById('feedback-explanation');

    fbBox.classList.remove('hidden');
    if (isCorrect) {
      fbBox.className = 'doom-panel p-3 rounded-md border-l-4 border-emerald-400';
      fbTitle.textContent = this.timeLeft > 40 ? 'GODLIKE SPEED KILL!' : 'TARGET ELIMINATED!';
      fbTitle.className = 'font-doom text-[11px] text-emerald-400';
      fbDelta.textContent = `+${result.eloDelta} ELO | +${result.xpDelta} XP`;
    } else {
      fbBox.className = 'doom-panel p-3 rounded-md border-l-4 border-red-500';
      fbTitle.textContent = selectedIndex === -1 ? 'TIME EXPIRED! (-25 HP)' : 'DIRECT HIT TAKEN! (-25 HP)';
      fbTitle.className = 'font-doom text-[11px] text-red-500';
      fbDelta.textContent = `${result.eloDelta} ELO | 0 XP`;
    }

    fbExp.textContent = `เฉลย: ${q.explanation_th}`;

    // Check if player died
    if (this.engine.state.hp <= 0) {
      document.getElementById('btn-next-question').textContent = 'VIEW DAMAGE REPORT ▶';
      document.getElementById('btn-next-question').onclick = () => this.showGameOver();
    } else {
      document.getElementById('btn-next-question').textContent = 'NEXT TARGET (ลุยข้อต่อไป) ▶';
      document.getElementById('btn-next-question').onclick = () => this.startRound();
    }
  }

  showGameOver() {
    this.switchScreen('gameover');
    document.getElementById('go-elo').textContent = this.engine.state.elo;
    document.getElementById('go-xp').textContent = this.engine.state.xp;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.mathDoomApp = new MathDoomApp();
});
