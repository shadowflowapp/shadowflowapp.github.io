// ==========================================
// 1. SUPABASE CONFIGURATION (MVP SCAFFOLD)
// ==========================================
const SUPABASE_URL = 'https://YOUR_PROJECT_ID.supabase.co';
const SUPABASE_ANON_KEY = 'YOUR_SUPABASE_ANON_KEY';
const isSupabaseConfigured = !SUPABASE_URL.includes('YOUR_PROJECT_ID');

const supabaseClient = isSupabaseConfigured
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

// ==========================================
// 2. STATE & STORAGE
// ==========================================
const FREE_DAILY_LIMIT = 20;

const state = {
  items: [], // Array of { en, th, distractor }
  currentItem: null,
  isReviewItem: false,
  correctIndex: 0,
  isLocked: false,
  user: null,
  progress: {
    learned: [],      // Array of `en` strings answered correctly
    reviewQueue: [],  // Array of `en` strings missed and waiting for reinforcement
    tier: 'free',     // 'free' | 'pro'
    dailyCount: 0,
    lastActiveDate: new Date().toISOString().split('T')[0]
  }
};

// ==========================================
// 3. INIT & JSONL PARSER
// ==========================================
async function init() {
  loadLocalProgress();
  await loadDatabase('db.jsonl');
  initSpeechSynthesis();
  bindEvents();
  await checkAuthSession();
  renderHeader();
  nextQuestion();
}

async function loadDatabase(url) {
  try {
    const res = await fetch(url);
    const rawText = await res.text();
    state.items = rawText
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => JSON.parse(line))
      .filter(entry => entry && entry.en && entry.th && entry.distractor);
  } catch (err) {
    console.error('Error loading db.jsonl:', err);
  }
}

// ==========================================
// 4. RANDOM + REINFORCEMENT SELECTION
// ==========================================
function pickRandomFrom(list, excludeEn = null) {
  const pool = excludeEn ? list.filter(item => item.en !== excludeEn) : list;
  const targetPool = pool.length > 0 ? pool : list;
  const idx = Math.floor(Math.random() * targetPool.length);
  return targetPool[idx];
}

function selectNextItem() {
  if (state.items.length === 0) return null;

  const currentEn = state.currentItem ? state.currentItem.en : null;

  // Reinforce missed words: ~40% chance to pull from reviewQueue when items are queued
  if (state.progress.reviewQueue.length > 0 && (Math.random() < 0.4 || state.progress.learned.length >= state.items.length)) {
    const queueSet = new Set(state.progress.reviewQueue);
    const reviewCandidates = state.items.filter(item => queueSet.has(item.en));
    if (reviewCandidates.length > 0) {
      state.isReviewItem = true;
      return pickRandomFrom(reviewCandidates, currentEn);
    }
  }

  // Otherwise pick randomly from unlearned items first
  const learnedSet = new Set(state.progress.learned);
  const unlearned = state.items.filter(item => !learnedSet.has(item.en));

  state.isReviewItem = false;
  if (unlearned.length > 0) {
    return pickRandomFrom(unlearned, currentEn);
  }

  // All items learned: replay randomly across full database
  return pickRandomFrom(state.items, currentEn);
}

function recordResult(item, isCorrect) {
  const enKey = item.en;
  const learnedSet = new Set(state.progress.learned);

  if (isCorrect) {
    if (!learnedSet.has(enKey)) {
      state.progress.learned.push(enKey);
    }
    // Remove from reviewQueue once answered correctly
    state.progress.reviewQueue = state.progress.reviewQueue.filter(w => w !== enKey);
  } else {
    // Add to reviewQueue to reinforce later
    if (!state.progress.reviewQueue.includes(enKey)) {
      state.progress.reviewQueue.push(enKey);
    }
  }

  state.progress.dailyCount += 1;
  saveProgress();
}

// ==========================================
// 5. AMERICAN ENGLISH MALE VOICE
// ==========================================
let preferredMaleVoice = null;

function initSpeechSynthesis() {
  if (!('speechSynthesis' in window)) return;

  const chooseVoice = () => {
    const voices = window.speechSynthesis.getVoices();
    const enUsVoices = voices.filter(v => v.lang === 'en-US' || v.lang === 'en_US');
    const maleNames = ['Guy', 'Andrew', 'Christopher', 'David', 'Matthew', 'Alex', 'Fred', 'Aaron', 'Male'];

    preferredMaleVoice =
      enUsVoices.find(v => maleNames.some(name => v.name.toLowerCase().includes(name.toLowerCase()))) ||
      enUsVoices[0] ||
      null;
  };

  chooseVoice();
  window.speechSynthesis.onvoiceschanged = chooseVoice;
}

function speakEnglish(text) {
  if (!('speechSynthesis' in window) || !text) return;
  window.speechSynthesis.cancel();

  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'en-US';
  if (preferredMaleVoice) utter.voice = preferredMaleVoice;
  utter.rate = 0.95;
  utter.pitch = 0.92;

  window.speechSynthesis.speak(utter);
}

// ==========================================
// 6. UI RENDERING
// ==========================================
function nextQuestion() {
  if (state.progress.tier === 'free' && state.progress.dailyCount >= FREE_DAILY_LIMIT) {
    document.getElementById('upgrade-modal').classList.remove('hidden');
    return;
  }

  const item = selectNextItem();
  if (!item) {
    document.getElementById('english-prompt').textContent = 'No entries found in db.jsonl';
    return;
  }

  state.isLocked = false;
  state.currentItem = item;
  state.correctIndex = Math.random() < 0.5 ? 0 : 1;

  const choices = state.correctIndex === 0
    ? [item.th, item.distractor]
    : [item.distractor, item.th];

  document.getElementById('english-prompt').textContent = item.en;
  document.getElementById('queue-status').textContent = state.isReviewItem
    ? `Mode: Reinforcement (${state.progress.reviewQueue.length} due)`
    : `Mode: Random (${state.progress.reviewQueue.length} in review)`;

  [0, 1].forEach(idx => {
    const btn = document.getElementById(`option-${idx}`);
    btn.textContent = choices[idx];
    btn.className = 'option-btn w-full py-4 px-5 rounded-xl bg-[#1e232c] border border-[#2e3544] text-slate-100 font-semibold text-lg hover:border-indigo-400/60 active:scale-[0.99] transition';
  });

  renderHeader();
}

function handleAnswer(selectedIdx) {
  if (state.isLocked || !state.currentItem) return;
  state.isLocked = true;

  const isCorrect = selectedIdx === state.correctIndex;
  const selectedBtn = document.getElementById(`option-${selectedIdx}`);
  const correctBtn = document.getElementById(`option-${state.correctIndex}`);

  if (isCorrect) {
    selectedBtn.className = 'option-btn w-full py-4 px-5 rounded-xl bg-emerald-950/70 border border-emerald-500/70 text-emerald-200 font-semibold text-lg transition';
  } else {
    selectedBtn.className = 'option-btn w-full py-4 px-5 rounded-xl bg-rose-950/70 border border-rose-500/70 text-rose-200 font-semibold text-lg shake transition';
    correctBtn.className = 'option-btn w-full py-4 px-5 rounded-xl bg-emerald-950/70 border border-emerald-500/70 text-emerald-200 font-semibold text-lg transition';
  }

  speakEnglish(state.currentItem.en);
  recordResult(state.currentItem, isCorrect);
  renderHeader();

  setTimeout(nextQuestion, isCorrect ? 850 : 1500);
}

function renderHeader() {
  document.getElementById('learned-count').textContent = state.progress.learned.length;

  const badge = document.getElementById('user-tier-badge');
  badge.textContent = state.progress.tier.toUpperCase();
  if (state.progress.tier === 'pro') {
    badge.className = 'text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/30';
  }

  const quotaEl = document.getElementById('daily-quota-label');
  quotaEl.textContent = state.progress.tier === 'pro'
    ? `Daily: ${state.progress.dailyCount} (Unlimited)`
    : `Daily: ${state.progress.dailyCount} / ${FREE_DAILY_LIMIT}`;
}

// ==========================================
// 7. LOCAL STORAGE & SUPABASE GOOGLE AUTH
// ==========================================
function loadLocalProgress() {
  const saved = localStorage.getItem('lexiflow_th_progress');
  const today = new Date().toISOString().split('T')[0];

  if (saved) {
    const parsed = JSON.parse(saved);
    if (parsed.lastActiveDate !== today) {
      parsed.dailyCount = 0;
      parsed.lastActiveDate = today;
    }
    state.progress = { ...state.progress, ...parsed };
  }
}

async function saveProgress() {
  localStorage.setItem('lexiflow_th_progress', JSON.stringify(state.progress));

  if (supabaseClient && state.user) {
    await supabaseClient.from('user_progress').upsert({
      user_id: state.user.id,
      learned: state.progress.learned,
      review_queue: state.progress.reviewQueue,
      tier: state.progress.tier,
      daily_count: state.progress.dailyCount,
      last_active_date: state.progress.lastActiveDate
    });
  }
}

async function signInWithGoogle() {
  if (!supabaseClient) {
    alert('Add your SUPABASE_URL and SUPABASE_ANON_KEY in app.js first to enable Google Sign-In.');
    return;
  }
  await supabaseClient.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin }
  });
}

async function checkAuthSession() {
  if (!supabaseClient) return;
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session?.user) {
    state.user = session.user;
    document.getElementById('auth-label').textContent = session.user.email.split('@')[0];
  }
}

function bindEvents() {
  document.getElementById('audio-btn').addEventListener('click', () => {
    if (state.currentItem) speakEnglish(state.currentItem.en);
  });

  document.getElementById('option-0').addEventListener('click', () => handleAnswer(0));
  document.getElementById('option-1').addEventListener('click', () => handleAnswer(1));
  document.getElementById('auth-btn').addEventListener('click', signInWithGoogle);

  document.getElementById('upgrade-btn').addEventListener('click', () => {
    state.progress.tier = 'pro';
    saveProgress();
    renderHeader();
    document.getElementById('upgrade-modal').classList.add('hidden');
    nextQuestion();
  });

  document.getElementById('close-modal-btn').addEventListener('click', () => {
    document.getElementById('upgrade-modal').classList.add('hidden');
  });
}

init();
