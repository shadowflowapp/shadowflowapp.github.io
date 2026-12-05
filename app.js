/**
 * MATH DOOM // 60 วิ พิชิตคณิต
 * ระบบปรับระดับความยากอัตโนมัติ (ZPD + ความรู้สะสม) นับถอยหลัง 60 วินาที
 * รองรับ Supabase Auth Template และแพ็กเกจแบบตลอดชีพ (ติดต่อชำระผ่าน QR พร้อมเพย์)
 */

const SUPABASE_CONFIG = {
  URL: 'https://YOUR_PROJECT_ID.supabase.co',
  ANON_KEY: 'YOUR_PUBLIC_ANON_KEY',
  USE_LIVE_SUPABASE: false
};

const DEV_PAYMENT_CONTACT = {
  lineId: '@mathdoom.dev',
  promptPayId: '08X-XXX-XXXX',
  lifetimePriceThb: 299
};

class AuthAndTierService {
  constructor() {
    this.supabase = null;
    this.user = null;
    this.isLifetime = false;
    this.dailySolved = 0;
    this.FREE_DAILY_LIMIT = 10;

    if (SUPABASE_CONFIG.USE_LIVE_SUPABASE && window.supabase) {
      this.supabase = window.supabase.createClient(SUPABASE_CONFIG.URL, SUPABASE_CONFIG.ANON_KEY);
    }
    this.loadSession();
  }

  loadSession() {
    const savedUser = localStorage.getItem('math_doom_user');
    const savedLifetime = localStorage.getItem('math_doom_lifetime');
    const savedQuota = localStorage.getItem('math_doom_daily_quota');
    const today = new Date().toDateString();

    if (savedUser) this.user = JSON.parse(savedUser);
    if (savedLifetime === 'true') this.isLifetime = true;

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
    if (this.supabase) {
      const { data, error } = await this.supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin }
      });
      if (error) console.error('Supabase Auth Error:', error.message);
      return data;
    }

    this.user = {
      id: 'usr_thai_01',
      name: 'ผู้เล่นคณิตศาสตร์',
      email: 'student.th@gmail.com',
      avatar: 'มธ'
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

  toggleLifetimeTier() {
    this.isLifetime = !this.isLifetime;
    localStorage.setItem('math_doom_lifetime', String(this.isLifetime));
    return this.isLifetime;
  }

  canPlayNextQuestion() {
    if (this.isLifetime) return true;
    return this.dailySolved < this.FREE_DAILY_LIMIT;
  }

  incrementDailyCount() {
    this.dailySolved++;
    this.saveQuota();
  }

  async syncProgressToCloud(stats) {
    if (!this.supabase || !this.user) return;
    await this.supabase.from('profiles').upsert({
      id: this.user.id,
      elo: stats.elo,
      xp: stats.xp,
      is_lifetime: this.isLifetime,
      topic_mastery: stats.topicMastery,
      updated_at: new Date().toISOString()
    });
  }
}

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

  playTone(freq, type, duration, gainVal = 0.14, slideTo = null) {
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

  playCorrect() {
    this.playTone(190, 'sawtooth', 0.14, 0.2, 50);
    setTimeout(() => this.playTone(587.33, 'square', 0.14, 0.12), 65);
  }

  playWrong() {
    this.playTone(115, 'sawtooth', 0.3, 0.22, 42);
  }

  playHeartbeat(critical = false) {
    this.playTone(critical ? 76 : 58, 'sine', 0.11, critical ? 0.25 : 0.16, 34);
  }
}

class AdaptiveMathEngine {
  constructor(questions) {
    this.questions = questions;
    this.seenIds = new Set();
    this.state = this.loadState();
  }

  loadState() {
    const raw = localStorage.getItem('math_doom_state_th');
    if (raw) return JSON.parse(raw);
    return {
      elo: 250,
      xp: 0,
      hp: 100,
      streak: 0,
      totalAnswered: 0,
      totalCorrect: 0,
      topicMastery: {
        'เลขคณิต': 250,
        'พีชคณิต': 250,
        'เรขาคณิต': 250,
        'ความน่าจะเป็น': 250,
        'ฟังก์ชัน': 250,
        'แคลคูลัส': 250
      }
    };
  }

  saveState() {
    localStorage.setItem('math_doom_state_th', JSON.stringify(this.state));
  }

  getRankTitle() {
    const e = this.state.elo;
    if (e < 250) return 'พลทหาร';
    if (e < 400) return 'จ่าสิบตรี';
    if (e < 580) return 'จ่าสิบเอก';
    if (e < 780) return 'ผู้กอง';
    return 'จอมยุทธ์เลข';
  }

  selectNextQuestion(isLifetime) {
    const pool = this.questions.filter(q => isLifetime || !q.pro_only);
    let unseen = pool.filter(q => !this.seenIds.has(q.id));
    if (unseen.length === 0) {
      this.seenIds.clear();
      unseen = pool;
    }

    // คัดโจทย์ที่ยากกว่าระดับปัจจุบันเล็กน้อย (+35) เพื่อผลักดันทักษะแบบต่อเนื่อง
    const targetElo = this.state.elo + 35;

    const scored = unseen.map(q => {
      const dist = Math.abs(q.difficulty - targetElo);
      const harderBonus = q.difficulty >= this.state.elo ? -15 : 20;
      const prereqSkill = q.prereq ? (this.state.topicMastery[q.prereq] || 250) : 999;
      const prereqPenalty = prereqSkill < (q.difficulty - 120) ? 120 : 0;

      return {
        question: q,
        score: dist + harderBonus + prereqPenalty + (Math.random() * 25)
      };
    });

    scored.sort((a, b) => a.score - b.score);
    const chosen = scored[0].question;
    this.seenIds.add(chosen.id);
    return chosen;
  }

  recordOutcome(question, isCorrect, timeLeftSec) {
    this.state.totalAnswered++;
    const expected = 1 / (1 + Math.pow(10, (question.difficulty - this.state.elo) / 400));
    const kFactor = 36;

    if (isCorrect) {
      this.state.totalCorrect++;
      this.state.streak++;

      const speedMult = 1 + (timeLeftSec / 60) * 0.4;
      const eloGain = Math.max(12, Math.round(kFactor * (1 - expected) * speedMult));
      const xpGain = Math.round(50 + timeLeftSec * 2 + this.state.streak * 10);

      this.state.elo = Math.min(1200, this.state.elo + eloGain);
      this.state.xp += xpGain;
      this.state.hp = Math.min(100, this.state.hp + 5);

      const currTopic = this.state.topicMastery[question.topic] || 250;
      this.state.topicMastery[question.topic] = Math.min(1200, currTopic + eloGain);

      this.saveState();
      return { eloDelta: eloGain, xpDelta: xpGain };
    } else {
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

class MathDoomApp {
  constructor() {
    this.auth = new AuthAndTierService();
    this.audio = new DoomAudioEngine();
    this.engine = null;

    this.currentQuestion = null;
    this.timerInterval = null;
    this.timeLeft = 60.0;
    this.lastHeartbeatSec = 60;
    this.isQuestionLocked = false;

    this.init();
  }

  async init() {
    document.getElementById('dev-contact-line').textContent = DEV_PAYMENT_CONTACT.lineId;
    document.getElementById('dev-promptpay-id').textContent = DEV_PAYMENT_CONTACT.promptPayId;

    const questions = await this.loadDatabase();
    this.engine = new AdaptiveMathEngine(questions);
    document.getElementById('db-count-badge').textContent = `${questions.length} ข้อ`;

    this.bindEvents();
    this.renderHUD();
    this.renderLobby();
  }

  async loadDatabase() {
    try {
      const res = await fetch('db.jsonl');
      if (!res.ok) throw new Error('โหลด db.jsonl ไม่สำเร็จ');
      const text = await res.text();
      return text
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => JSON.parse(line));
    } catch (err) {
      console.warn('ใช้ข้อมูลสำรอง:', err);
      return [
        {
          id: 'Q001',
          topic: 'เลขคณิต',
          prereq: null,
          difficulty: 120,
          pro_only: false,
          question_th: 'ซื้อน้ำดื่ม 3 ขวด ราคาขวดละ 14 บาท จ่ายธนบัตร 100 บาท จะได้รับเงินทอนกี่บาท?',
          choices: ['42 บาท', '58 บาท', '62 บาท', '68 บาท'],
          answer_index: 1
        }
      ];
    }
  }

  bindEvents() {
    document.getElementById('btn-start-battle').addEventListener('click', () => {
      this.audio.init();
      this.startRound();
    });

    document.getElementById('btn-quit-battle').addEventListener('click', () => {
      this.stopTimer();
      this.clearDangerEffects();
      this.switchScreen('lobby');
      this.renderLobby();
    });

    document.getElementById('btn-respawn').addEventListener('click', () => {
      this.engine.respawn();
      this.renderHUD();
      this.startRound();
    });

    document.getElementById('btn-sound-toggle').addEventListener('click', (e) => {
      this.audio.enabled = !this.audio.enabled;
      e.target.textContent = `เสียง: ${this.audio.enabled ? 'เปิด' : 'ปิด'}`;
    });

    document.getElementById('btn-auth-modal').addEventListener('click', () => this.openModal('modal-auth'));
    document.getElementById('btn-tier-modal').addEventListener('click', () => this.openModal('modal-tier'));

    document.querySelectorAll('.close-modal').forEach(btn => {
      btn.addEventListener('click', () => {
        document.getElementById('modal-auth').classList.add('hidden');
        document.getElementById('modal-tier').classList.add('hidden');
      });
    });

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

    document.getElementById('btn-toggle-pro').addEventListener('click', () => {
      this.auth.toggleLifetimeTier();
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
    document.getElementById('hud-streak').textContent = `${st.streak}`;
    document.getElementById('hud-hp').textContent = `${st.hp}%`;
    document.getElementById('hud-elo').textContent = st.elo;
    document.getElementById('hud-xp').textContent = st.xp;

    const hpEl = document.getElementById('hud-hp');
    hpEl.className = st.hp > 50
      ? 'font-doom text-[11px] text-emerald-400'
      : st.hp > 25
        ? 'font-doom text-[11px] text-amber-400'
        : 'font-doom text-[11px] text-red-500';

    this.renderDoomguyAvatar(st.hp, st.streak);

    const tierBadge = document.getElementById('tier-badge-text');
    const tierBtn = document.getElementById('btn-tier-modal');
    if (this.auth.isLifetime) {
      tierBadge.textContent = 'ตลอดชีพ';
      tierBtn.className = 'px-2.5 py-1 text-[11px] font-semibold rounded border border-amber-400 bg-amber-950/60 text-amber-300 cursor-pointer';
    } else {
      tierBadge.textContent = 'ฟรี';
      tierBtn.className = 'px-2.5 py-1 text-[11px] font-semibold rounded border border-zinc-700 bg-zinc-800/90 text-zinc-200 cursor-pointer';
    }

    const authDot = document.getElementById('auth-status-dot');
    const authLabel = document.getElementById('auth-btn-label');
    if (this.auth.user) {
      authDot.className = 'w-2 h-2 rounded-full bg-emerald-400';
      authLabel.textContent = this.auth.user.name;
      document.getElementById('auth-logged-out-view').classList.add('hidden');
      document.getElementById('auth-logged-in-view').classList.remove('hidden');
      document.getElementById('user-display-name').textContent = this.auth.user.name;
      document.getElementById('user-display-email').textContent = this.auth.user.email;
      document.getElementById('user-avatar-initials').textContent = this.auth.user.avatar;
    } else {
      authDot.className = 'w-2 h-2 rounded-full bg-zinc-500';
      authLabel.textContent = 'เข้าสู่ระบบ';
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
      <svg viewBox="0 0 44 44" class="w-9 h-9">
        <rect x="10" y="4" width="24" height="8" fill="#5c3a21"/>
        <rect x="11" y="10" width="22" height="26" rx="2" fill="#e0a986"/>
        <path d="M 13 16 L 20 18 M 31 16 L 24 18" stroke="#3b2314" stroke-width="2.2"/>
        <rect x="14" y="19" width="5" height="3" fill="${eyeColor}"/>
        <rect x="25" y="19" width="5" height="3" fill="${eyeColor}"/>
        <rect x="20" y="21" width="4" height="5" fill="#c48864"/>
        <circle cx="15" cy="27" r="2.2" fill="#dc2626" opacity="${bloodOpacity}"/>
        <rect x="27" y="25" width="2.5" height="5" fill="#dc2626" opacity="${bloodOpacity}"/>
        <path d="${mouthPath}" stroke="#27150c" stroke-width="2" fill="${streak >= 2 ? '#ffffff' : 'none'}"/>
      </svg>
    `;
  }

  renderLobby() {
    const st = this.engine.state;
    document.getElementById('lobby-elo').textContent = st.elo;
    document.getElementById('lobby-rank').textContent = this.engine.getRankTitle();

    const quotaText = this.auth.isLifetime
      ? 'ไม่จำกัด'
      : `${Math.max(0, this.auth.FREE_DAILY_LIMIT - this.auth.dailySolved)}/${this.auth.FREE_DAILY_LIMIT}`;
    document.getElementById('lobby-quota').textContent = quotaText;

    const acc = st.totalAnswered > 0
      ? Math.round((st.totalCorrect / st.totalAnswered) * 100)
      : 0;
    document.getElementById('lobby-accuracy').textContent = `แม่นยำ ${acc}%`;

    const topicsEl = document.getElementById('topic-bars');
    topicsEl.innerHTML = Object.entries(st.topicMastery).map(([topic, val]) => {
      const pct = Math.min(100, Math.max(5, Math.round(((val - 100) / 900) * 100)));
      return `
        <div>
          <div class="flex justify-between text-xs mb-1">
            <span class="text-zinc-300">${topic}</span>
            <span class="font-num text-amber-400">${val}</span>
          </div>
          <div class="w-full h-1.5 bg-zinc-900 rounded-full overflow-hidden">
            <div class="h-full bg-gradient-to-r from-red-600 to-amber-500" style="width: ${pct}%"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  startRound() {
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

    this.currentQuestion = this.engine.selectNextQuestion(this.auth.isLifetime);
    const q = this.currentQuestion;

    document.getElementById('q-topic-badge').textContent = q.topic;
    document.getElementById('q-diff-badge').textContent = `ระดับ ${q.difficulty}`;
    document.getElementById('q-id-label').textContent = `#${q.id}`;

    const delta = q.difficulty - this.engine.state.elo;
    document.getElementById('q-target-delta').textContent = delta >= 0 ? `+${delta}` : `${delta}`;

    document.getElementById('q-text-th').textContent = q.question_th;
    document.getElementById('battle-streak-badge').textContent = `ต่อเนื่อง ${this.engine.state.streak}`;

    const labels = ['ก', 'ข', 'ค', 'ง'];
    const choicesEl = document.getElementById('choices-container');
    choicesEl.innerHTML = q.choices.map((choiceText, idx) => `
      <button data-idx="${idx}" class="choice-btn w-full p-3 rounded-lg text-left flex items-center gap-3 cursor-pointer">
        <span class="w-6 h-6 rounded bg-zinc-900 border border-zinc-700 flex items-center justify-center text-xs font-bold text-amber-400 shrink-0">
          ${labels[idx]}
        </span>
        <span class="text-sm font-medium text-zinc-100">${choiceText}</span>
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
        this.handleAnswer(-1);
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
      bar.className = 'h-full bg-emerald-500';
      digits.className = 'font-doom text-xs text-emerald-400';
    } else if (this.timeLeft > 15) {
      bar.className = 'h-full bg-amber-400';
      digits.className = 'font-doom text-xs text-amber-400';
    } else {
      bar.className = 'h-full bg-red-500';
      digits.className = 'font-doom text-xs text-red-500';
    }
  }

  handleAnswer(selectedIndex) {
    this.isQuestionLocked = true;
    this.stopTimer();
    this.clearDangerEffects();
    this.auth.incrementDailyCount();

    const q = this.currentQuestion;
    const isCorrect = selectedIndex === q.answer_index;
    const result = this.engine.recordOutcome(q, isCorrect, this.timeLeft);

    document.querySelectorAll('.choice-btn').forEach(btn => {
      btn.disabled = true;
      const idx = Number(btn.dataset.idx);
      if (idx === q.answer_index) {
        btn.classList.add('!border-emerald-400', '!bg-emerald-950/60');
      } else if (idx === selectedIndex && !isCorrect) {
        btn.classList.add('!border-red-500', '!bg-red-950/60');
      }
    });

    if (isCorrect) {
      this.audio.playCorrect();
    } else {
      this.audio.playWrong();
      const chassis = document.getElementById('mobile-chassis');
      chassis.classList.add('shake-hit');
      setTimeout(() => chassis.classList.remove('shake-hit'), 350);
    }

    this.renderHUD();
    this.auth.syncProgressToCloud(this.engine.state);

    const fbBox = document.getElementById('feedback-box');
    const fbTitle = document.getElementById('feedback-title');
    const fbDelta = document.getElementById('feedback-delta');
    const nextBtn = document.getElementById('btn-next-question');

    fbBox.classList.remove('hidden');
    if (isCorrect) {
      fbBox.className = 'surface-card p-3 rounded-lg border-l-4 border-emerald-400';
      fbTitle.textContent = 'ถูกต้อง';
      fbTitle.className = 'text-xs font-bold text-emerald-400';
      fbDelta.textContent = `+${result.eloDelta} | +${result.xpDelta} XP`;
    } else {
      fbBox.className = 'surface-card p-3 rounded-lg border-l-4 border-red-500';
      fbTitle.textContent = selectedIndex === -1 ? 'หมดเวลา (-25 HP)' : 'ผิดพลาด (-25 HP)';
      fbTitle.className = 'text-xs font-bold text-red-500';
      fbDelta.textContent = `${result.eloDelta} | +0 XP`;
    }

    if (this.engine.state.hp <= 0) {
      nextBtn.textContent = 'ดูสรุปผล';
      nextBtn.onclick = () => this.showGameOver();
    } else {
      nextBtn.textContent = 'ข้อถัดไป';
      nextBtn.onclick = () => this.startRound();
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
