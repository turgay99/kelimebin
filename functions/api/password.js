import {
  HttpError, json, handle, readJson, getDb, requireUser, verifyPassword, validatePassword,
  randomHex, hashPassword, sessionTokenHash,
} from '../_shared.js';

export const onRequestPost = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const user = await requireUser(request, DB);
  const { current, next } = await readJson(request);
  if (typeof current !== 'string' || !(await verifyPassword(user, current))) {
    throw new HttpError(403, 'Mevcut şifre hatalı.');
  }
  validatePassword(next);

  const salt = randomHex(16);
  const passHash = await hashPassword(next, salt);
  const th = await sessionTokenHash(request);
  await DB.batch([
    DB.prepare('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?').bind(passHash, salt, user.id),
    // Diğer cihazlardaki oturumları kapat, bu oturum açık kalsın.
    DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(user.id, th),
  ]);
  return json({ ok: true });
});
