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
const DB_FOLDER = 'db';
const MAX_BATCH_SCAN = 200;

const state = {
  items: [], // Deduplicated array of { key, th, en, answer, distractors, batch }
  loadedBatches: [],
  currentItem: null,
  currentChoices: [],
  isReviewItem: false,
  correctIndex: 0,
  isLocked: false,
  user: null,
  progress: {
    learned: [],      // Normalized keys of mastered items
    reviewQueue: [],  // Normalized keys queued for reinforcement
    tier: 'free',     // 'free' | 'pro'
    dailyCount: 0,
    lastActiveDate: new Date().toISOString().split('T')[0]
  }
};

function normalizeKey(th, en, answer) {
  const clean = str => String(str || '').trim().replace(/\s+/g, ' ').toLowerCase();
  return `${clean(th)}|${clean(en)}|${clean(answer)}`;
}

function formatBatchName(num) {
  return `batch_${String(num).padStart(4, '0')}.jsonl`;
}

// ==========================================
// 3. INIT & BATCHED JSONL LOADER + DEDUPE
// ==========================================
async function init() {
  loadLocalProgress();
  await loadBatchFolder();
  bindEvents();
  await checkAuthSession();
  renderHeader();
  nextQuestion();
}

async function loadBatchFolder() {
  const seenKeys = new Set();
  const collected = [];
  const batches = [];

  for (let i = 1; i <= MAX_BATCH_SCAN; i++) {
    const batchFile = formatBatchName(i);
    const url = `${DB_FOLDER}/${batchFile}`;

    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        if (res.status === 404) break;
        continue;
      }

      const rawText = await res.text();
      batches.push(batchFile);

      const lines = rawText.split('\n');
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          continue; // Skip malformed JSON lines
        }

        if (
          !entry ||
          !entry.th ||
          !entry.en ||
          !entry.answer ||
          !Array.isArray(entry.distractors) ||
          entry.distractors.length < 3
        ) {
          continue;
        }

        const cleanTh = String(entry.th).trim().replace(/\s+/g, ' ');
        const cleanEn = String(entry.en).trim().replace(/\s+/g, ' ');
        const cleanAnswer = String(entry.answer).trim();
        const cleanDistractors = entry.distractors
          .slice(0, 3)
          .map(d => String(d).trim())
          .filter(Boolean);

        if (cleanDistractors.length < 3 || !cleanEn.includes('___')) continue;

        const key = normalizeKey(cleanTh, cleanEn, cleanAnswer);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        collected.push({
          key,
          th: cleanTh,
          en: cleanEn,
          answer: cleanAnswer,
          distractors: cleanDistractors,
          batch: batchFile
        });
      }
    } catch {
      break;
    }
  }

  state.items = collected;
  state.loadedBatches = batches;
  sanitizeProgressAgainstDb();
}

function sanitizeProgressAgainstDb() {
  const validKeys = new Set(state.items.map(item => item.key));
  state.progress.learned = Array.from(
    new Set(state.progress.learned.filter(k => validKeys.has(k)))
  );
  state.progress.reviewQueue = Array.from(
    new Set(state.progress.reviewQueue.filter(k => validKeys.has(k)))
  );
}

// ==========================================
// 4. RANDOM + REINFORCEMENT SELECTION
// ==========================================
function pickRandomFrom(list, excludeKey = null) {
  const pool = excludeKey ? list.filter(item => item.key !== excludeKey) : list;
  const targetPool = pool.length > 0 ? pool : list;
  const idx = Math.floor(Math.random() * targetPool.length);
  return targetPool[idx];
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function selectNextItem() {
  if (state.items.length === 0) return null;

  const currentKey = state.currentItem ? state.currentItem.key : null;
  const learnedSet = new Set(state.progress.learned);

  // Reinforce missed items: 40% priority when items exist in reviewQueue
  if (state.progress.reviewQueue.length > 0 && (Math.random() < 0.4 || learnedSet.size >= state.items.length)) {
    const queueSet = new Set(state.progress.reviewQueue);
    const reviewCandidates = state.items.filter(item => queueSet.has(item.key));
    if (reviewCandidates.length > 0) {
      state.isReviewItem = true;
      return pickRandomFrom(reviewCandidates, currentKey);
    }
  }

  // Pick randomly from unlearned items
  const unlearned = state.items.filter(item => !learnedSet.has(item.key));
  state.isReviewItem = false;

  if (unlearned.length > 0) {
    return pickRandomFrom(unlearned, currentKey);
  }

  // All items learned: random review across full pool
  return pickRandomFrom(state.items, currentKey);
}

function recordResult(item, isCorrect) {
  const key = item.key;

  if (isCorrect) {
    if (!state.progress.learned.includes(key)) {
      state.progress.learned.push(key);
    }
    state.progress.reviewQueue = state.progress.reviewQueue.filter(k => k !== key);
  } else {
    if (!state.progress.reviewQueue.includes(key)) {
      state.progress.reviewQueue.push(key);
    }
  }

  state.progress.dailyCount += 1;
  saveProgress();
}

// ==========================================
// 5. UI RENDERING
// ==========================================
function renderEnglishWithBlank(enTemplate, fillText = '___', statusClass = '') {
  const container = document.getElementById('english-blank-prompt');
  container.textContent = '';

  const parts = enTemplate.split('___');
  parts.forEach((part, index) => {
    container.appendChild(document.createTextNode(part));
    if (index < parts.length - 1) {
      const span = document.createElement('span');
      span.className = `blank-slot ${statusClass}`.trim();
      span.textContent = fillText;
      container.appendChild(span);
    }
  });
}

function nextQuestion() {
  if (state.progress.tier === 'free' && state.progress.dailyCount >= FREE_DAILY_LIMIT) {
    document.getElementById('upgrade-modal').classList.remove('hidden');
    return;
  }

  const item = selectNextItem();
  if (!item) {
    document.getElementById('thai-prompt').textContent = 'ไม่พบข้อมูลในโฟลเดอร์ db/';
    document.getElementById('english-blank-prompt').textContent = 'Add entries to db/batch_0001.jsonl';
    return;
  }

  state.isLocked = false;
  state.currentItem = item;

  const choices = shuffleArray([item.answer, ...item.distractors]);
  state.currentChoices = choices;
  state.correctIndex = choices.indexOf(item.answer);

  document.getElementById('batch-indicator').textContent = `db/${item.batch}`;
  document.getElementById('thai-prompt').textContent = item.th;
  renderEnglishWithBlank(item.en, '___');

  document.getElementById('queue-status').textContent = state.isReviewItem
    ? `Mode: Reinforcement (${state.progress.reviewQueue.length} due)`
    : `Mode: Random (${state.progress.reviewQueue.length} in review)`;

  [0, 1, 2, 3].forEach(idx => {
    const btn = document.getElementById(`option-${idx}`);
    btn.textContent = choices[idx];
    btn.className = 'option-btn w-full py-3.5 px-4 rounded-xl bg-[#1e232c] border border-[#2e3544] text-slate-100 font-semibold text-base hover:border-indigo-400/60 active:scale-[0.99] transition';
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
    selectedBtn.className = 'option-btn w-full py-3.5 px-4 rounded-xl bg-emerald-950/70 border border-emerald-500/70 text-emerald-200 font-semibold text-base transition';
    renderEnglishWithBlank(state.currentItem.en, state.currentItem.answer, 'filled-correct');
  } else {
    selectedBtn.className = 'option-btn w-full py-3.5 px-4 rounded-xl bg-rose-950/70 border border-rose-500/70 text-rose-200 font-semibold text-base shake transition';
    correctBtn.className = 'option-btn w-full py-3.5 px-4 rounded-xl bg-emerald-950/70 border border-emerald-500/70 text-emerald-200 font-semibold text-base transition';
    renderEnglishWithBlank(state.currentItem.en, state.currentItem.answer, 'filled-wrong');
  }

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
// 6. LOCAL STORAGE & SUPABASE GOOGLE AUTH
// ==========================================
function loadLocalProgress() {
  const saved = localStorage.getItem('lexiflow_th_progress_v3');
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
  localStorage.setItem('lexiflow_th_progress_v3', JSON.stringify(state.progress));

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
  [0, 1, 2, 3].forEach(idx => {
    document.getElementById(`option-${idx}`).addEventListener('click', () => handleAnswer(idx));
  });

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
