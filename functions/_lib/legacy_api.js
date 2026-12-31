/**
 * Jasna-LTX API —— Cloudflare Pages Functions（同域 /api/*）
 * 数据存 KV 绑定 LTX_KV
 */
import { claimResources } from './orig_api.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS,
    },
  });
}

function err(reason, status = 400, extra) {
  return json(Object.assign({ ok: false, reason }, extra || {}), status);
}

async function readJSON(request) {
  try {
    return await request.json();
  } catch (e) {
    return {};
  }
}

function str(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max || 2000);
}

async function listKeys(KV, prefix) {
  const out = [];
  let cursor = null;
  for (let i = 0; i < 20; i++) {
    const page = await KV.list(cursor ? { prefix, cursor } : { prefix });
    for (const k of page.keys) out.push(k.name);
    if (page.list_complete) break;
    cursor = page.cursor;
  }
  return out;
}

async function listItems(KV, prefix) {
  const keys = await listKeys(KV, prefix);
  const items = [];
  for (const k of keys) {
    const v = await KV.get(k, 'json');
    if (v) items.push(v);
  }
  return items;
}

// ---------- auth: own Cloudflare KV account system (email + password + recovery code) ----------
const AUTH_SID = 'ltx_sid';
const AUTH_TTL = 60 * 60 * 24 * 30;
const AUTH_ITERS = 100000;

function authB64uFromBytes(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function authBytesFromB64u(v) {
  let s = String(v || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function authPasswordHash(password, saltBytes, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: Number(iterations) || AUTH_ITERS, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

async function authShaB64(text) {
  return authB64uFromBytes(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

function authCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

function authCookieHeader(name, value, maxAge, secure) {
  return name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secure ? '; Secure' : '');
}

function authWithCookie(data, status, cookie) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...CORS,
  };
  if (cookie) headers['Set-Cookie'] = cookie;
  return new Response(JSON.stringify(data), { status, headers });
}

function authNormEmail(v) {
  return String(v == null ? '' : v).trim().toLowerCase();
}

function authValidEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 120;
}

function authNormRecovery(v) {
  return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function authMakeRecovery() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rnd = crypto.getRandomValues(new Uint8Array(24));
  let s = '';
  for (const n of rnd) s += abc[n % abc.length];
  return s.replace(/(.{4})(?=.)/g, '$1-');
}

function authPublicUser(u) {
  return { email: u.email, created_at: u.created_at || null };
}

async function authSession(KV, email) {
  const token = authB64uFromBytes(crypto.getRandomValues(new Uint8Array(32)));
  await KV.put('auth:sess:' + token, JSON.stringify({ email, exp: Date.now() + AUTH_TTL * 1000 }), { expirationTtl: AUTH_TTL });
  return token;
}

async function authRoute(path, method, request, env, KV, url) {
  if (path.indexOf('/api/auth/') !== 0) return null;
  const secure = url.protocol === 'https:';
  const setSid = (token) => authCookieHeader(AUTH_SID, token, AUTH_TTL, secure);
  const clearSid = () => authCookieHeader(AUTH_SID, '', 0, secure);

  if (path === '/api/auth/me' && method === 'GET') {
    const sid = authCookie(request, AUTH_SID);
    if (!sid) return json({ ok: true, data: { user: null } });
    const sess = await KV.get('auth:sess:' + sid, 'json');
    if (!sess || !sess.email || Number(sess.exp) <= Date.now()) {
      if (sess) await KV.delete('auth:sess:' + sid);
      return json({ ok: true, data: { user: null } });
    }
    const u = await KV.get('auth:user:' + sess.email, 'json');
    return json({ ok: true, data: { user: u ? authPublicUser(u) : null } });
  }

  if (path === '/api/auth/register' && method === 'POST') {
    const b = await readJSON(request);
    const email = authNormEmail(b.email);
    const password = String(b.password == null ? '' : b.password);
    if (!authValidEmail(email)) return err('请输入有效的邮箱地址', 400);
    if (password.length < 8) return err('密码至少需要 8 位', 400);
    if (password.length > 200) return err('密码过长', 400);
    if (await KV.get('auth:user:' + email)) return err('该邮箱已注册，请直接登录', 409);

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await authPasswordHash(password, salt, AUTH_ITERS);
    const recovery = authMakeRecovery();
    const recCode = authNormRecovery(recovery);
    const recHash = await authShaB64('ltx-recovery-v1:' + recCode);
    const user = {
      email,
      salt: authB64uFromBytes(salt),
      hash: authB64uFromBytes(hash),
      iters: AUTH_ITERS,
      created_at: new Date().toISOString(),
      recovery_hash: recHash,
    };
    await KV.put('auth:user:' + email, JSON.stringify(user));
    await KV.put('auth:rec:' + recHash, email);
    const token = await authSession(KV, email);
    return authWithCookie({ ok: true, data: { user: authPublicUser(user), recovery } }, 200, setSid(token));
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const b = await readJSON(request);
    const email = authNormEmail(b.email);
    const password = String(b.password == null ? '' : b.password);
    if (!authValidEmail(email) || !password) return err('请输入邮箱和密码', 400);
    const u = await KV.get('auth:user:' + email, 'json');
    if (!u) return err('邮箱或密码错误', 401);
    let got;
    try { got = await authPasswordHash(password, authBytesFromB64u(u.salt), u.iters); } catch (e) { return err('邮箱或密码错误', 401); }
    const want = authBytesFromB64u(u.hash);
    let diff = got.length === want.length ? 0 : 1;
    for (let i = 0; i < Math.min(got.length, want.length); i++) diff |= got[i] ^ want[i];
    if (diff !== 0) return err('邮箱或密码错误', 401);
    const token = await authSession(KV, email);
    return authWithCookie({ ok: true, data: { user: authPublicUser(u) } }, 200, setSid(token));
  }

  if (path === '/api/auth/recover' && method === 'POST') {
    const b = await readJSON(request);
    const code = authNormRecovery(b.recovery || b.code);
    if (!code) return err('请输入恢复码', 400);
    const recHash = await authShaB64('ltx-recovery-v1:' + code);
    const email = await KV.get('auth:rec:' + recHash);
    if (!email) return err('恢复码无效', 400);
    const u = await KV.get('auth:user:' + email, 'json');
    if (!u) return err('账号不存在', 404);
    const token = await authSession(KV, email);
    return authWithCookie({ ok: true, data: { user: authPublicUser(u) } }, 200, setSid(token));
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const sid = authCookie(request, AUTH_SID);
    if (sid) await KV.delete('auth:sess:' + sid);
    return authWithCookie({ ok: true, data: { ok: true } }, 200, clearSid());
  }

  return err('not found', 404);
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  let path = url.pathname;
  if (path.length > 1) path = path.replace(/\/+$/, '');
  const method = request.method;

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const KV = env && env.LTX_KV;
  if (!KV) return err('kv binding missing', 500);

  try {
    const authRes = await authRoute(path, method, request, env, KV, url);
    if (authRes) return authRes;

    if (path === '/api/legacy/resources/claim' && method === 'POST') {
      const b = await readJSON(request);
      const result = await claimResources(request, env, b);
      return json(result.data, result.status || 200);
    }

    if ((path === '/api/status' || path === '/api/legacy/status') && method === 'GET') {
      const c = await listKeys(KV, 'comment:');
      const s = await listKeys(KV, 'submission:');
      const f = await listKeys(KV, 'feedback:');
      let updatedAt = new Date().toISOString();
      try {
        const mr = await fetch(new URL('/data/movies-manifest.json', url.origin), { cf: { cacheTtl: 0 }, headers: { 'Cache-Control': 'no-cache' } });
        if (mr.ok) { const mj = await mr.json(); if (mj && mj.updated_at) updatedAt = mj.updated_at; }
      } catch (e) {}
      return json({
        ok: true,
        status: 'ok',
        data: {
          comments: c.length,
          submissions: s.length,
          feedback: f.length,
          updated_at: updatedAt,
          backend: 'pages-functions',
        },
      });
    }

    if (path === '/api/comments' && method === 'GET') {
      const code = str(url.searchParams.get('code') || url.searchParams.get('movie')
      || url.searchParams.get('id') || '', 64).toUpperCase();
      const client = str(url.searchParams.get('client'), 128);
      if (!code) return err('missing code');
      const items = await listItems(KV, 'comment:' + code + ':');
      items.sort((a, b) => Number(a.id) - Number(b.id));
      const out = items.map((v) => {
        const liked = Array.isArray(v.liked) ? v.liked : [];
        return Object.assign({}, v, {
          likes: liked.length,
          liked: client ? liked.indexOf(client) !== -1 : false,
          mine: client ? v.client === client : false,
        });
      });
      return json({ ok: true, data: { items: out } });
    }

    if (path === '/api/comments' && method === 'POST') {
      const b = await readJSON(request);
      const code = str(b.code || b.movie || b.id || '', 64).toUpperCase();
      const body = str(b.body, 1000);
      const client = str(b.client, 128) || 'anon';
      if (!code || !body) return err('missing code or body');

      const cdKey = 'cooldown:' + client;
      const last = await KV.get(cdKey);
      if (last) {
        const left = 60000 - (Date.now() - Number(last));
        if (left > 0) {
          const sec = Math.ceil(left / 1000);
          return err('cooldown', 429, { retryAfter: sec, retry_after: sec });
        }
      }

      const id = Date.now();
      const item = {
        id, code, body, client,
        likes: 0, liked: [],
        created_at: new Date().toISOString(),
        hp: str(b.hp, 200),
      };
      await KV.put('comment:' + code + ':' + id, JSON.stringify(item));
      await KV.put('idx:comment:' + id, 'comment:' + code + ':' + id);
      await KV.put(cdKey, String(Date.now()), { expirationTtl: 120 });
      return json({ ok: true, data: { item: Object.assign({}, item, { liked: false, mine: true }) } });
    }

    if (path === '/api/comments/like' && method === 'POST') {
      const b = await readJSON(request);
      const id = str(b.id, 40);
      const client = str(b.client, 128) || 'anon';
      if (!id) return err('missing id');
      const fullKey = await KV.get('idx:comment:' + id);
      if (!fullKey) return err('gone', 404);
      const item = await KV.get(fullKey, 'json');
      if (!item) return err('gone', 404);
      const liked = Array.isArray(item.liked) ? item.liked.slice() : [];
      const i = liked.indexOf(client);
      if (!!b.like && i === -1) liked.push(client);
      if (!b.like && i !== -1) liked.splice(i, 1);
      item.liked = liked;
      item.likes = liked.length;
      await KV.put(fullKey, JSON.stringify(item));
      return json({ ok: true, data: { id: item.id, likes: item.likes, liked: liked.indexOf(client) !== -1 } });
    }

    if (path === '/api/comments/delete' && method === 'POST') {
      const b = await readJSON(request);
      const id = str(b.id, 40);
      const client = str(b.client, 128);
      if (!id) return err('missing id');
      if (!client) return err('missing client', 401);
      const idxKey = 'idx:comment:' + id;
      const fullKey = await KV.get(idxKey);
      if (!fullKey) return err('gone', 404);
      const item = await KV.get(fullKey, 'json');
      if (!item) return err('gone', 404);
      if (item.client !== client) return err('forbidden', 401);
      await KV.delete(fullKey);
      await KV.delete(idxKey);
      return json({ ok: true, data: { deleted: true, id: item.id } });
    }

    if (path === '/api/submissions' && method === 'GET') {
      const items = await listItems(KV, 'submission:');
      items.sort((a, b) => Number(a.id) - Number(b.id));
      return json({ ok: true, data: { items } });
    }

    if (path === '/api/submissions' && method === 'POST') {
      const b = await readJSON(request);
      let list = [];
      if (Array.isArray(b)) list = b;
      else if (Array.isArray(b.items)) list = b.items;
      else if (Array.isArray(b.list)) list = b.list;
      else list = [b];
      const client = str(b.client, 128) || 'anon';
      const ids = [];
      for (const raw of list.slice(0, 20)) {
        const code = str(raw && (raw.code || raw.value), 64).toUpperCase();
        if (!code) continue;
        const id = Date.now() + ids.length;
        const item = {
          id, code,
          title: str(raw && raw.title, 300),
          link: str(raw && raw.link, 1000),
          note: str(raw && raw.note, 500),
          client,
          status: 'pending',
          created_at: new Date().toISOString(),
        };
        await KV.put('submission:' + id, JSON.stringify(item));
        ids.push(id);
      }
      if (!ids.length) return err('missing code');
      return json({ ok: true, data: { ids } });
    }

    if (path === '/api/submissions/block' && method === 'POST') {
      const b = await readJSON(request);
      const voter = str(b.voter || b.client, 128);
      if (!voter) return err('missing voter');
      const blocked = b.blocked === undefined ? true : !!b.blocked;
      if (blocked) await KV.put('block:' + voter, '1', { expirationTtl: 2592000 });
      else await KV.delete('block:' + voter);
      return json({ ok: true, data: { voter, blocked } });
    }

    if (path === '/api/feedback' && method === 'GET') {
      const items = await listItems(KV, 'feedback:');
      items.sort((a, b) => Number(a.id) - Number(b.id));
      return json({ ok: true, data: { items } });
    }

    if (path === '/api/feedback' && method === 'POST') {
      const b = await readJSON(request);
      const body = str(b.body || b.message || b.content, 2000);
      const client = str(b.client, 128) || 'anon';
      if (!body) return err('missing body');
      const id = Date.now();
      const item = {
        id,
        kind: str(b.kind || b.type, 40) || 'feedback',
        body,
        contact: str(b.contact, 200),
        client,
        status: 'new',
        created_at: new Date().toISOString(),
      };
      await KV.put('feedback:' + id, JSON.stringify(item));
      return json({ ok: true, data: { item } });
    }

    if (path === '/api/feedback/review' && method === 'POST') {
      const b = await readJSON(request);
      const actions = Array.isArray(b.actions) ? b.actions : [];
      const done = [];
      for (const a of actions.slice(0, 50)) {
        const id = str(a && (a.id || a.key), 40);
        if (!id) continue;
        const key = 'feedback:' + id;
        const item = await KV.get(key, 'json');
        if (!item) { done.push({ id, status: 'gone' }); continue; }
        const action = str(a.action, 20) || 'keep';
        if (action === 'delete') {
          await KV.delete(key);
          done.push({ id, status: 'deleted' });
        } else {
          item.status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'reviewed';
          item.reviewed_at = new Date().toISOString();
          await KV.put(key, JSON.stringify(item));
          done.push({ id, status: item.status });
        }
      }
      return json({ ok: true, data: { reviewed: done.length, results: done } });
    }

    if (path === '/api/verify' && method === 'POST') {
      return json({ ok: true, data: { items: [{ success: true }] } });
    }

    if (path === '/api/evidence' && method === 'GET') {
      const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new Response(arr, {
        headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', ...CORS },
      });
    }

    if (path === '/api/export' && method === 'GET') {
      const c = await listKeys(KV, 'comment:');
      return json({ ok: true, data: { comments: c.length } });
    }

    if (path.indexOf('/api/v2/') === 0) {
      if (path === '/api/v2/app/version') return json({ ok: true, version: 'v4.6.0' });
      return json({ ok: true, data: {} });
    }

    return err('not found', 404);
  } catch (e) {
    return err('server error: ' + (e && e.message ? e.message : 'unknown'), 500);
  }
}
