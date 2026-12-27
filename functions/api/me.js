import {
  HttpError, json, handle, readJson, getDb, currentUser, requireUser, verifyPassword, publicUser, clearCookie,
} from '../_shared.js';

// Oturumdaki kullanıcıyı döndürür (giriş yapılmamışsa user: null).
export const onRequestGet = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const user = await currentUser(request, DB);
  return json({ user: user ? publicUser(user) : null });
});

// Hesabı ve tüm verilerini siler. Şifre onayı gerekir.
export const onRequestDelete = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const user = await requireUser(request, DB);
  const { password } = await readJson(request);
  if (typeof password !== 'string' || !(await verifyPassword(user, password))) {
    throw new HttpError(403, 'Şifre hatalı.');
  }
  await DB.batch([
    DB.prepare('DELETE FROM user_state WHERE user_id = ?').bind(user.id),
    DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': clearCookie });
});
