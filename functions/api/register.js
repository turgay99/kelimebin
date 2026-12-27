import {
  HttpError, json, handle, readJson, getDb, randomHex, hashPassword,
  validateUsername, validatePassword, createSession, publicUser,
} from '../_shared.js';

export const onRequestPost = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const { username, password } = await readJson(request);
  validateUsername(username);
  validatePassword(password);

  const salt = randomHex(16);
  const passHash = await hashPassword(password, salt);
  const now = Date.now();

  let result;
  try {
    result = await DB.prepare('INSERT INTO users (username, pass_hash, salt, created_at) VALUES (?, ?, ?, ?)')
      .bind(username, passHash, salt, now)
      .run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Bu kullanıcı adı zaten alınmış.');
    throw e;
  }

  const userId = result.meta.last_row_id;
  const cookie = await createSession(DB, userId);
  return json({ user: publicUser({ username, created_at: now }) }, 201, { 'set-cookie': cookie });
});
