const STORAGE_KEY = 'wordbubble_esl_mvp_v1';

const state = {
  db: [],
  currentBubbleId: null,
  currentTab: 'core', // 'core' | 'situational' | 'idiomatic' | 'challenge'
  cardIndex: 0,
  blindMode: true,
  revealedText: false,
  revealedSample: false,
  progress: loadProgress()
};

function loadProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch (e) {}
  return { xp: 0, masteredIds: [], completedChallenges: [] };
}

function saveProgress() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
  updateHeaderStats();
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2200);
}

// --- Web Speech API (TTS) ---
function speak(text, rate = 1.0) {
  if (!('speechSynthesis' in window)) {
    showToast('เบราว์เซอร์นี้ไม่รองรับเสียงพูด');
    return;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'en-US';
  utter.rate = rate;
  window.speechSynthesis.speak(utter);
}

// --- Database Loader (JSONL) ---
async function init() {
  try {
    const res = await fetch('./db.jsonl');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = await res.text();
    state.db = raw
      .trim()
      .split('\n')
      .filter(line => line.trim().length > 0)
      .map(line => JSON.parse(line));

    updateHeaderStats();
    renderHome();
  } catch (err) {
    document.getElementById('app-root').innerHTML = `
      <div class="chunk-card">
        <strong>โหลดไฟล์ db.jsonl ไม่สำเร็จ</strong>
        <p style="font-size:0.85rem; color:#64748b; margin:0;">
          หากเปิดไฟล์ตรงๆ บนคอมพิวเตอร์ (file://) เบราว์เซอร์จะบล็อกการอ่าน db.jsonl 
          กรุณาอัปขึ้น <strong>GitHub Pages</strong> หรือรันผ่าน Local Server (เช่น VS Code Live Server)
        </p>
      </div>`;
  }
}

// --- Progress & Gamification ---
function getTotalChunks() {
  return state.db.reduce((sum, b) => {
    return sum + b.layers.core.length + b.layers.situational.length + b.layers.idiomatic.length;
  }, 0);
}

function getBubbleStats(bubble) {
  const allChunks = [
    ...bubble.layers.core,
    ...bubble.layers.situational,
    ...bubble.layers.idiomatic
  ];
  const mastered = allChunks.filter(c => state.progress.masteredIds.includes(c.id)).length;
  return { mastered, total: allChunks.length };
}

function updateHeaderStats() {
  const xp = state.progress.xp;
  const level = Math.floor(xp / 50) + 1;
  document.getElementById('xp-count').textContent = xp;
  document.getElementById('lvl-count').textContent = level;

  const total = getTotalChunks();
  const done = state.progress.masteredIds.length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  document.getElementById('global-progress-bar').style.width = `${pct}%`;
  document.getElementById('global-progress-text').textContent = `${pct}%`;
}

// --- Views ---
function renderHome() {
  state.currentBubbleId = null;
  const root = document.getElementById('app-root');

  const cardsHtml = state.db.map(bubble => {
    const { mastered, total } = getBubbleStats(bubble);
    const pct = Math.round((mastered / total) * 100);
    const challengeDone = state.progress.completedChallenges.includes(bubble.id);

    return `
      <div class="bubble-card" onclick="openBubble('${bubble.id}')">
        <div class="bubble-emoji">${bubble.emoji}</div>
        <div class="bubble-info">
          <div class="bubble-word">
            ${bubble.word}
            <span class="bubble-level">${bubble.level}</span>
            ${challengeDone ? '<span title="ผ่านด่านพูดแล้ว">🎤</span>' : ''}
          </div>
          <div class="bubble-thai">${bubble.thai_core}</div>
          <div class="mini-progress">
            <div class="mini-bar"><div class="mini-bar-fill" style="width:${pct}%"></div></div>
            <span>${mastered}/${total} ประโยค</span>
          </div>
        </div>
      </div>
    `;
  }).join('');

  root.innerHTML = `
    <div class="section-title">เลือก Bubble คำศัพท์ที่อยากใช้ให้คล่อง (${state.db.length} คำ)</div>
    ${cardsHtml}
  `;
}

window.openBubble = function(id) {
  state.currentBubbleId = id;
  state.currentTab = 'core';
  state.cardIndex = 0;
  state.revealedText = false;
  state.revealedSample = false;
  renderBubbleView();
};

window.switchTab = function(tab) {
  state.currentTab = tab;
  state.cardIndex = 0;
  state.revealedText = false;
  state.revealedSample = false;
  renderBubbleView();
};

window.toggleBlindMode = function() {
  state.blindMode = !state.blindMode;
  state.revealedText = false;
  renderBubbleView();
};

window.revealPhrase = function() {
  state.revealedText = true;
  renderBubbleView();
};

window.navCard = function(dir) {
  state.cardIndex += dir;
  state.revealedText = false;
  renderBubbleView();
};

window.toggleMaster = function(chunkId) {
  const idx = state.progress.masteredIds.indexOf(chunkId);
  if (idx === -1) {
    state.progress.masteredIds.push(chunkId);
    state.progress.xp += 10;
    showToast('🎉 ยอดเยี่ยม! +10 XP');
  } else {
    state.progress.masteredIds.splice(idx, 1);
    showToast('ย้ายกลับไปทบทวนแล้ว');
  }
  saveProgress();
  renderBubbleView();
};

window.needPractice = function(text) {
  showToast('ฟังช้าๆ แล้วลองพูดตามนะ 🐢');
  speak(text, 0.72);
};

function renderBubbleView() {
  const bubble = state.db.find(b => b.id === state.currentBubbleId);
  if (!bubble) return renderHome();

  const root = document.getElementById('app-root');
  const headerNav = `
    <div class="sub-nav">
      <button class="btn-back" onclick="renderHome()">← กลับหน้าหลัก</button>
      ${state.currentTab !== 'challenge' ? `
        <label class="toggle-blind">
          <input type="checkbox" ${state.blindMode ? 'checked' : ''} onchange="toggleBlindMode()" />
          โหมดฝึกฟังก่อนอ่าน
        </label>` : ''}
    </div>

    <div style="display:flex; align-items:center; gap:10px;">
      <span style="font-size:1.8rem;">${bubble.emoji}</span>
      <div>
        <div style="font-size:1.3rem; font-weight:800; line-height:1.1;">${bubble.word}</div>
        <div style="font-size:0.8rem; color:#64748b;">${bubble.thai_core}</div>
      </div>
    </div>

    <div class="layer-tabs">
      <button class="tab-btn ${state.currentTab === 'core' ? 'active' : ''}" onclick="switchTab('core')">1. พื้นฐาน</button>
      <button class="tab-btn ${state.currentTab === 'situational' ? 'active' : ''}" onclick="switchTab('situational')">2. สถานการณ์</button>
      <button class="tab-btn ${state.currentTab === 'idiomatic' ? 'active' : ''}" onclick="switchTab('idiomatic')">3. สำนวน</button>
      <button class="tab-btn ${state.currentTab === 'challenge' ? 'active' : ''}" onclick="switchTab('challenge')">🎤 ฝึกพูด</button>
    </div>
  `;

  if (state.currentTab === 'challenge') {
    root.innerHTML = headerNav + renderChallengeHtml(bubble);
    return;
  }

  const list = bubble.layers[state.currentTab];
  const chunk = list[state.cardIndex];
  const isMastered = state.progress.masteredIds.includes(chunk.id);
  const shouldBlur = state.blindMode && !state.revealedText;
  const safeText = chunk.en.replace(/'/g, "\\'");

  root.innerHTML = `
    ${headerNav}
    <div class="chunk-card ${isMastered ? 'mastered' : ''}">
      <div class="chunk-meta">
        <span class="badge-sit">📍 ${chunk.situation}</span>
        <span class="badge-reg">${chunk.register}</span>
      </div>

      <div class="audio-row">
        <button class="btn-audio btn-play" onclick="speak('${safeText}', 1.0)">🔊 ฟังเสียงปกติ</button>
        <button class="btn-audio btn-slow" onclick="speak('${safeText}', 0.72)">🐢 ช้าลง</button>
      </div>

      <div class="phrase-box" onclick="revealPhrase()">
        <div class="phrase-en ${shouldBlur ? 'blurred' : ''}">${chunk.en}</div>
        ${shouldBlur ? '<div class="tap-hint">👆 แตะเพื่อดูประโยคภาษาอังกฤษ</div>' : ''}
      </div>

      <div class="thai-box">
        <div class="phrase-th">🇹🇭 ${chunk.th}</div>
        <div class="nuance-th">💡 <strong>ทริคการใช้งาน:</strong> ${chunk.nuance}</div>
      </div>

      <div class="action-row">
        <button class="btn-action btn-practice" onclick="needPractice('${safeText}')">🔄 ขอฝึกเพิ่ม</button>
        <button class="btn-action btn-master ${isMastered ? 'done' : ''}" onclick="toggleMaster('${chunk.id}')">
          ${isMastered ? '✅ พูดได้คล่องแล้ว' : 'พูดประโยคนี้ได้! (+10 XP)'}
        </button>
      </div>
    </div>

    <div class="card-nav">
      <button class="btn-nav" onclick="navCard(-1)" ${state.cardIndex === 0 ? 'disabled' : ''}>← ก่อนหน้า</button>
      <span style="font-size:0.8rem; font-weight:700; color:#64748b;">${state.cardIndex + 1} / ${list.length}</span>
      <button class="btn-nav" onclick="navCard(1)" ${state.cardIndex === list.length - 1 ? 'disabled' : ''}>ถัดไป →</button>
    </div>
  `;
}

// --- Output Bridge: Speaking Challenge ---
function renderChallengeHtml(bubble) {
  const ch = bubble.challenge;
  const done = state.progress.completedChallenges.includes(bubble.id);
  const safeSample = ch.sample_en.replace(/'/g, "\\'");

  return `
    <div class="challenge-box">
      <div class="chunk-meta">
        <span class="badge-sit">🎯 ด่านทดสอบการพูด</span>
        <span class="badge-reg">${done ? '✅ ผ่านแล้ว' : '+25 XP'}</span>
      </div>

      <div style="font-size:0.95rem; font-weight:700; line-height:1.5;">${ch.prompt_th}</div>
      <div style="font-size:0.82rem; color:#64748b;">${ch.prompt_en}</div>

      <button class="btn-mic" id="mic-btn" onclick="startSpeakingCheck('${bubble.id}')">
        🎤 แตะแล้วพูดเป็นภาษาอังกฤษ
      </button>

      <div class="transcript-box" id="transcript-box">
        คำที่คุณพูดจะปรากฏที่นี่...
      </div>

      <button class="btn-action btn-practice" onclick="revealSample()">
        👀 ดูตัวอย่างประโยคเจ้าของภาษา
      </button>

      ${state.revealedSample ? `
        <div class="nuance-th" style="background:#eef2ff; color:#1e1b4b;">
          <strong>ตัวอย่าง:</strong> "${ch.sample_en}"
          <div style="margin-top:8px; display:flex; gap:8px;">
            <button class="btn-nav" onclick="speak('${safeSample}', 0.95)">🔊 ฟังตัวอย่าง</button>
            ${!done ? `<button class="btn-nav" style="background:#10b981; color:#fff; border:none;" onclick="completeChallenge('${bubble.id}')">✅ ฉันลองพูดแล้ว (+25 XP)</button>` : ''}
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

window.revealSample = function() {
  state.revealedSample = true;
  renderBubbleView();
};

window.completeChallenge = function(bubbleId) {
  if (!state.progress.completedChallenges.includes(bubbleId)) {
    state.progress.completedChallenges.push(bubbleId);
    state.progress.xp += 25;
    saveProgress();
    showToast('🔥 ผ่านด่านพูดแล้ว! +25 XP');
  }
  renderBubbleView();
};

window.startSpeakingCheck = function(bubbleId) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const box = document.getElementById('transcript-box');
  const btn = document.getElementById('mic-btn');

  if (!SpeechRecognition) {
    box.innerHTML = 'เบราว์เซอร์นี้ไม่รองรับไมค์อัตโนมัติ ให้กด <strong>"ดูตัวอย่างประโยค"</strong> แล้วฝึกพูดออกเสียงด้วยตัวเองได้เลย';
    return;
  }

  const bubble = state.db.find(b => b.id === bubbleId);
  const recognition = new SpeechRecognition();
  recognition.lang = 'en-US';
  recognition.interimResults = false;

  btn.classList.add('listening');
  btn.textContent = '🔴 กำลังฟัง... พูดได้เลย!';
  box.textContent = 'Listening...';

  recognition.onresult = (event) => {
    const spoken = event.results[0][0].transcript;
    const hit = bubble.challenge.keywords.some(k => spoken.toLowerCase().includes(k));
    box.innerHTML = `<strong>คุณพูดว่า:</strong> "${spoken}"<br/>` +
      (hit
        ? `<span style="color:#059669; font-weight:700;">✨ เยี่ยมมาก! คุณใช้คำเป้าหมายได้ถูกต้อง</span>`
        : `<span style="color:#d97706;">ลองพยายามใส่คำว่า "${bubble.word}" ในประโยคดูนะ</span>`);

    if (hit) completeChallenge(bubbleId);
  };

  recognition.onerror = () => {
    box.textContent = 'ไม่ได้ยินเสียง หรือยังไม่ได้อนุญาตไมโครโฟน ลองใหม่อีกครั้งนะ';
  };

  recognition.onend = () => {
    btn.classList.remove('listening');
    btn.textContent = '🎤 แตะแล้วพูดเป็นภาษาอังกฤษ';
  };

  recognition.start();
};

init();
