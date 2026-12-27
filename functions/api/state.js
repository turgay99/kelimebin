import { HttpError, json, handle, readJson, getDb, requireUser, mergeStates, isValidState } from '../_shared.js';

async function loadState(DB, userId) {
  const row = await DB.prepare('SELECT data, updated_at FROM user_state WHERE user_id = ?').bind(userId).first();
  return row ? { state: JSON.parse(row.data), updatedAt: row.updated_at } : { state: null, updatedAt: null };
}

// Kayıtlı ilerlemeyi getirir.
export const onRequestGet = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const user = await requireUser(request, DB);
  return json(await loadState(DB, user.id));
});

// Gelen ilerlemeyi kayıtlı olanla birleştirir, kaydeder ve birleşmiş hâlini döndürür.
export const onRequestPut = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const user = await requireUser(request, DB);
  const body = await readJson(request);
  if (!isValidState(body.state)) throw new HttpError(400, 'Geçersiz ilerleme verisi.');

  const { state: stored } = await loadState(DB, user.id);
  const merged = mergeStates(stored, body.state);
  const now = Date.now();
  await DB.prepare(
    `INSERT INTO user_state (user_id, data, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  ).bind(user.id, JSON.stringify(merged), now).run();

  return json({ state: merged, updatedAt: now });
});

// İlerlemeyi sıfırlar.
export const onRequestDelete = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const user = await requireUser(request, DB);
  await DB.prepare('DELETE FROM user_state WHERE user_id = ?').bind(user.id).run();
  return json({ ok: true });
});
