import { json } from './shared.js';
import * as register from './api/register.js';
import * as login from './api/login.js';
import * as logout from './api/logout.js';
import * as me from './api/me.js';
import * as password from './api/password.js';
import * as state from './api/state.js';

const routes = {
  '/api/register': register,
  '/api/login': login,
  '/api/logout': logout,
  '/api/me': me,
  '/api/password': password,
  '/api/state': state,
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      const mod = routes[url.pathname.replace(/\/+$/, '')];
      if (!mod) return json({ error: 'Bulunamadı.' }, 404);
      const m = request.method.toUpperCase();
      const handler = mod[`onRequest${m[0]}${m.slice(1).toLowerCase()}`];
      if (!handler) return json({ error: 'Bu yöntem desteklenmiyor.' }, 405);
      return handler({ request, env, ctx });
    }

    // Statik dosyalar (public/ klasörü)
    return env.ASSETS.fetch(request);
  },
};
