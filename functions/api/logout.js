import { json, handle, getDb, sessionTokenHash, clearCookie } from '../_shared.js';

export const onRequestPost = handle(async ({ request, env }) => {
  const DB = await getDb(env);
  const th = await sessionTokenHash(request);
  if (th) await DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(th).run();
  return json({ ok: true }, 200, { 'set-cookie': clearCookie });
});
