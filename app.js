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
// 2. APPLICATION STATE & FREEMIUM RULES
// ==========================================
const FREE_DAILY_LIMIT = 20;

const state = {
  items: [],
  currentItem: null,
  correctIndex: 0,
  questionStartTime: 0,
  isLocked: false,
  user: null,
  profile: {
    elo: 1000,
    tier: 'free', // 'free' | 'pro'
    dailyCount: 0,
    lastActiveDate: new Date().toISOString().split('T')[0],
    seenHistory: {} // { itemId: { streak: number, nextReview: timestamp } }
  }
};

// ==========================================
// 3. INITIALIZATION & JSONL LOADER
// ==========================================
async function init() {
  loadLocalProfile();
  await loadDatabase('db.jsonl');
  initSpeechSynthesis();
  bindEvents();
  await checkAuthSession();
  renderHeader();
  nextQuestion();
}

async function loadDatabase(url) {
  try {
    const response = await fetch(url);
    const text = await response.text();
    state.items = text
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
      .map(line => JSON.parse(line));
  } catch (err) {
    console.error('Failed to load JSONL database:', err);
  }
}

// ==========================================
// 4. ADAPTIVE LEARNING ENGINE (ELO + SRS)
// ==========================================
function selectNextItem() {
  const now = Date.now();
  const userElo = state.profile.elo;

  // 1. Filter out items not yet due for Spaced Repetition review
  let candidates = state.items.filter(item => {
    const record = state.profile.seenHistory[item.id];
    if (!record) return true;
    return record.nextReview <= now;
  });

  // Fallback if all items are in cooldown
  if (candidates.length === 0) {
    candidates = [...state.items];
  }

  // 2. Score candidates by Elo proximity + slight randomness for variety
  candidates.sort((a, b) => {
    const diffA = Math.abs(a.elo - userElo) + (Math.random() * 80 - 40);
    const diffB = Math.abs(b.elo - userElo) + (Math.random() * 80 - 40);
    return diffA - diffB;
  });

  // Avoid repeating the exact same item twice in a row
  if (candidates.length > 1 && state.currentItem && candidates[0].id === state.currentItem.id) {
    return candidates[1];
  }
  return candidates[0];
}

function updateAdaptiveStats(item, isCorrect, responseTimeMs) {
  const K = 32; // Elo sensitivity factor
  const expectedScore = 1 / (1 + Math.pow(10, (item.elo - state.profile.elo) / 400));
  
  // Speed bonus: answering under 3.5 seconds boosts confidence
  const speedMultiplier = isCorrect && responseTimeMs < 3500 ? 1.2 : 1.0;
  const actualScore = isCorrect ? 1 : 0;

  const eloDelta = Math.round(K * speedMultiplier * (actualScore - expectedScore));
  state.profile.elo = Math.max(400, state.profile.elo + eloDelta);

  // Update Spaced Repetition schedule
  const prev = state.profile.seenHistory[item.id] || { streak: 0 };
  const newStreak = isCorrect ? prev.streak + 1 : 0;
  // Cooldown: 10s if wrong, otherwise exponential minutes (1m, 4m, 16m...)
  const cooldownMs = isCorrect ? Math.pow(4, newStreak) * 60 * 1000 : 10 * 1000;

  state.profile.seenHistory[item.id] = {
    streak: newStreak,
    nextReview: Date.now() + cooldownMs
  };

  state.profile.dailyCount += 1;
  saveProfile();
}

// ==========================================
// 5. AMERICAN MALE VOICE TTS
// ==========================================
let preferredVoice = null;

function initSpeechSynthesis() {
  if (!('speechSynthesis' in window)) return;

  const pickVoice = () => {
    const voices = window.speechSynthesis.getVoices();
    const usVoices = voices.filter(v => v.lang === 'en-US' || v.lang === 'en_US');

    // Prioritize known US English male voices across Windows, macOS, iOS, and Android
    const maleKeywords = ['Guy', 'Andrew', 'Christopher', 'David', 'Matthew', 'Alex', 'Fred', 'Male'];
    preferredVoice =
      usVoices.find(v => maleKeywords.some(kw => v.name.includes(kw))) ||
      usVoices[0] ||
      null;
  };

  pickVoice();
  window.speechSynthesis.onvoiceschanged = pickVoice;
}

function speakEnglish(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-US';
  if (preferredVoice) utterance.voice = preferredVoice;
  utterance.rate = 0.95; // Slightly clearer pacing for ESL learners
  utterance.pitch = 0.95;

  window.speechSynthesis.speak(utterance);
}

// ==========================================
// 6. UI RENDERING & INTERACTION
// ==========================================
function nextQuestion() {
  if (state.profile.tier === 'free' && state.profile.dailyCount >= FREE_DAILY_LIMIT) {
    document.getElementById('upgrade-modal').classList.remove('hidden');
    return;
  }

  state.isLocked = false;
  const item = selectNextItem();
  state.currentItem = item;
  state.questionStartTime = Date.now();

  // Classify length category
  const category = item.word_count === 1 ? 'Single Word' : item.word_count <= 4 ? 'Phrase' : 'Sentence';
  document.getElementById('length-category-label').textContent = `Type: ${category} (${item.word_count}w)`;
  document.getElementById('english-prompt').textContent = item.en;

  // Pick 1 random distractor and randomize button placement
  const distractor = item.distractors[Math.floor(Math.random() * item.distractors.length)];
  state.correctIndex = Math.random() < 0.5 ? 0 : 1;

  const options = state.correctIndex === 0 ? [item.th, distractor] : [distractor, item.th];

  [0, 1].forEach(idx => {
    const btn = document.getElementById(`option-${idx}`);
    btn.textContent = options[idx];
    btn.className = 'option-btn w-full py-4 px-5 rounded-xl border-2 border-slate-200 text-slate-800 font-semibold text-lg hover:border-indigo-400 active:scale-[0.99] transition';
  });

  renderHeader();
}

function handleAnswer(selectedIndex) {
  if (state.isLocked) return;
  state.isLocked = true;

  const responseTimeMs = Date.now() - state.questionStartTime;
  const isCorrect = selectedIndex === state.correctIndex;

  const selectedBtn = document.getElementById(`option-${selectedIndex}`);
  const correctBtn = document.getElementById(`option-${state.correctIndex}`);

  if (isCorrect) {
    selectedBtn.classList.replace('border-slate-200', 'border-emerald-500');
    selectedBtn.classList.add('bg-emerald-50', 'text-emerald-800');
  } else {
    selectedBtn.classList.replace('border-slate-200', 'border-rose-500');
    selectedBtn.classList.add('bg-rose-50', 'text-rose-800', 'shake');
    correctBtn.classList.replace('border-slate-200', 'border-emerald-500');
    correctBtn.classList.add('bg-emerald-50', 'text-emerald-800');
  }

  speakEnglish(state.currentItem.en);
  updateAdaptiveStats(state.currentItem, isCorrect, responseTimeMs);
  renderHeader();

  setTimeout(nextQuestion, isCorrect ? 900 : 1600);
}

function renderHeader() {
  document.getElementById('user-elo').textContent = state.profile.elo;
  
  const badge = document.getElementById('user-tier-badge');
  badge.textContent = state.profile.tier.toUpperCase();
  if (state.profile.tier === 'pro') {
    badge.className = 'text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-700';
  }

  const quotaText = state.profile.tier === 'pro'
    ? `Daily: ${state.profile.dailyCount} (Unlimited)`
    : `Daily: ${state.profile.dailyCount} / ${FREE_DAILY_LIMIT}`;
  document.getElementById('daily-quota-label').textContent = quotaText;
}

// ==========================================
// 7. PERSISTENCE & SUPABASE GOOGLE AUTH HOOKS
// ==========================================
function loadLocalProfile() {
  const saved = localStorage.getItem('lexiflow_profile');
  const today = new Date().toISOString().split('T')[0];

  if (saved) {
    const parsed = JSON.parse(saved);
    if (parsed.lastActiveDate !== today) {
      parsed.dailyCount = 0;
      parsed.lastActiveDate = today;
    }
    state.profile = { ...state.profile, ...parsed };
  }
}

async function saveProfile() {
  localStorage.setItem('lexiflow_profile', JSON.stringify(state.profile));

  // Sync to Supabase if authenticated
  if (supabaseClient && state.user) {
    await supabaseClient.from('profiles').upsert({
      id: state.user.id,
      elo: state.profile.elo,
      tier: state.profile.tier,
      daily_count: state.profile.dailyCount,
      last_active_date: state.profile.lastActiveDate,
      seen_history: state.profile.seenHistory
    });
  }
}

async function signInWithGoogle() {
  if (!supabaseClient) {
    alert('Supabase keys not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in app.js to enable Google Sign-In.');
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
    state.profile.tier = 'pro';
    saveProfile();
    renderHeader();
    document.getElementById('upgrade-modal').classList.add('hidden');
    nextQuestion();
  });

  document.getElementById('close-modal-btn').addEventListener('click', () => {
    document.getElementById('upgrade-modal').classList.add('hidden');
  });
}

init();
