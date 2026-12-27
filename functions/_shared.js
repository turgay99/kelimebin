// Pages Functions için ortak yardımcılar (bu dosya bir rota değildir).

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function handle(fn) {
  return async (ctx) => {
    try {
      return await fn(ctx);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Sunucu hatası. Lütfen daha sonra tekrar deneyin.' }, 500);
    }
  };
}

export async function readJson(request, maxBytes = 1_000_000) {
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Gönderilen veri çok büyük.');
  try {
    const data = JSON.parse(text || '{}');
    if (!data || typeof data !== 'object') throw new Error('not object');
    return data;
  } catch {
    throw new HttpError(400, 'Geçersiz istek.');
  }
}

/* ---------- Veritabanı ---------- */
let schemaReady = false;

export async function getDb(env) {
  if (!env.DB) throw new HttpError(503, 'Veritabanı bağlı değil. Cloudflare Pages ayarlarında "DB" adlı D1 bağlamasını ekleyin.');
  if (!schemaReady) {
    await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        pass_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)'),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS user_state (
        user_id INTEGER PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`),
    ]);
    schemaReady = true;
  }
  return env.DB;
}

/* ---------- Kripto ---------- */
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => new Uint8Array(hex.match(/../g).map((h) => parseInt(h, 16)));

export function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return toHex(a);
}

export async function sha256(text) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: 100000 },
    key,
    256,
  );
  return toHex(bits);
}

export function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function verifyPassword(user, password) {
  return safeEqual(await hashPassword(password, user.salt), user.pass_hash);
}

/* ---------- Doğrulama ---------- */
export function validateUsername(username) {
  if (typeof username !== 'string' || !/^[A-Za-z0-9_.-]{3,20}$/.test(username)) {
    throw new HttpError(400, 'Kullanıcı adı 3-20 karakter olmalı; sadece harf, rakam, nokta, tire ve alt çizgi içerebilir.');
  }
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 6 || password.length > 100) {
    throw new HttpError(400, 'Şifre en az 6 karakter olmalı.');
  }
}

/* ---------- Oturum ---------- */
const SESSION_DAYS = 30;
const DAY_MS = 86400000;

function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export async function createSession(DB, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await DB.batch([
    DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), userId, now + SESSION_DAYS * DAY_MS),
  ]);
  return `sid=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export const clearCookie = 'sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';

export async function sessionTokenHash(request) {
  const token = getCookie(request, 'sid');
  return token ? sha256(token) : null;
}

export async function currentUser(request, DB) {
  const th = await sessionTokenHash(request);
  if (!th) return null;
  return DB.prepare(
    `SELECT u.id, u.username, u.created_at, u.pass_hash, u.salt
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(th, Date.now()).first();
}

export async function requireUser(request, DB) {
  const user = await currentUser(request, DB);
  if (!user) throw new HttpError(401, 'Oturum açmanız gerekiyor.');
  return user;
}

export const publicUser = (u) => ({ username: u.username, createdAt: u.created_at });

/* ---------- İlerleme birleştirme (app.js içindeki mergeStates ile aynı) ---------- */
export function mergeStates(a, b) {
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

export function isValidState(s) {
  return !!s && typeof s === 'object' && !Array.isArray(s)
    && (!s.progress || (typeof s.progress === 'object' && !Array.isArray(s.progress)));
}
