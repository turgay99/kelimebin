'use strict';

/* ================= Sabitler ve yardımcılar ================= */
const STORE_KEY = 'kelime1000_v1';
const DAY = SRS.DAY;
const LEVEL_SIZE = 50;
const LEVELS = Math.ceil(WORDS.length / LEVEL_SIZE);
WORDS.forEach((w, i) => { w.level = Math.floor(i / LEVEL_SIZE) + 1; });

const TYPE_TR = {
  noun: 'isim', verb: 'fiil', adj: 'sıfat', adv: 'zarf', pron: 'zamir', prep: 'edat',
  conj: 'bağlaç', det: 'belirleyici', num: 'sayı', interj: 'ünlem', article: 'tanımlık',
};
const STATUS_TR = { new: 'Yeni', learning: 'Öğreniliyor', learned: 'Öğrenildi' };
const WEEKDAYS = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const typeTr = (t) => TYPE_TR[t] || t;
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function dayKey(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function wordRegex(word) {
  return new RegExp(`(?<![A-Za-z'])${escRe(word)}(?![A-Za-z'])`, 'i');
}

function highlight(example, word) {
  const m = wordRegex(word).exec(example);
  if (!m) return esc(example);
  return esc(example.slice(0, m.index)) + '<mark>' + esc(m[0]) + '</mark>' + esc(example.slice(m.index + m[0].length));
}

function blankOut(example, word) {
  const m = wordRegex(word).exec(example);
  if (!m) return null;
  return esc(example.slice(0, m.index)) + `<span class="blank">${'\u00a0'.repeat(m[0].length + 4)}</span>` + esc(example.slice(m.index + m[0].length));
}

const normalize = (s) => s.trim().toLowerCase().replace(/[’‘`´]/g, "'").replace(/\s+/g, ' ');

/* ================= Durum (localStorage) ================= */
function defaultState() {
  return {
    progress: {},
    stats: { correct: 0, wrong: 0, daily: {}, streak: 0, bestStreak: 0, lastActive: null },
    settings: { dailyNew: 20, autoSpeak: false, theme: 'light', rate: 0.9, updatedAt: 0 },
  };
}

function mergeState(s) {
  const d = defaultState();
  return {
    progress: s.progress || {},
    stats: { ...d.stats, ...(s.stats || {}) },
    settings: { ...d.settings, ...(s.settings || {}) },
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return mergeState(JSON.parse(raw));
  } catch (e) { /* bozuk veri: varsayılana dön */ }
  return defaultState();
}

let state = loadState();
const saveLocal = () => localStorage.setItem(STORE_KEY, JSON.stringify(state));
function save() {
  saveLocal();
  if (account.user) scheduleSync();
}
function saveSettings() {
  state.settings.updatedAt = Date.now();
  save();
}

// İki ilerleme kaydını birleştirir (functions/_shared.js içindeki mergeStates ile aynı).
function mergeStates(a, b) {
  a = a || {};
  b = b || {};
  const max = (x, y) => Math.max(x || 0, y || 0);

  const progress = { ...(a.progress || {}) };
  for (const [id, p] of Object.entries(b.progress || {})) {
    const q = progress[id];
    if (!q || (p && (p.last || 0) > (q.last || 0))) progress[id] = p;
  }

  const sa = a.stats || {};
  const sb = b.stats || {};
  const daily = { ...(sa.daily || {}) };
  for (const [k, d] of Object.entries(sb.daily || {})) {
    const e = daily[k];
    daily[k] = e
      ? { reviews: max(e.reviews, d.reviews), correct: max(e.correct, d.correct), wrong: max(e.wrong, d.wrong), newWords: max(e.newWords, d.newWords) }
      : d;
  }
  const la = sa.lastActive || '';
  const lb = sb.lastActive || '';
  const stats = {
    correct: max(sa.correct, sb.correct),
    wrong: max(sa.wrong, sb.wrong),
    bestStreak: max(sa.bestStreak, sb.bestStreak),
    daily,
    lastActive: (la > lb ? la : lb) || null,
    streak: la > lb ? sa.streak || 0 : lb > la ? sb.streak || 0 : max(sa.streak, sb.streak),
  };

  const ta = (a.settings && a.settings.updatedAt) || 0;
  const tb = (b.settings && b.settings.updatedAt) || 0;
  const settings = ta > tb ? a.settings || {} : b.settings || {};

  return { progress, stats, settings };
}

/* ================= Üyelik ve eşitleme ================= */
const account = { available: false, checked: false, error: null, user: null, syncing: false, again: false, pending: false, lastSync: null };
let syncTimer = null;
let sessionActive = false; // kart/quiz/yazma oturumu sürerken ekranı yeniden çizme

async function api(path, { method = 'GET', body, keepalive = false } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
    keepalive,
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* JSON olmayan cevap */ }
  if (!res.ok) {
    const err = new Error(data.error || `İstek başarısız (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Sunucudan gelen birleşik veriyi yerel duruma uygular (nesne referansları korunur).
function applyRemote(remote) {
  const m = mergeState(mergeStates(state, remote));
  state.progress = m.progress;
  state.stats = m.stats;
  Object.assign(state.settings, m.settings);
  saveLocal();
  applyTheme();
}

function scheduleSync(delay = 2000) {
  account.pending = true;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}

async function syncNow() {
  if (!account.user) return;
  clearTimeout(syncTimer);
  if (account.syncing) { account.again = true; return; }
  account.syncing = true;
  account.pending = false;
  updateSyncStatus();
  try {
    const r = await api('/api/state', { method: 'PUT', body: { state } });
    applyRemote(r.state);
    account.lastSync = Date.now();
  } catch (e) {
    if (e.status === 401) {
      account.user = null;
      updateAccountUI();
      toast('Oturum süresi doldu, lütfen tekrar giriş yap.');
    } else {
      account.pending = true;
      syncTimer = setTimeout(syncNow, 30000); // bağlantı sorunu: sonra tekrar dene
    }
  } finally {
    account.syncing = false;
    if (account.again) { account.again = false; scheduleSync(300); }
    updateSyncStatus();
  }
}

function flushOnLeave() {
  if (!account.user || !account.pending) return;
  const body = JSON.stringify({ state });
  if (body.length < 60000) {
    fetch('/api/state', { method: 'PUT', headers: { 'content-type': 'application/json' }, body, keepalive: true, credentials: 'same-origin' }).catch(() => {});
    account.pending = false;
  } else {
    syncNow();
  }
}

document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') return flushOnLeave();
  if (account.user) {
    await syncNow(); // başka cihazdaki değişiklikleri al
    if (!sessionActive) route();
  }
});
window.addEventListener('pagehide', flushOnLeave);

async function initAccount() {
  try {
    const r = await api('/api/me');
    account.available = true;
    account.user = r.user;
  } catch (e) {
    account.available = false;
    account.error = location.protocol === 'file:'
      ? 'Site bilgisayardan dosya olarak açıldığında üyelik çalışmaz. Yayındaki siteyi kullanın.'
      : e.message;
  }
  account.checked = true;
  updateAccountUI();
  if (account.user) {
    await syncNow();
    if (!sessionActive) route();
  } else if (location.hash === '#hesap' && !sessionActive) {
    route();
  }
}

function updateAccountUI() {
  const a = $('#accountLink');
  if (a) a.textContent = account.user ? `👤 ${account.user.username}` : '👤 Giriş yap';
}

function updateSyncStatus() {
  const el = $('#syncStatus');
  if (!el) return;
  el.textContent = account.syncing ? 'Eşitleniyor…'
    : account.pending ? 'Kaydedilmeyi bekleyen değişiklikler var'
    : account.lastSync ? `Son eşitleme: ${new Date(account.lastSync).toLocaleTimeString('tr-TR')}`
    : '';
}

function resetLocalState({ keepTheme = true } = {}) {
  const theme = state.settings.theme;
  state = defaultState();
  if (keepTheme) state.settings.theme = theme;
  saveLocal();
}

const prog = (w) => state.progress[w.id];
const statusOf = (w) => SRS.status(prog(w));

function todayStats() {
  const k = dayKey();
  if (!state.stats.daily[k]) state.stats.daily[k] = { reviews: 0, correct: 0, wrong: 0, newWords: 0 };
  return state.stats.daily[k];
}
const peekToday = () => state.stats.daily[dayKey()] || { reviews: 0, correct: 0, wrong: 0, newWords: 0 };

function touchStreak() {
  const s = state.stats;
  const k = dayKey();
  if (s.lastActive === k) return;
  s.streak = s.lastActive === dayKey(Date.now() - DAY) ? s.streak + 1 : 1;
  s.bestStreak = Math.max(s.bestStreak, s.streak);
  s.lastActive = k;
}

function currentStreak() {
  const s = state.stats;
  return s.lastActive === dayKey() || s.lastActive === dayKey(Date.now() - DAY) ? s.streak : 0;
}

function logAnswer(ok) {
  const d = todayStats();
  d.reviews++;
  if (ok) { d.correct++; state.stats.correct++; } else { d.wrong++; state.stats.wrong++; }
  touchStreak();
  save();
}

function gradeWord(w, g) {
  if (!prog(w)) todayStats().newWords++;
  state.progress[w.id] = SRS.grade(prog(w), g);
  logAnswer(g > 0);
}

// Quiz/yazma cevapları: yanlış her zaman sıfırlar, doğru yalnızca yeni ya da vadesi gelmiş kelimeyi ilerletir.
function answerWord(w, ok, g = 2) {
  const p = prog(w);
  if (!ok) return gradeWord(w, 0);
  if (!p || SRS.isDue(p)) return gradeWord(w, g);
  logAnswer(true);
}

const dueWords = () => WORDS.filter((w) => SRS.isDue(prog(w))).sort((a, b) => prog(a).due - prog(b).due);
const newLeftToday = () => Math.max(0, state.settings.dailyNew - peekToday().newWords);
const newWordsForToday = () => WORDS.filter((w) => !prog(w)).slice(0, newLeftToday());

function counts(list = WORDS) {
  const c = { new: 0, learning: 0, learned: 0 };
  list.forEach((w) => c[statusOf(w)]++);
  return c;
}

const levelWords = (l) => WORDS.filter((w) => w.level === l);

/* ================= Ses ================= */
let enVoice = null;
function pickVoice() {
  const vs = speechSynthesis.getVoices();
  enVoice = vs.find((v) => v.lang === 'en-US' && /Google|Natural|Online/i.test(v.name))
    || vs.find((v) => v.lang === 'en-US')
    || vs.find((v) => v.lang && v.lang.startsWith('en'))
    || null;
}
if ('speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.onvoiceschanged = pickVoice;
}

function speak(text) {
  if (!('speechSynthesis' in window)) return toast('Tarayıcınız sesli okumayı desteklemiyor.');
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  if (enVoice) u.voice = enVoice;
  u.rate = state.settings.rate;
  speechSynthesis.speak(u);
}

const speakBtn = (text, cls = '') => `<button class="icon-btn ${cls}" data-speak="${esc(text)}" title="Dinle">🔊</button>`;

// Yakalama aşamasında dinlenir, böylece kartın kendisi çevrilmez.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-speak]');
  if (b) { e.stopPropagation(); e.preventDefault(); speak(b.dataset.speak); }
}, true);

/* ================= Arayüz yardımcıları ================= */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

let keyHandler = null;
const setKeys = (fn) => { keyHandler = fn; };
document.addEventListener('keydown', (e) => {
  if (!keyHandler || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  keyHandler(e);
});

function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme;
  $('#themeToggle').textContent = state.settings.theme === 'dark' ? '☀️' : '🌙';
}
$('#themeToggle').addEventListener('click', () => {
  state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
  saveSettings();
  applyTheme();
});

function statusBar(c, total) {
  return `<div class="progress lg">
    <div class="seg-learned" style="width:${(c.learned / total) * 100}%"></div>
    <div class="seg-learning" style="width:${(c.learning / total) * 100}%"></div>
  </div>
  <div class="legend">
    <span><i class="dot" style="background:var(--learned)"></i>Öğrenildi: ${c.learned}</span>
    <span><i class="dot" style="background:var(--learning)"></i>Öğreniliyor: ${c.learning}</span>
    <span><i class="dot" style="background:var(--new)"></i>Yeni: ${c.new}</span>
  </div>`;
}

function levelGrid(activeLevel) {
  let h = '<div class="level-grid">';
  for (let l = 1; l <= LEVELS; l++) {
    const ws = levelWords(l);
    const c = counts(ws);
    h += `<button class="level-tile ${l === activeLevel ? 'active' : ''}" data-level="${l}">
      <div class="t">Seviye ${l}</div>
      <div class="s">${ws[0].id}–${ws[ws.length - 1].id} · ${c.learned}/${ws.length} öğrenildi</div>
      <div class="progress">
        <div class="seg-learned" style="width:${pct(c.learned, ws.length)}%"></div>
        <div class="seg-learning" style="width:${pct(c.learning, ws.length)}%"></div>
      </div>
    </button>`;
  }
  return h + '</div>';
}

/* ================= Yönlendirme ================= */
const view = $('#view');
const prefs = { cardLevel: 1, quiz: { src: 'all', dir: 'en', count: 10 }, write: { src: 'all', count: 10 } };

const routes = {
  panel: renderPanel,
  tekrar: renderReview,
  kartlar: renderCards,
  quiz: renderQuiz,
  yazma: renderWrite,
  liste: renderList,
  istatistik: renderStats,
  ayarlar: renderSettings,
  hesap: renderAccount,
};

function route() {
  const r = location.hash.slice(1) || 'panel';
  const name = routes[r] ? r : 'panel';
  keyHandler = null;
  sessionActive = false;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === name));
  $('#accountLink').classList.toggle('active', name === 'hesap');
  view.innerHTML = '';
  routes[name](view);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

/* ================= Panel ================= */
function renderPanel(c) {
  const due = dueWords().length;
  const nw = Math.min(newLeftToday(), WORDS.filter((w) => !prog(w)).length);
  const cnt = counts();
  const streak = currentStreak();
  const total = due + nw;

  c.innerHTML = `
    <section class="hero">
      <h1>Merhaba! 👋</h1>
      <p>İngilizcede en çok kullanılan 1000 kelimeyi aralıklı tekrar yöntemiyle kalıcı olarak öğren.</p>
      <div class="hero-stats">
        <div><b>${due}</b>tekrar bekliyor</div>
        <div><b>${nw}</b>yeni kelime (bugün)</div>
        <div><b>${streak} 🔥</b>günlük seri</div>
        <div><b>${cnt.learned}</b>öğrenilen kelime</div>
      </div>
      ${total
        ? `<a class="btn primary big" href="#tekrar">Günlük çalışmaya başla (${total} kart) →</a>`
        : '<div><b>🎉 Bugünkü çalışmanı tamamladın!</b> Dilersen quiz veya yazma testiyle pratik yapabilirsin.</div>'}
    </section>

    ${account.available && !account.user ? `
    <div class="panel guest-banner mt">
      <div><b>💾 İlerlemen şu an sadece bu tarayıcıda saklanıyor.</b><br>
      <span class="muted">Ücretsiz üye ol; gelişimini tüm cihazlarından takip et, ilerlemen kaybolmasın.</span></div>
      <a class="btn primary" href="#hesap">Üye ol / Giriş yap</a>
    </div>` : ''}

    <h2>Genel ilerleme</h2>
    <div class="panel">
      <div class="row" style="justify-content:space-between;margin-bottom:10px">
        <b>${cnt.learned + cnt.learning} / ${WORDS.length} kelime çalışıldı</b>
        <span class="muted">%${pct(cnt.learned, WORDS.length)} öğrenildi</span>
      </div>
      ${statusBar(cnt, WORDS.length)}
    </div>

    <h2>Çalışma modları</h2>
    <div class="grid cols-3">
      <a class="mode-tile" href="#tekrar"><div class="ico">🔁</div><h3>Günlük tekrar</h3><p>Zamanı gelen kartlar ve yeni kelimeler.</p></a>
      <a class="mode-tile" href="#kartlar"><div class="ico">🃏</div><h3>Kelime kartları</h3><p>Seviye seç, kartları çevir ve öğren.</p></a>
      <a class="mode-tile" href="#quiz"><div class="ico">✅</div><h3>Çoktan seçmeli</h3><p>4 şıktan doğru anlamı bul.</p></a>
      <a class="mode-tile" href="#yazma"><div class="ico">⌨️</div><h3>Yazma testi</h3><p>Türkçesi verilen kelimeyi yaz.</p></a>
      <a class="mode-tile" href="#liste"><div class="ico">📋</div><h3>Kelime listesi</h3><p>1000 kelimeye göz at ve ara.</p></a>
      <a class="mode-tile" href="#istatistik"><div class="ico">📊</div><h3>İstatistikler</h3><p>Başarı oranın ve aktivite grafiğin.</p></a>
    </div>

    <h2>Seviyeler</h2>
    <p class="muted">Her seviye 50 kelime içerir. Bir seviyeye tıklayarak kartlarla çalışmaya başla.</p>
    ${levelGrid()}
  `;
  $$('.level-tile', c).forEach((b) => b.addEventListener('click', () => {
    prefs.cardLevel = +b.dataset.level;
    location.hash = '#kartlar';
  }));
}

/* ================= Kart oturumu (Kartlar + Tekrar) ================= */
function cardSession(c, deck, { title, onBack }) {
  sessionActive = true;
  const queue = deck.slice();
  let answered = 0;
  let correct = 0;
  const missed = new Set();

  function show() {
    if (!queue.length) return finish();
    const w = queue[0];
    let flipped = false;
    const total = answered + queue.length;

    c.innerHTML = `
      <div class="session-head">
        <button class="btn ghost" id="back">← Geri</button>
        <span>${esc(title)}</span>
        <span>${answered} / ${total}</span>
      </div>
      <div class="progress"><div style="width:${pct(answered, total)}%"></div></div>
      <div class="scene">
        <div class="card" id="card">
          <div class="face front">
            <span class="meta">Seviye ${w.level} · #${w.id} · <span class="badge ${statusOf(w)}">${STATUS_TR[statusOf(w)]}</span></span>
            <div class="word">${esc(w.en)}</div>
            <div class="type">${typeTr(w.type)}</div>
            ${speakBtn(w.en)}
            <span class="tap">Çevirmek için karta tıkla</span>
          </div>
          <div class="face back">
            <span class="meta">${esc(w.en)} · ${typeTr(w.type)}</span>
            <div class="tr">${esc(w.tr)}</div>
            <div class="ex">${speakBtn(w.example, 'sm')}<span>${highlight(w.example, w.en)}</span></div>
            <div class="ex-tr">${esc(w.exampleTr)}</div>
          </div>
        </div>
      </div>
      <div class="flip-row" id="flipRow"><button class="btn primary big" id="flipBtn">Cevabı göster <kbd>Boşluk</kbd></button></div>
      <div class="rate-row hidden" id="rateRow">
        <button class="btn bad" data-g="0">Bilmiyorum <kbd>1</kbd></button>
        <button class="btn mid" data-g="1">Zor <kbd>2</kbd></button>
        <button class="btn good" data-g="2">Biliyorum <kbd>3</kbd></button>
      </div>`;

    const card = $('#card', c);
    const flip = () => {
      flipped = !flipped;
      card.classList.toggle('flipped', flipped);
      if (flipped) {
        $('#flipRow', c).classList.add('hidden');
        $('#rateRow', c).classList.remove('hidden');
      }
    };
    const rate = (g) => {
      if (!flipped) return;
      queue.shift();
      gradeWord(w, g);
      answered++;
      if (g > 0) correct++;
      else {
        missed.add(w);
        queue.splice(Math.min(queue.length, 4), 0, w); // birkaç kart sonra tekrar sor
      }
      show();
    };

    card.addEventListener('click', flip);
    $('#flipBtn', c).addEventListener('click', flip);
    $$('#rateRow [data-g]', c).forEach((b) => b.addEventListener('click', () => rate(+b.dataset.g)));
    $('#back', c).addEventListener('click', onBack);
    setKeys((e) => {
      if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); flip(); }
      else if (['1', '2', '3'].includes(e.key)) rate(+e.key - 1);
      else if (e.key.toLowerCase() === 's') speak(w.en);
    });
    if (state.settings.autoSpeak) speak(w.en);
  }

  function finish() {
    setKeys(null);
    c.innerHTML = `
      <div class="panel summary">
        <div class="big-emoji">🎉</div>
        <h2>Oturum tamamlandı!</h2>
        <p class="muted">${answered} cevap · ${correct} doğru · %${pct(correct, answered)} başarı</p>
        ${missed.size ? `<p>Zorlandığın kelimeler:</p><ul class="wrong-list">${[...missed].map((w) => `<li><b>${esc(w.en)}</b> — ${esc(w.tr)}</li>`).join('')}</ul>` : ''}
        <div class="row center mt">
          <button class="btn primary" id="done">Tamam</button>
          <a class="btn" href="#quiz">Quiz yap</a>
        </div>
      </div>`;
    $('#done', c).addEventListener('click', onBack);
  }

  show();
}

/* ================= Günlük tekrar ================= */
function renderReview(c) {
  const due = dueWords();
  const fresh = newWordsForToday();
  const all = WORDS.filter((w) => !prog(w)).length;

  if (!due.length && !fresh.length) {
    c.innerHTML = `
      <div class="panel summary">
        <div class="big-emoji">✅</div>
        <h2>Bugünlük her şey tamam!</h2>
        <p class="muted">${all ? `Günlük yeni kelime hedefine (${state.settings.dailyNew}) ulaştın. Yarın yeni kartlar seni bekliyor.` : 'Tüm kelimeleri çalıştın. Harika iş!'}</p>
        <div class="row center mt">
          <a class="btn primary" href="#quiz">Quiz ile pratik yap</a>
          <a class="btn" href="#kartlar">Kartlara göz at</a>
          ${all ? '<button class="btn" id="more">+10 yeni kelime</button>' : ''}
        </div>
      </div>`;
    const more = $('#more', c);
    if (more) more.addEventListener('click', () => {
      cardSession(c, WORDS.filter((w) => !prog(w)).slice(0, 10), { title: 'Ek yeni kelimeler', onBack: () => route() });
    });
    return;
  }

  c.innerHTML = `
    <div class="panel summary">
      <div class="big-emoji">🔁</div>
      <h2>Günlük tekrar</h2>
      <div class="grid cols-3 mt" style="max-width:520px;margin-left:auto;margin-right:auto">
        <div class="stat"><div class="num">${due.length}</div><div class="label">tekrar kartı</div></div>
        <div class="stat"><div class="num">${fresh.length}</div><div class="label">yeni kelime</div></div>
      </div>
      <p class="muted mt">Kartı çevir, sonra ne kadar iyi bildiğini işaretle. Bilmediğin kelimeler oturum içinde tekrar sorulur.</p>
      <button class="btn primary big" id="start">Başla <kbd>Enter</kbd></button>
    </div>`;
  const start = () => cardSession(c, [...shuffle(due), ...fresh], { title: 'Günlük tekrar', onBack: () => route() });
  $('#start', c).addEventListener('click', start);
  setKeys((e) => { if (e.key === 'Enter') start(); });
}

/* ================= Kartlar ================= */
function renderCards(c) {
  const l = prefs.cardLevel;
  const ws = levelWords(l);
  const cnt = counts(ws);
  const unlearned = ws.filter((w) => statusOf(w) !== 'learned');

  c.innerHTML = `
    <h1>🃏 Kelime kartları</h1>
    <div class="panel">
      <div class="row" style="justify-content:space-between">
        <div><h3 style="margin:0">Seviye ${l}</h3><span class="muted">Kelime ${ws[0].id}–${ws[ws.length - 1].id}</span></div>
        <div class="row">
          <button class="btn primary" id="seq">Sırayla başla</button>
          <button class="btn" id="rnd">Karışık</button>
          <button class="btn" id="unl" ${unlearned.length ? '' : 'disabled'}>Öğrenilmemişler (${unlearned.length})</button>
        </div>
      </div>
      <div class="mt">${statusBar(cnt, ws.length)}</div>
    </div>
    <h2>Seviye seç</h2>
    ${levelGrid(l)}`;

  const start = (deck, t) => cardSession(c, deck, { title: `Seviye ${l} · ${t}`, onBack: () => route() });
  $('#seq', c).addEventListener('click', () => start(ws, 'Sırayla'));
  $('#rnd', c).addEventListener('click', () => start(shuffle(ws), 'Karışık'));
  $('#unl', c).addEventListener('click', () => start(shuffle(unlearned), 'Öğrenilmemişler'));
  $$('.level-tile', c).forEach((b) => b.addEventListener('click', () => {
    prefs.cardLevel = +b.dataset.level;
    renderCards(c);
  }));
}

/* ================= Kaynak seçimi (Quiz + Yazma) ================= */
function sourceOptions(selected) {
  const studied = WORDS.filter((w) => prog(w)).length;
  const hard = hardWords().length;
  let o = `<option value="all">Tüm kelimeler (${WORDS.length})</option>
    <option value="studied">Çalıştığım kelimeler (${studied})</option>
    <option value="hard">Zorlandığım kelimeler (${hard})</option>`;
  for (let l = 1; l <= LEVELS; l++) {
    const ws = levelWords(l);
    o += `<option value="l${l}">Seviye ${l} (${ws[0].id}–${ws[ws.length - 1].id})</option>`;
  }
  return o.replace(`value="${selected}"`, `value="${selected}" selected`);
}

function hardWords() {
  return WORDS.filter((w) => {
    const p = prog(w);
    return p && (p.lapses > 0 || p.ease < 2.3 || (p.reps === 0 && p.last));
  });
}

function poolFor(src) {
  if (src === 'studied') return WORDS.filter((w) => prog(w));
  if (src === 'hard') return hardWords();
  if (src.startsWith('l')) return levelWords(+src.slice(1));
  return WORDS;
}

function segControl(id, options, value) {
  return `<div class="seg" id="${id}">${options.map(([v, t]) => `<button type="button" data-v="${v}" class="${String(v) === String(value) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
}
function bindSeg(c, id, onChange) {
  $$(`#${id} button`, c).forEach((b) => b.addEventListener('click', () => {
    $$(`#${id} button`, c).forEach((x) => x.classList.toggle('on', x === b));
    onChange(b.dataset.v);
  }));
}

function sessionHead(i, n, score, label) {
  return `<div class="session-head">
      <button class="btn ghost" id="back">← Geri</button>
      <span>${label} ${i + 1} / ${n}</span>
      <span>Puan: <b>${score}</b></span>
    </div>
    <div class="progress"><div style="width:${pct(i, n)}%"></div></div>`;
}

function resultScreen(c, { score, total, wrong, onRetry, onWrong, onBack }) {
  setKeys(null);
  const p = pct(score, total);
  c.innerHTML = `
    <div class="panel summary">
      <div class="big-emoji">${p >= 90 ? '🏆' : p >= 70 ? '🎉' : p >= 50 ? '👍' : '💪'}</div>
      <h2>${score} / ${total} doğru (%${p})</h2>
      <p class="muted">${p >= 90 ? 'Mükemmel!' : p >= 70 ? 'Çok iyi!' : p >= 50 ? 'Fena değil, devam!' : 'Pratik yaptıkça gelişeceksin!'}</p>
      ${wrong.length ? `<p>Yanlış yaptıkların:</p><ul class="wrong-list">${wrong.map((w) => `<li>${speakBtn(w.en, 'sm')} <b>${esc(w.en)}</b> — ${esc(w.tr)}</li>`).join('')}</ul>` : ''}
      <div class="row center mt">
        <button class="btn primary" id="retry">Yeni tur</button>
        ${wrong.length ? '<button class="btn" id="wrongBtn">Yanlışları tekrar et</button>' : ''}
        <button class="btn" id="backBtn">Ayarlar</button>
      </div>
    </div>`;
  $('#retry', c).addEventListener('click', onRetry);
  $('#backBtn', c).addEventListener('click', onBack);
  if (wrong.length) $('#wrongBtn', c).addEventListener('click', () => onWrong(wrong));
}

/* ================= Quiz ================= */
function distractors(w, n, dir) {
  const key = dir === 'en' ? 'tr' : 'en';
  const ok = (x) => x !== w && x[key].toLowerCase() !== w[key].toLowerCase();
  const same = shuffle(WORDS.filter((x) => x.type === w.type && ok(x)));
  const other = shuffle(WORDS.filter((x) => x.type !== w.type && ok(x)));
  const out = [];
  for (const x of [...same, ...other]) {
    if (out.length >= n) break;
    if (!out.some((y) => y[key].toLowerCase() === x[key].toLowerCase())) out.push(x);
  }
  return out;
}

function renderQuiz(c) {
  const p = prefs.quiz;
  c.innerHTML = `
    <h1>✅ Çoktan seçmeli quiz</h1>
    <div class="panel">
      <div class="form-grid">
        <label class="field">Kelime kaynağı<select id="src">${sourceOptions(p.src)}</select></label>
        <label class="field">Yön${segControl('dir', [['en', 'İngilizce → Türkçe'], ['tr', 'Türkçe → İngilizce']], p.dir)}</label>
        <label class="field">Soru sayısı${segControl('cnt', [[10, '10'], [20, '20'], [50, '50']], p.count)}</label>
      </div>
      <div class="mt"><button class="btn primary big" id="start">Başla <kbd>Enter</kbd></button></div>
      <p class="muted mt">İpucu: 1–4 tuşlarıyla şık seç, Enter ile devam et.</p>
    </div>`;
  $('#src', c).addEventListener('change', (e) => { p.src = e.target.value; });
  bindSeg(c, 'dir', (v) => { p.dir = v; });
  bindSeg(c, 'cnt', (v) => { p.count = +v; });
  const start = () => {
    const pool = poolFor(p.src);
    if (!pool.length) return toast('Bu kaynakta henüz kelime yok.');
    runQuiz(c, shuffle(pool).slice(0, p.count), p.dir);
  };
  $('#start', c).addEventListener('click', start);
  setKeys((e) => { if (e.key === 'Enter') start(); });
}

function runQuiz(c, qs, dir) {
  sessionActive = true;
  let i = 0;
  let score = 0;
  const wrong = [];

  function ask() {
    if (i >= qs.length) {
      return resultScreen(c, {
        score, total: qs.length, wrong,
        onRetry: () => runQuiz(c, shuffle(poolFor(prefs.quiz.src)).slice(0, prefs.quiz.count), dir),
        onWrong: (ws) => runQuiz(c, shuffle(ws), dir),
        onBack: () => renderQuiz(c),
      });
    }
    const w = qs[i];
    const opts = shuffle([w, ...distractors(w, 3, dir)]);
    const label = (o) => (dir === 'en' ? o.tr : o.en);
    let answered = false;
    let moved = false;

    c.innerHTML = `
      ${sessionHead(i, qs.length, score, 'Soru')}
      <div class="quiz-q">
        <div class="q-word">${esc(dir === 'en' ? w.en : w.tr)} ${dir === 'en' ? speakBtn(w.en) : ''}</div>
        <div class="type">${typeTr(w.type)}</div>
      </div>
      <div class="options">${opts.map((o, k) => `<button class="opt" data-k="${k}"><kbd>${k + 1}</kbd>${esc(label(o))}</button>`).join('')}</div>
      <div class="feedback" id="fb"></div>`;

    const fbEl = $('#fb', c);
    const next = () => {
      if (moved || !fbEl.isConnected) return;
      moved = true;
      i++;
      ask();
    };
    const pick = (k) => {
      if (answered || k >= opts.length) return;
      answered = true;
      const ok = opts[k] === w;
      $$('.opt', c).forEach((b, j) => {
        b.disabled = true;
        if (opts[j] === w) b.classList.add('correct');
        else if (j === k) b.classList.add('wrong');
      });
      if (document.activeElement) document.activeElement.blur();
      answerWord(w, ok);
      if (ok) score++; else wrong.push(w);
      $('#fb', c).innerHTML = `
        <div class="${ok ? 'ok' : 'no'}">${ok ? '✓ Doğru!' : `✗ Yanlış. Doğru cevap: ${esc(label(w))}`}</div>
        <div class="ex mt">${speakBtn(w.example, 'sm')}<span>${highlight(w.example, w.en)}</span></div>
        <div class="ex-tr">${esc(w.exampleTr)}</div>
        <button class="btn primary mt" id="nextBtn">Devam <kbd>Enter</kbd></button>`;
      $('#nextBtn', c).addEventListener('click', next);
      if (state.settings.autoSpeak || dir === 'tr') speak(w.en);
      if (ok) setTimeout(next, 1400);
    };

    $$('.opt', c).forEach((b) => b.addEventListener('click', () => pick(+b.dataset.k)));
    $('#back', c).addEventListener('click', () => renderQuiz(c));
    setKeys((e) => {
      if (/^[1-4]$/.test(e.key)) pick(+e.key - 1);
      else if (e.key === 'Enter' && answered) { e.preventDefault(); next(); }
    });
    if (dir === 'en' && state.settings.autoSpeak) speak(w.en);
  }
  ask();
}

/* ================= Yazma testi ================= */
function renderWrite(c) {
  const p = prefs.write;
  c.innerHTML = `
    <h1>⌨️ Yazma testi</h1>
    <div class="panel">
      <p class="muted" style="margin-top:0">Türkçe anlamı ve örnek cümlesi verilen kelimenin İngilizcesini yaz.</p>
      <div class="form-grid">
        <label class="field">Kelime kaynağı<select id="src">${sourceOptions(p.src)}</select></label>
        <label class="field">Soru sayısı${segControl('cnt', [[10, '10'], [20, '20'], [50, '50']], p.count)}</label>
      </div>
      <div class="mt"><button class="btn primary big" id="start">Başla <kbd>Enter</kbd></button></div>
    </div>`;
  $('#src', c).addEventListener('change', (e) => { p.src = e.target.value; });
  bindSeg(c, 'cnt', (v) => { p.count = +v; });
  const start = () => {
    const pool = poolFor(p.src);
    if (!pool.length) return toast('Bu kaynakta henüz kelime yok.');
    runWrite(c, shuffle(pool).slice(0, p.count));
  };
  $('#start', c).addEventListener('click', start);
  setKeys((e) => { if (e.key === 'Enter') start(); });
}

function runWrite(c, qs) {
  sessionActive = true;
  let i = 0;
  let score = 0;
  const wrong = [];

  function ask() {
    if (i >= qs.length) {
      return resultScreen(c, {
        score, total: qs.length, wrong,
        onRetry: () => runWrite(c, shuffle(poolFor(prefs.write.src)).slice(0, prefs.write.count)),
        onWrong: (ws) => runWrite(c, shuffle(ws)),
        onBack: () => renderWrite(c),
      });
    }
    const w = qs[i];
    let hints = 0;
    let answered = false;
    let moved = false;
    const blank = blankOut(w.example, w.en);

    c.innerHTML = `
      ${sessionHead(i, qs.length, score, 'Soru')}
      <div class="write-q">
        <div class="big">${esc(w.tr)}</div>
        <div class="type">${typeTr(w.type)} · ${w.en.length} harf</div>
        ${blank ? `<div class="ex">${blank}</div>` : ''}
        <div class="ex-tr">${esc(w.exampleTr)}</div>
        <div class="write-input">
          <input id="ans" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="İngilizcesini yaz...">
          <button class="btn primary" id="check">Kontrol</button>
        </div>
        <div class="hint-text" id="hintText"></div>
        <div class="row center">
          <button class="btn ghost" id="hint">💡 İpucu</button>
          <button class="btn ghost" id="skip">Bilmiyorum</button>
        </div>
        <div class="feedback" id="fb"></div>
      </div>`;

    const input = $('#ans', c);
    input.focus();

    const next = () => {
      if (moved || !c.isConnected) return;
      moved = true;
      i++;
      ask();
    };
    const finish = (ok, given) => {
      answered = true;
      input.disabled = true;
      input.classList.add(ok ? 'ok' : 'no');
      $('#check', c).disabled = true;
      $('#hint', c).disabled = true;
      $('#skip', c).disabled = true;
      input.blur();
      answerWord(w, ok, hints ? 1 : 2);
      if (ok) score++; else wrong.push(w);
      $('#hintText', c).textContent = '';
      $('#fb', c).innerHTML = `
        <div class="${ok ? 'ok' : 'no'}">${ok ? (hints ? '✓ Doğru (ipucuyla)' : '✓ Doğru!') : `✗ ${given ? `“${esc(given)}” yanlış. ` : ''}Doğrusu: ${esc(w.en)}`}</div>
        <div class="ex mt">${speakBtn(w.example, 'sm')}<span>${highlight(w.example, w.en)}</span></div>
        <button class="btn primary mt" id="nextBtn">Devam <kbd>Enter</kbd></button>`;
      $('#nextBtn', c).addEventListener('click', next);
      speak(w.en);
    };
    const check = () => {
      if (answered) return;
      const val = input.value;
      if (!normalize(val)) return input.focus();
      finish(normalize(val) === normalize(w.en), val.trim());
    };
    const hint = () => {
      if (answered) return;
      hints = Math.min(hints + 1, Math.max(1, w.en.length - 1));
      $('#hintText', c).textContent = w.en.split('').map((ch, k) => (k < hints ? ch : '_')).join(' ');
      input.focus();
    };

    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); check(); } });
    $('#check', c).addEventListener('click', check);
    $('#hint', c).addEventListener('click', hint);
    $('#skip', c).addEventListener('click', () => { if (!answered) finish(false, ''); });
    $('#back', c).addEventListener('click', () => renderWrite(c));
    setKeys((e) => { if (e.key === 'Enter' && answered) { e.preventDefault(); next(); } });
  }
  ask();
}

/* ================= Liste ================= */
const listState = { q: '', level: 'all', status: 'all' };

function renderList(c) {
  let levelOpts = '<option value="all">Tüm seviyeler</option>';
  for (let l = 1; l <= LEVELS; l++) levelOpts += `<option value="${l}">Seviye ${l}</option>`;

  c.innerHTML = `
    <h1>📋 Kelime listesi</h1>
    <div class="list-controls">
      <input type="search" id="q" placeholder="İngilizce veya Türkçe ara..." value="${esc(listState.q)}">
      <select id="lvl">${levelOpts}</select>
      <select id="st">
        <option value="all">Tüm durumlar</option>
        <option value="new">Yeni</option>
        <option value="learning">Öğreniliyor</option>
        <option value="learned">Öğrenildi</option>
      </select>
    </div>
    <div class="muted" id="count"></div>
    <div class="panel" style="padding:6px 14px;margin-top:8px">
      <table class="word-table">
        <thead><tr><th>#</th><th>Kelime</th><th>Anlam</th><th class="hide-sm">Örnek</th><th>Durum</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </div>`;
  $('#lvl', c).value = listState.level;
  $('#st', c).value = listState.status;

  const draw = () => {
    const q = normalize(listState.q);
    const rows = WORDS.filter((w) =>
      (listState.level === 'all' || w.level === +listState.level)
      && (listState.status === 'all' || statusOf(w) === listState.status)
      && (!q || w.en.toLowerCase().includes(q) || w.tr.toLocaleLowerCase('tr').includes(listState.q.trim().toLocaleLowerCase('tr'))));
    $('#count', c).textContent = `${rows.length} kelime gösteriliyor`;
    $('#rows', c).innerHTML = rows.map((w) => {
      const s = statusOf(w);
      return `<tr>
        <td class="n">${w.id}</td>
        <td><div class="row" style="gap:6px;flex-wrap:nowrap">${speakBtn(w.en, 'sm')}<span class="en">${esc(w.en)}</span></div><div class="exs">${typeTr(w.type)}</div></td>
        <td>${esc(w.tr)}</td>
        <td class="hide-sm"><div>${highlight(w.example, w.en)}</div><div class="exs">${esc(w.exampleTr)}</div></td>
        <td><span class="badge ${s}">${STATUS_TR[s]}</span></td>
      </tr>`;
    }).join('') || '<tr><td colspan="5" class="center muted">Sonuç bulunamadı.</td></tr>';
  };

  $('#q', c).addEventListener('input', (e) => { listState.q = e.target.value; draw(); });
  $('#lvl', c).addEventListener('change', (e) => { listState.level = e.target.value; draw(); });
  $('#st', c).addEventListener('change', (e) => { listState.status = e.target.value; draw(); });
  draw();
}

/* ================= İstatistik ================= */
function renderStats(c) {
  const cnt = counts();
  const s = state.stats;
  const totalAns = s.correct + s.wrong;
  const days = [];
  for (let k = 6; k >= 0; k--) {
    const t = Date.now() - k * DAY;
    const d = state.stats.daily[dayKey(t)] || { reviews: 0, correct: 0 };
    days.push({ label: k === 0 ? 'Bugün' : WEEKDAYS[new Date(t).getDay()], v: d.reviews, c: d.correct });
  }
  const max = Math.max(1, ...days.map((d) => d.v));
  const activeDays = Object.values(s.daily).filter((d) => d.reviews > 0).length;
  const t = peekToday();

  c.innerHTML = `
    <h1>📊 İstatistikler</h1>
    <div class="grid cols-4">
      <div class="stat"><div class="num" style="color:var(--learned)">${cnt.learned}</div><div class="label">Öğrenilen kelime</div></div>
      <div class="stat"><div class="num" style="color:var(--learning)">${cnt.learning}</div><div class="label">Öğreniliyor</div></div>
      <div class="stat"><div class="num">${cnt.new}</div><div class="label">Henüz görülmedi</div></div>
      <div class="stat"><div class="num">%${pct(s.correct, totalAns)}</div><div class="label">Genel başarı (${s.correct}/${totalAns})</div></div>
      <div class="stat"><div class="num">${currentStreak()} 🔥</div><div class="label">Günlük seri</div></div>
      <div class="stat"><div class="num">${s.bestStreak}</div><div class="label">En uzun seri</div></div>
      <div class="stat"><div class="num">${activeDays}</div><div class="label">Aktif gün</div></div>
      <div class="stat"><div class="num">${t.reviews}</div><div class="label">Bugünkü cevap (${t.newWords} yeni)</div></div>
    </div>

    <h2>Son 7 gün</h2>
    <div class="panel">
      <div class="chart">
        ${days.map((d) => `<div class="bar-wrap" title="${d.c} doğru / ${d.v} cevap">
          <span class="v">${d.v}</span>
          <div class="bar" style="height:${(d.v / max) * 100}%"></div>
          <span class="d">${d.label}</span>
        </div>`).join('')}
      </div>
    </div>

    <h2>Genel ilerleme</h2>
    <div class="panel">${statusBar(cnt, WORDS.length)}</div>

    <h2>Seviye bazında</h2>
    ${levelGrid()}

    <h2>En çok zorlandığın kelimeler</h2>
    <div class="panel">${hardestList()}</div>`;

  $$('.level-tile', c).forEach((b) => b.addEventListener('click', () => {
    prefs.cardLevel = +b.dataset.level;
    location.hash = '#kartlar';
  }));
}

function hardestList() {
  const ws = WORDS.filter((w) => prog(w) && (prog(w).lapses > 0 || prog(w).ease < 2.5))
    .sort((a, b) => prog(b).lapses - prog(a).lapses || prog(a).ease - prog(b).ease)
    .slice(0, 10);
  if (!ws.length) return '<p class="muted center" style="margin:0">Henüz zorlandığın bir kelime yok. 👏</p>';
  return `<table class="word-table"><tbody>${ws.map((w) => `<tr>
    <td><div class="row" style="gap:6px;flex-wrap:nowrap">${speakBtn(w.en, 'sm')}<span class="en">${esc(w.en)}</span></div></td>
    <td>${esc(w.tr)}</td>
    <td class="muted">${prog(w).lapses} kez unutuldu</td></tr>`).join('')}</tbody></table>`;
}

/* ================= Ayarlar ================= */
function renderSettings(c) {
  const st = state.settings;
  c.innerHTML = `
    <h1>⚙️ Ayarlar</h1>
    <div class="panel">
      <div class="setting">
        <div><b>Günlük yeni kelime sayısı</b><div class="d">Günlük tekrara her gün eklenecek yeni kelime sayısı.</div></div>
        <input type="number" id="dailyNew" min="1" max="200" value="${st.dailyNew}" style="width:90px">
      </div>
      <div class="setting">
        <div><b>Otomatik seslendirme</b><div class="d">Kart veya soru açıldığında kelimeyi otomatik oku.</div></div>
        <input type="checkbox" class="switch" id="autoSpeak" ${st.autoSpeak ? 'checked' : ''}>
      </div>
      <div class="setting">
        <div><b>Konuşma hızı</b><div class="d">Telaffuz hızı: <span id="rateVal">${st.rate}</span>x</div></div>
        <div class="row"><input type="range" id="rate" min="0.5" max="1.3" step="0.1" value="${st.rate}"><button class="btn" id="testVoice">🔊 Dene</button></div>
      </div>
      <div class="setting">
        <div><b>Karanlık mod</b><div class="d">Göz yormayan koyu tema.</div></div>
        <input type="checkbox" class="switch" id="dark" ${st.theme === 'dark' ? 'checked' : ''}>
      </div>
    </div>

    <h2>Veri</h2>
    <div class="panel">
      <div class="setting">
        <div><b>Yedeği dışa aktar</b><div class="d">İlerlemeni JSON dosyası olarak indir.</div></div>
        <button class="btn" id="export">⬇️ İndir</button>
      </div>
      <div class="setting">
        <div><b>Yedeği içe aktar</b><div class="d">Daha önce indirdiğin yedeği yükle.</div></div>
        <label class="btn">⬆️ Yükle<input type="file" id="import" accept="application/json,.json" hidden></label>
      </div>
      <div class="setting">
        <div><b>İlerlemeyi sıfırla</b><div class="d">Tüm ilerleme ve istatistikler silinir. Geri alınamaz!</div></div>
        <button class="btn danger" id="reset">Sıfırla</button>
      </div>
    </div>
    <p class="muted center mt">İlerlemen bu tarayıcıda otomatik olarak kaydedilir.</p>`;

  $('#dailyNew', c).addEventListener('change', (e) => {
    st.dailyNew = Math.min(200, Math.max(1, parseInt(e.target.value, 10) || 20));
    e.target.value = st.dailyNew;
    saveSettings();
    toast('Kaydedildi');
  });
  $('#autoSpeak', c).addEventListener('change', (e) => { st.autoSpeak = e.target.checked; saveSettings(); });
  $('#rate', c).addEventListener('input', (e) => {
    st.rate = +e.target.value;
    $('#rateVal', c).textContent = st.rate;
    saveSettings();
  });
  $('#testVoice', c).addEventListener('click', () => speak('Hello! Welcome to your English lessons.'));
  $('#dark', c).addEventListener('change', (e) => { st.theme = e.target.checked ? 'dark' : 'light'; saveSettings(); applyTheme(); });

  $('#export', c).addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `kelime1000-yedek-${dayKey()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('#import', c).addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result);
        if (!data || typeof data.progress !== 'object') throw new Error('format');
        state = mergeState(data);
        save();
        applyTheme();
        toast('Yedek yüklendi ✓');
        renderSettings(c);
      } catch (err) {
        toast('Geçersiz yedek dosyası');
      }
    };
    r.readAsText(f);
  });
  $('#reset', c).addEventListener('click', async () => {
    const msg = account.user
      ? 'Hesabındaki tüm ilerleme (tüm cihazlarda) silinecek. Emin misin?'
      : 'Tüm ilerlemen silinecek. Emin misin?';
    if (!confirm(msg)) return;
    if (account.user) {
      try {
        clearTimeout(syncTimer);
        await api('/api/state', { method: 'DELETE' });
      } catch (e) {
        return toast(`Sıfırlanamadı: ${e.message}`);
      }
    }
    const settings = state.settings;
    state = defaultState();
    state.settings = settings;
    save();
    toast('İlerleme sıfırlandı');
  });
}

/* ================= Hesap ================= */
let authTab = 'login';

function renderAccount(c) {
  if (!account.checked) {
    c.innerHTML = '<div class="panel center muted">Yükleniyor…</div>';
    return;
  }
  if (!account.available) {
    c.innerHTML = `
      <h1>👤 Hesap</h1>
      <div class="panel">
        <b>Üyelik sistemi şu anda kullanılamıyor.</b>
        <p class="muted">${esc(account.error || '')}</p>
        <p class="muted" style="margin-bottom:0">Siteyi üye olmadan kullanmaya devam edebilirsin; ilerlemen bu tarayıcıda saklanır.</p>
      </div>`;
    return;
  }
  if (account.user) return renderProfile(c);

  const isReg = authTab === 'register';
  const hasLocal = Object.keys(state.progress).length > 0;
  c.innerHTML = `
    <h1>👤 ${isReg ? 'Üye ol' : 'Giriş yap'}</h1>
    <div class="panel auth-box">
      ${segControl('authTab', [['login', 'Giriş yap'], ['register', 'Üye ol']], authTab)}
      <form id="authForm" class="auth-form" autocomplete="on">
        <label class="field">Kullanıcı adı
          <input type="text" id="username" name="username" autocomplete="username" required minlength="3" maxlength="20" autocapitalize="off" spellcheck="false">
        </label>
        <label class="field">Şifre
          <input type="password" id="password" name="password" autocomplete="${isReg ? 'new-password' : 'current-password'}" required minlength="${isReg ? 6 : 1}">
        </label>
        ${isReg ? `<label class="field">Şifre (tekrar)
          <input type="password" id="password2" autocomplete="new-password" required minlength="6">
        </label>` : ''}
        <div class="form-error" id="authError"></div>
        <button class="btn primary big" type="submit" id="authBtn">${isReg ? 'Üye ol' : 'Giriş yap'}</button>
      </form>
      ${isReg ? '<p class="muted small">Kullanıcı adı 3-20 karakter olmalı (harf, rakam, . - _). Şifre en az 6 karakter.</p>' : ''}
      ${hasLocal ? `<p class="muted small">ℹ️ Bu tarayıcıdaki mevcut ilerlemen (${Object.keys(state.progress).length} kelime) ${isReg ? 'yeni hesabına' : 'hesabına'} aktarılacak.</p>` : ''}
    </div>`;

  bindSeg(c, 'authTab', (v) => { authTab = v; renderAccount(c); });
  $('#username', c).focus();
  $('#authForm', c).addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('#username', c).value.trim();
    const password = $('#password', c).value;
    const errEl = $('#authError', c);
    errEl.textContent = '';
    if (isReg && password !== $('#password2', c).value) {
      errEl.textContent = 'Şifreler birbiriyle aynı değil.';
      return;
    }
    const btn = $('#authBtn', c);
    btn.disabled = true;
    btn.textContent = 'Lütfen bekle…';
    try {
      const r = await api(`/api/${isReg ? 'register' : 'login'}`, { method: 'POST', body: { username, password } });
      account.user = r.user;
      updateAccountUI();
      await syncNow();
      toast(isReg ? `Hoş geldin, ${r.user.username}! 🎉` : `Tekrar hoş geldin, ${r.user.username}!`);
      location.hash = '#panel';
      route();
    } catch (err) {
      errEl.textContent = err.message;
      btn.disabled = false;
      btn.textContent = isReg ? 'Üye ol' : 'Giriş yap';
    }
  });
}

function renderProfile(c) {
  const u = account.user;
  const cnt = counts();
  const s = state.stats;
  const totalAns = s.correct + s.wrong;
  c.innerHTML = `
    <h1>👤 ${esc(u.username)}</h1>
    <p class="muted">Üyelik tarihi: ${new Date(u.createdAt).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}</p>

    <div class="grid cols-4">
      <div class="stat"><div class="num" style="color:var(--learned)">${cnt.learned}</div><div class="label">Öğrenilen kelime</div></div>
      <div class="stat"><div class="num" style="color:var(--learning)">${cnt.learning}</div><div class="label">Öğreniliyor</div></div>
      <div class="stat"><div class="num">%${pct(s.correct, totalAns)}</div><div class="label">Başarı oranı</div></div>
      <div class="stat"><div class="num">${currentStreak()} 🔥</div><div class="label">Günlük seri</div></div>
    </div>
    <div class="panel mt">
      <div class="row" style="justify-content:space-between;margin-bottom:10px">
        <b>${cnt.learned + cnt.learning} / ${WORDS.length} kelime çalışıldı</b>
        <a href="#istatistik">Tüm istatistikler →</a>
      </div>
      ${statusBar(cnt, WORDS.length)}
    </div>

    <h2>Eşitleme</h2>
    <div class="panel">
      <div class="setting">
        <div><b>İlerlemen hesabına kaydediliyor</b><div class="d" id="syncStatus"></div></div>
        <button class="btn" id="syncBtn">🔄 Şimdi eşitle</button>
      </div>
      <p class="muted small" style="margin-bottom:0">Başka bir cihazda aynı kullanıcı adıyla giriş yaptığında kaldığın yerden devam edersin.</p>
    </div>

    <h2>Şifre değiştir</h2>
    <form class="panel auth-form" id="pwForm">
      <label class="field">Mevcut şifre<input type="password" id="pwCur" autocomplete="current-password" required></label>
      <label class="field">Yeni şifre<input type="password" id="pwNew" autocomplete="new-password" required minlength="6"></label>
      <div class="form-error" id="pwError"></div>
      <div><button class="btn" type="submit">Şifreyi değiştir</button></div>
    </form>

    <h2>Oturum</h2>
    <div class="panel">
      <div class="setting">
        <div><b>Çıkış yap</b><div class="d">İlerlemen hesabında kalır; bu tarayıcıdaki kopya silinir.</div></div>
        <button class="btn" id="logout">Çıkış yap</button>
      </div>
      <div class="setting">
        <div><b>Hesabı sil</b><div class="d">Hesabın ve tüm ilerlemen kalıcı olarak silinir.</div></div>
        <button class="btn danger" id="delete">Hesabı sil</button>
      </div>
    </div>`;

  updateSyncStatus();
  $('#syncBtn', c).addEventListener('click', async () => {
    await syncNow();
    if (account.user) renderProfile(c);
    toast('Eşitlendi ✓');
  });

  $('#pwForm', c).addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#pwError', c);
    errEl.textContent = '';
    try {
      await api('/api/password', { method: 'POST', body: { current: $('#pwCur', c).value, next: $('#pwNew', c).value } });
      e.target.reset();
      toast('Şifren değiştirildi ✓');
    } catch (err) {
      errEl.textContent = err.message;
    }
  });

  $('#logout', c).addEventListener('click', async () => {
    await syncNow();
    try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* yine de çıkış yap */ }
    account.user = null;
    account.lastSync = null;
    resetLocalState();
    updateAccountUI();
    toast('Çıkış yapıldı');
    route();
  });

  $('#delete', c).addEventListener('click', async () => {
    const password = prompt('Hesabını silmek için şifreni gir. Bu işlem geri alınamaz!');
    if (!password) return;
    try {
      clearTimeout(syncTimer);
      await api('/api/me', { method: 'DELETE', body: { password } });
      account.user = null;
      account.lastSync = null;
      resetLocalState();
      updateAccountUI();
      toast('Hesabın silindi');
      route();
    } catch (err) {
      toast(err.message);
    }
  });
}

/* ================= Başlat ================= */
applyTheme();
updateAccountUI();
route();
initAccount();
