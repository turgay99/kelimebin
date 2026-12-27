import { HttpError, json, handle, readJson, getDb, verifyPassword, createSession, publicUser } from '../_shared.js';

export const onRequestPost = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const { username, password } = await readJson(request);
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    throw new HttpError(400, 'Kullanıcı adı ve şifre gerekli.');
  }

  const user = await DB.prepare('SELECT id, username, pass_hash, salt, created_at FROM users WHERE username = ?')
    .bind(username.trim())
    .first();
  if (!user || !(await verifyPassword(user, password))) {
    throw new HttpError(401, 'Kullanıcı adı veya şifre hatalı.');
  }

  const cookie = await createSession(DB, user.id);
  return json({ user: publicUser(user) }, 200, { 'set-cookie': cookie });
});
