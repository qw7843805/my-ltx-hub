/**
 * Jasna-LTX API — Cloudflare Pages Functions
 *
 * Wire protocol matches ltxlib.dpdns.org's modern frontend:
 *   POST /api/crypto/session                -> {v,sid,publicKey,salt,expiresAt}
 *   every other /api/* request carries X-LTX-Session / X-LTX-Request and
 *   receives an AES-GCM encrypted envelope
 *   (content-type: application/vnd.ltx.encrypted+json).
 *
 * Data comes from the static catalogue (`data/catalog.json`); comments,
 * submissions and feedback use the LTX_KV binding when available.
 */

import { loadCatalog, queryCatalog, batchItems, catalogSummary, findItem, loadPublicLists, requestedTrendWindow } from './catalog.js';
import { foldHan } from './han-variants.js';

const PROTOCOL = 'ltx-api-response-v1';
const SESSION_TTL_MS = 30 * 60 * 1000;
const SID_KEY = 'ltx.transport.v1:';
// Static P-256 key used to derive per-session AES keys from the compact
// self-contained sid (clientPub[65] + salt[16] + expirySec[4] = 85 bytes ->
// 114 base64url chars, fitting the bin-v2 128-byte header limit).
const SERVER_PRIVATE_JWK = {
  key_ops: ['deriveBits'],
  ext: true,
  kty: 'EC',
  x: 'RriLslbx93bR7sTk6XFzi5Dee_ISc_y4b-eUlLuoa_Y',
  y: 'j2NrQ3DFUUySA7QRqtpEjjYzAa5AdReZUIcmdzHGjDk',
  crv: 'P-256',
  d: 'woPtW9OCuWh3PcRS3juK-wei2zQZPQHm8S_IAYOPw3s',
};
const SERVER_PUBLIC_B64 = 'BEa4i7JW8fd20e7E5Olxc4uQ3nvyEnP8uG_nlJS7qGv2j2NrQ3DFUUySA7QRqtpEjjYzAa5AdReZUIcmdzHGjDk';
const SESSION_MEM = new Map();
const SESSION_CACHE = new Map();
const CATALOG_RESPONSE_MODES = ['page', 'similar', 'downloadedCount'];

// Active site announcement, mirroring the original /api/announcement payload.
// Keep the five translations and timestamps intact: the frontend keys its
// dismissal state on `${id}:${updated_at || published_at}`.
const ACTIVE_ANNOUNCEMENT = {
  id: 1,
  content: '为维护公平有序的平台环境，保障内容与评分的真实可靠，平台将持续检测恶意刷分、恶意提交与恶意反馈行为，一经核实，将对违规用户采取功能限制及拉黑处置，请共同遵守使用规范，感谢理解与支持；已被拉黑的用户，如有误判，请在建议反馈里说明情况申请解封',
  translations: {
    en: 'To maintain a fair and orderly platform environment and ensure the authenticity of content and ratings, we will continuously detect malicious behavior and restrict or ban violators upon verification. Please follow the usage guidelines and thank you for your understanding and support. If you have been banned by mistake, please explain the situation in the feedback section to appeal for unban.',
    ja: '公正で秩序のあるプラットフォーム環境を維持し、コンテンツや評価の真実性を確保するために、悪意のある行動を継続して検知します。検証後、違反者は機能制限またはブロック処置を受けます。使用規範に従ってください。理解とサポートありがとうございます。誤判によるブロックの場合、フィードバックセクションで状況を説明して解除申請してください。',
    ko: '공정하고 질서있는 플랫폼 환경을 유지하고 콘텐츠 및 평가의 진실성을 보장하기 위해 악의적인 행동을 지속적으로 검출합니다. 검증 후 위반자는 기능 제한 또는 블랙리스트 조치를 받게 됩니다. 사용 규약을 준수해 주시기 바랍니다. 이해와 지원 감사합니다. 오류로 인한 블랙리스트의 경우 피드백 섹션에서 상황을 설명하여 해제申请해 주시기 바랍니다.',
    'zh-CN': '为维护公平有序的平台环境，保障内容与评分的真实可靠，平台将持续检测恶意刷分、恶意提交与恶意反馈行为，一经核实，将对违规用户采取功能限制及拉黑处置，请共同遵守使用规范，感谢理解与支持；已被拉黑的用户，如有误判，请在建议反馈里说明情况申请解封',
    'zh-TW': '為維護公平有序的平台環境，保障內容與評分的真實可靠，平台將持續偵測惡意刷分、惡意提交與惡意反饋行為，一經核實，將對違規用戶採取功能限制及拉黑處置，请共同遵守使用規範，感謝理解與支持；已被拉黑的用戶，如有誤判，请在建議反饋里說明情況申請解封',
  },
  published_at: 1798722061569,
  updated_at: 1798723053833,
};

// Cloudflare KV rejects writes to the same key more than once per second with
// HTTP 429.  Contribution updates and rapid like/unlike actions touch a shared
// user, comment or list key, so retry those writes with a short backoff instead
// of surfacing a transient server error to the user.
function isKvRateLimit(err) {
  return /(?:^|\D)429(?:\D|$)|too many requests|rate.?limit/i.test(String((err && err.message) || err || ''));
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function kvPut(KV, key, value, options) {
  if (!KV) return false;
  let delay = 1100;
  for (let attempt = 0; ; attempt++) {
    try {
      await KV.put(key, value, options);
      return true;
    } catch (e) {
      if (attempt >= 3 || !isKvRateLimit(e)) throw e;
      await sleepMs(delay);
      delay = Math.min(3000, delay + 500);
    }
  }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-LTX-Session,X-LTX-Request,X-LTX-Accept-Format',
  'Access-Control-Max-Age': '86400',
};

function json(data, status = 200, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS,
      ...(extraHeaders || {}),
    },
  });
}

function b64u(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function ub64u(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str) || str.length % 4 === 1) {
    throw new Error('invalid base64url');
  }
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function enc(str) {
  return new TextEncoder().encode(str);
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

function gateEnabled(env) {
  return !!(env && env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET);
}

function isVerified(request) {
  const cookie = request.headers.get('Cookie') || '';
  return /(?:^|;\s*)ltx_verified=1(?:;|$)/.test(cookie);
}

function gateBlocked(env) {
  return json(
    { error: '请先完成人机验证', reason: 'verify', sitekey: env.TURNSTILE_SITE_KEY || '' },
    403
  );
}

// Claim is used by both the original encrypted API and the plain v2 fallback.
// A resource row is an independent download; never fall back to the primary
// file when an explicit secondary resourceId is missing, otherwise a claim
// returns the wrong file and still burns the daily quota.
export async function claimResources(request, env, body) {
  let catalog = null;
  try {
    catalog = await loadCatalog(env, request);
  } catch (_) {}
  const KV = env && env.LTX_KV;
  if (!KV) {
    return { status: 503, data: { error: '服务暂不可用，请稍后重试', reason: 'storage' } };
  }
  const items = Array.isArray(body && body.items) ? body.items : [];
  const claimAuth = await authUser(request, env);
  const claimUser = claimAuth ? claimAuth.user : null;
  const qstate = await readQuotaState(request, env, claimUser);
  const claimed = qstate.codes.slice();
  const fundedBonusCodes = qstate.bonusCodes.slice();
  const claimedSet = new Set(claimed);
  const results = [];
  const newCodes = [];
  const newCodeSet = new Set();

  for (const reqItem of items.slice(0, 200)) {
    const code = str(reqItem && reqItem.code, 64).toUpperCase();
    const rid =
      reqItem && reqItem.resourceId != null && reqItem.resourceId !== ''
        ? String(reqItem.resourceId)
        : '';
    if (!code || !catalog) continue;
    const p = findItem(catalog, code);
    if (!p) continue;
    const rawItem = p.item;
    const resources = Array.isArray(rawItem.resources)
      ? rawItem.resources.filter((r) => r && typeof r === 'object')
      : [];
    let link = '';
    let outRid = null;

    if (resources.length) {
      if (rid) {
        const r = resources.find((x) => String(x.id) === rid) || null;
        if (!r) continue;
        const isPrimary =
          String(r.id) === String(rawItem.linkId) ||
          (!!rawItem.link && !!r.link && String(r.link) === String(rawItem.link));
        link = isPrimary ? rawItem.link || r.link || '' : r.link || '';
        if (!link) continue;
        outRid = r.id != null ? r.id : null;
      } else {
        link = rawItem.link || '';
        if (!link) {
          const primary =
            resources.find((x) => String(x.id) === String(rawItem.linkId)) ||
            resources.find((x) => !!x.link);
          if (primary) {
            link = primary.link || '';
            outRid = primary.id != null ? primary.id : null;
          }
        } else {
          outRid = rawItem.linkId != null ? rawItem.linkId : null;
        }
      }
    } else {
      link = rawItem.link || '';
    }
    if (!link) continue;

    const row = { code, link };
    if (outRid !== null) row.resourceId = outRid;
    results.push(row);
    if (!claimedSet.has(code) && !newCodeSet.has(code)) {
      newCodeSet.add(code);
      newCodes.push(code);
    }
  }

  const dailyUsedBefore = claimed.length - fundedBonusCodes.length;
  const quotaBefore = quotaPublic(qstate, dailyUsedBefore);
  // A batch is all-or-nothing for the daily quota.  The original client throws
  // away all results when the response is 429, so partially counting a batch
  // that never delivered its links would silently burn the user's allowance.
  const dailyRemaining = qstate.limit === null
    ? newCodes.length
    : Math.max(0, qstate.limit - dailyUsedBefore);
  const bonusNeeded = qstate.limit === null
    ? 0
    : Math.max(0, newCodes.length - dailyRemaining);
  const bonusRemaining = Math.max(
    0,
    (Math.max(0, Number(qstate.monthlyBonus.limit) || 0)) -
      Math.max(0, Number(qstate.monthlyBonus.used) || 0)
  );
  if (bonusNeeded > bonusRemaining) {
    return {
      status: 429,
      data: {
        error: '今日下载额度已用完',
        reason: 'dailyQuotaExceeded',
        quota: Object.assign({}, quotaBefore, { requested: newCodes.length }),
        results: results.filter((row) => claimedSet.has(row.code)),
      },
    };
  }

  const newlyClaimed = newCodes;
  const nextClaimed = claimed.concat(newlyClaimed);
  const newlyBonusCodes = qstate.limit === null
    ? []
    : newCodes.slice(newCodes.length - bonusNeeded);
  const nextBonusCodes = fundedBonusCodes.concat(newlyBonusCodes);
  const nextMonthlyBonus = bonusNeeded > 0
    ? Object.assign({}, qstate.monthlyBonus, {
        used: (Number(qstate.monthlyBonus.used) || 0) + bonusNeeded,
      })
    : qstate.monthlyBonus;
  if (newlyClaimed.length && KV) {
    try {
      await kvPut(
        KV,
        qstate.key,
        JSON.stringify({ codes: nextClaimed, bonusCodes: nextBonusCodes }),
        { expirationTtl: 172800 }
      );
      if (bonusNeeded > 0) {
        try {
          await writeMonthlyBonusState(env, qstate.uid, nextMonthlyBonus);
        } catch (_) {
          try {
            await kvPut(
              KV,
              qstate.key,
              JSON.stringify({ codes: claimed, bonusCodes: fundedBonusCodes }),
              { expirationTtl: 172800 }
            );
          } catch (_) {}
          return {
            status: 503,
            data: { error: '服务暂不可用，请稍后重试', reason: 'storage', quota: quotaBefore },
          };
        }
      }
    } catch (_) {
      // Never hand out links when the quota could not be recorded.
      return {
        status: 503,
        data: { error: '服务暂不可用，请稍后重试', reason: 'storage', quota: quotaBefore },
      };
    }
  }
  if (claimUser && claimUser.uid && newlyClaimed.length) {
    await recordClaimHistory(env, claimUser.uid, newlyClaimed, qstate.day);
  }
  const quota = quotaPublic(
    Object.assign({}, qstate, {
      codes: nextClaimed,
      bonusCodes: nextBonusCodes,
      monthlyBonus: nextMonthlyBonus,
    }),
    nextClaimed.length - nextBonusCodes.length
  );
  const releaseToken = newlyClaimed.length
    ? await makeReleaseToken(request, qstate.day, newlyClaimed, claimUser)
    : '';
  return { status: 200, data: { results, newlyClaimed, releaseToken, quota } };
}

// ---------------------------------------------------------------------------
// Encrypted transport
// ---------------------------------------------------------------------------

async function computeShared(serverPrivateKey, clientPubBytes) {
  const clientKey = await crypto.subtle.importKey(
    'raw',
    clientPubBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  return crypto.subtle.deriveBits({ name: 'ECDH', public: clientKey }, serverPrivateKey, 256);
}

async function hkdfAesKey(sharedBits, saltBytes, sid) {
  const hk = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: saltBytes,
      info: enc(`${PROTOCOL}:${sid}`),
    },
    hk,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Minimal P-256 point decompression for compact session ids (33-byte
// compressed client public keys inside the sid).
const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const P256_B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;

function modPow(base, exp, mod) {
  let r = 1n;
  base %= mod;
  while (exp > 0n) {
    if (exp & 1n) r = (r * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return r;
}

function bytesToBigInt(bytes) {
  let x = 0n;
  for (let i = 0; i < bytes.length; i++) x = (x << 8n) | BigInt(bytes[i]);
  return x;
}

function bigIntToBytes32(n) {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 255n);
    n >>= 8n;
  }
  return out;
}

function decompressP256(xBytes, parity) {
  const x = bytesToBigInt(xBytes);
  let rhs = (modPow(x, 3n, P256_P) - 3n * x + P256_B) % P256_P;
  if (rhs < 0n) rhs += P256_P;
  const y = modPow(rhs, (P256_P + 1n) / 4n, P256_P);
  if ((y * y) % P256_P !== rhs) return null;
  const y2 = (y & 1n) === BigInt(parity) ? y : P256_P - y;
  return bigIntToBytes32(y2);
}

async function readSid(sid, env) {
  if (!sid || typeof sid !== 'string' || sid.length > 4096) return null;
  const now = Date.now();
  const cached = SESSION_CACHE.get(sid);
  if (cached && cached.expiresAt > now + 1000) return cached;
  try {
    let raw = null;
    try {
      raw = ub64u(sid);
    } catch (_) {
      raw = null;
    }
    // Compact stateless sid: x(32) + yParity(1) + salt(32) + expirySec(4, BE).
    if (raw && raw.length === 69) {
      const salt = raw.subarray(33, 65);
      const sec = ((raw[65] << 24) | (raw[66] << 16) | (raw[67] << 8) | raw[68]) >>> 0;
      const expiresAt = sec * 1000;
      if (expiresAt <= now + 1000) return null;
      const y = decompressP256(raw.subarray(0, 32), raw[32] & 1);
      if (!y) return null;
      const clientPub = new Uint8Array(65);
      clientPub[0] = 4;
      clientPub.set(raw.subarray(0, 32), 1);
      clientPub.set(y, 33);
      const serverPrivateKey = await crypto.subtle.importKey(
        'jwk',
        SERVER_PRIVATE_JWK,
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        ['deriveBits']
      );
      const shared = await computeShared(serverPrivateKey, clientPub);
      const key = await hkdfAesKey(shared, salt, sid);
      const out = { key, expiresAt };
      SESSION_CACHE.set(sid, out);
      if (SESSION_CACHE.size > 512) {
        for (const [k, v] of SESSION_CACHE) if (v.expiresAt <= now) SESSION_CACHE.delete(k);
      }
      return out;
    }
    // Transitional short KV sessions + legacy self-contained sids.
    let obj = null;
    if (env && env.LTX_KV && sid.length <= 64) {
      try {
        const stored = await env.LTX_KV.get(SID_KEY + sid);
        if (stored) obj = JSON.parse(stored);
      } catch (_) {}
    }
    if (!obj) obj = SESSION_MEM.get(sid) || null;
    if (!obj && raw) {
      try {
        obj = JSON.parse(new TextDecoder().decode(raw));
      } catch (_) {
        obj = null;
      }
    }
    if (!obj || typeof obj.a !== 'string' || !obj.b || typeof obj.s !== 'string' || typeof obj.e !== 'number') {
      return null;
    }
    if (obj.e <= now + 1000) return null;
    const clientPub = ub64u(obj.a);
    const salt = ub64u(obj.s);
    if (clientPub.length !== 65 || salt.length !== 32) return null;
    const serverPrivateKey = await crypto.subtle.importKey(
      'jwk',
      obj.b,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    );
    const shared = await computeShared(serverPrivateKey, clientPub);
    const key = await hkdfAesKey(shared, salt, sid);
    const out = { key, expiresAt: obj.e };
    SESSION_CACHE.set(sid, out);
    if (SESSION_CACHE.size > 512) {
      for (const [k, v] of SESSION_CACHE) if (v.expiresAt <= now) SESSION_CACHE.delete(k);
    }
    return out;
  } catch (_) {
    return null;
  }
}

async function handleCryptoSession(request, env) {
  if (gateEnabled(env) && !isVerified(request)) return gateBlocked(env);
  const body = await readJSON(request);
  if (!body || body.v !== 1 || typeof body.publicKey !== 'string') {
    return json({ error: 'invalid session request' }, 400);
  }
  let clientPub;
  try {
    clientPub = ub64u(body.publicKey);
  } catch (_) {
    return json({ error: 'invalid publicKey' }, 400);
  }
  if (clientPub.length !== 65) return json({ error: 'invalid publicKey' }, 400);

  try {
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const expiresAt = Date.now() + SESSION_TTL_MS;
    const payload = new Uint8Array(69);
    payload.set(clientPub.subarray(1, 33), 0);
    payload[32] = clientPub[64] & 1;
    payload.set(salt, 33);
    const sec = Math.floor(expiresAt / 1000) >>> 0;
    payload[65] = (sec >>> 24) & 255;
    payload[66] = (sec >>> 16) & 255;
    payload[67] = (sec >>> 8) & 255;
    payload[68] = sec & 255;
    const sid = b64u(payload);
    return json({
      v: 1,
      sid,
      publicKey: SERVER_PUBLIC_B64,
      salt: b64u(salt),
      expiresAt,
      capabilities: {
        transportFormats: ['bin-v2'],
        catalogResponseModes: CATALOG_RESPONSE_MODES,
      },
    });
  } catch (e) {
    return json({ error: 'session failed: ' + String(e).slice(0, 80) }, 500);
  }
}

async function encryptedResponse(payload, status, ctx) {
  const { key, sid, rid, method, pathWithSearch } = ctx;
  const plain = enc(JSON.stringify(payload));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc(JSON.stringify([PROTOCOL, sid, rid, method.toUpperCase(), pathWithSearch, status, 'identity']));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plain);
  const envelope = {
    v: 1,
    sid,
    rid,
    encoding: 'identity',
    iv: b64u(iv),
    body: b64u(new Uint8Array(ct)),
  };
  const res = new Response(JSON.stringify(envelope), {
    status,
    headers: {
      'Content-Type': 'application/vnd.ltx.encrypted+json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS,
    },
  });
  for (const c of (ctx && ctx.cookies) || []) res.headers.append('Set-Cookie', c);
  return res;
}

/**
 * Binary envelope (`X-LTX-Accept-Format: bin-v2`), matching the modern
 * frontend decoder:
 *   [0]=2, [1]=encoding flag (0 identity, 1 gzip), [2..14)=12-byte IV,
 *   [14..16)=sid length BE, [16..18)=rid length BE, sid UTF-8, rid UTF-8,
 *   AES-GCM ciphertext.  AAD is the same JSON tuple as the JSON envelope.
 */
async function encryptedBinResponse(payload, status, ctx) {
  const { key, sid, rid, method, pathWithSearch } = ctx;
  let plain = enc(JSON.stringify(payload));
  let flag = 0;
  let encoding = 'identity';
  if (plain.length >= 1024 && typeof CompressionStream === 'function') {
    try {
      const gz = new Blob([plain]).stream().pipeThrough(new CompressionStream('gzip'));
      plain = new Uint8Array(await new Response(gz).arrayBuffer());
      flag = 1;
      encoding = 'gzip';
    } catch (_) {
      plain = enc(JSON.stringify(payload));
      flag = 0;
      encoding = 'identity';
    }
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc(JSON.stringify([PROTOCOL, sid, rid, method.toUpperCase(), pathWithSearch, status, encoding]));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plain));
  const sidBytes = enc(sid);
  const ridBytes = enc(rid);
  const p = sidBytes.length;
  const m = ridBytes.length;
  if (p < 1 || p > 128 || m < 16 || m > 128) {
    return encryptedResponse(payload, status, ctx);
  }
  const out = new Uint8Array(18 + p + m + ct.length);
  out[0] = 2;
  out[1] = flag;
  out.set(iv, 2);
  out[14] = (p >> 8) & 255;
  out[15] = p & 255;
  out[16] = (m >> 8) & 255;
  out[17] = m & 255;
  out.set(sidBytes, 18);
  out.set(ridBytes, 18 + p);
  out.set(ct, 18 + p + m);
  const res = new Response(out, {
    status,
    headers: {
      'Content-Type': 'application/vnd.ltx.encrypted+bin',
      'Cache-Control': 'no-store',
      ...CORS,
    },
  });
  for (const c of (ctx && ctx.cookies) || []) res.headers.append('Set-Cookie', c);
  return res;
}

// ---------------------------------------------------------------------------
// KV helpers (comments / submissions / feedback)
// ---------------------------------------------------------------------------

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

// Anonymous trending pulse events (want / download clicks) are aggregated into
// hourly buckets inside UTC day keys.  They are best-effort telemetry: a failed
// write must never break the user action that produced the event.
const PULSE_ACTIONS = new Set(['want', 'download']);
const PULSE_MAX_EVENTS = 500;
const PULSE_HOUR_MS = 60 * 60 * 1000;
const PULSE_DAY_MS = 24 * PULSE_HOUR_MS;
const PULSE_PREFIX = 'pulse:d:';
const PULSE_TTL_SECONDS = 40 * 24 * 60 * 60;

function pulseHourOf(ms) {
  return Math.floor(ms / PULSE_HOUR_MS);
}

function pulseDayKey(hour) {
  return PULSE_PREFIX + new Date(hour * PULSE_HOUR_MS).toISOString().slice(0, 10);
}

function cleanPulseCode(value) {
  const code = String(value == null ? '' : value).trim().toUpperCase();
  return code.length <= 64 && /^[A-Z0-9][A-Z0-9._-]*$/.test(code) ? code : '';
}

async function recordTrendPulse(env, events) {
  const KV = env && env.LTX_KV;
  if (!KV || !events.length) return;
  const now = Date.now();
  const hour = pulseHourOf(now);
  const key = pulseDayKey(hour);
  const hourKey = String(hour);
  try {
    let day = await KV.get(key, 'json');
    if (!day || typeof day !== 'object' || !day.hours || typeof day.hours !== 'object') {
      day = { hours: {} };
    }
    const bucket = Object.prototype.hasOwnProperty.call(day.hours, hourKey) && day.hours[hourKey] && typeof day.hours[hourKey] === 'object'
      ? day.hours[hourKey]
      : {};
    for (const { code, action } of events) {
      const current = Object.prototype.hasOwnProperty.call(bucket, code) ? bucket[code] : null;
      let want = Array.isArray(current) ? Math.max(0, Number(current[0]) || 0) : 0;
      let download = Array.isArray(current) ? Math.max(0, Number(current[1]) || 0) : 0;
      if (action === 'want') want++;
      else download++;
      bucket[code] = [want, download];
    }
    day.hours[hourKey] = bucket;
    day.updatedAt = now;
    await kvPut(KV, key, JSON.stringify(day), { expirationTtl: PULSE_TTL_SECONDS });
  } catch (_) {
    // Ignore telemetry write failures; the foreground action still succeeds.
  }
}

async function loadTrendPulseCounts(env, window) {
  const KV = env && env.LTX_KV;
  if (!KV) return null;
  const hours = window === '7d' ? 168 : window === '30d' ? 720 : 24;
  const nowHour = pulseHourOf(Date.now());
  const startHour = nowHour - hours + 1;
  const startDay = Math.floor((startHour * PULSE_HOUR_MS) / PULSE_DAY_MS) * PULSE_DAY_MS;
  const endDay = Math.floor((nowHour * PULSE_HOUR_MS) / PULSE_DAY_MS) * PULSE_DAY_MS;
  const keys = [];
  for (let ms = startDay; ms <= endDay; ms += PULSE_DAY_MS) {
    keys.push(PULSE_PREFIX + new Date(ms).toISOString().slice(0, 10));
  }
  let days;
  try {
    days = await Promise.all(keys.map((key) => KV.get(key, 'json').catch(() => null)));
  } catch (_) {
    return null;
  }
  const counts = new Map();
  for (const day of days) {
    if (!day || typeof day !== 'object' || !day.hours || typeof day.hours !== 'object') continue;
    for (const [hourRaw, bucket] of Object.entries(day.hours)) {
      const hour = Number(hourRaw);
      if (!Number.isFinite(hour) || hour < startHour || hour > nowHour || !bucket || typeof bucket !== 'object') continue;
      for (const [code, pair] of Object.entries(bucket)) {
        if (!Array.isArray(pair)) continue;
        const want = Math.max(0, Number(pair[0]) || 0);
        const download = Math.max(0, Number(pair[1]) || 0);
        if (!want && !download) continue;
        const cur = counts.get(code) || { want: 0, download: 0 };
        cur.want += want;
        cur.download += download;
        counts.set(code, cur);
      }
    }
  }
  return counts;
}

async function withTrendPulse(env, rawParams, opts) {
  const window = requestedTrendWindow(rawParams);
  if (window) {
    const pulseCounts = await loadTrendPulseCounts(env, window);
    if (pulseCounts) return { ...opts, pulseCounts };
  }
  return opts;
}

// ---------------------------------------------------------------------------
// API route handlers. All return { data, status } to be encrypted.
// ---------------------------------------------------------------------------

async function handleItems(method, url, request, env, body) {
  const catalog = await loadCatalog(env, request);
  if (url.pathname === '/api/items' && method === 'GET') {
    const params = Object.fromEntries(url.searchParams.entries());
    if (params.limit !== undefined) params.limit = Number(params.limit);
    if (params.offset !== undefined) params.offset = Number(params.offset);
    let data;
    try {
      data = queryCatalog(catalog, params, await withTrendPulse(env, params, { metadataIncluded: true }));
    } catch (err) {
      if (err && err.code === 'invalidQuery') return { status: 400, data: { reason: 'invalidQuery' } };
      if (err && err.code === 'snapshotExpired') return { status: 409, data: { reason: 'snapshotExpired' } };
      throw err;
    }
    return {
      status: 200,
      data,
    };
  }
  if (url.pathname === '/api/items/query' && method === 'POST') {
    const p = body && typeof body === 'object' ? body : {};
    const metadataIncluded = p.metadata !== false;
    let data;
    try {
      data = queryCatalog(catalog, p, await withTrendPulse(env, p, { metadataIncluded }));
    } catch (err) {
      if (err && err.code === 'invalidQuery') return { status: 400, data: { reason: 'invalidQuery' } };
      if (err && err.code === 'snapshotExpired') return { status: 409, data: { reason: 'snapshotExpired' } };
      throw err;
    }
    return { status: 200, data };
  }
  if (url.pathname === '/api/items/batch' && method === 'POST') {
    try {
      return { status: 200, data: batchItems(catalog, body, await withTrendPulse(env, body, {})) };
    } catch (err) {
      if (err && err.code === 'invalidQuery') return { status: 400, data: { reason: 'invalidQuery' } };
      if (err && err.code === 'snapshotExpired') return { status: 409, data: { reason: 'snapshotExpired' } };
      if (err && err.code === 'batchTooLarge') return { status: 413, data: { reason: 'batchTooLarge' } };
      throw err;
    }
  }
  return null;
}

function commentUid(client) {
  const s = String(client || '');
  let h1 = 2166136261;
  let h2 = 3735928559;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 1099511628211);
  }
  return 'u_' + ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(2, '0')).slice(0, 10);
}

function normalizeCommentLiker(raw) {
  const s = String(raw == null ? '' : raw).slice(0, 200);
  if (!s) return '';
  if (s.startsWith('u:') || s.startsWith('c:')) return s;
  return 'c:' + s;
}

function normalizeCommentLikers(raw) {
  const out = [];
  const seen = new Set();
  for (const x of Array.isArray(raw) ? raw : []) {
    const k = normalizeCommentLiker(x);
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

function commentLikerKey(client, authUid) {
  if (authUid) return 'u:' + authUid;
  const c = str(client, 128);
  return c ? 'c:' + c : '';
}

function commentHasLiked(likers, client, authUid) {
  const accountKey = commentLikerKey(client, authUid);
  if (accountKey && likers.indexOf(accountKey) !== -1) return true;
  const clientKey = commentLikerKey(client, '');
  return !!(clientKey && likers.indexOf(clientKey) !== -1);
}

function commentBodyLength(text) {
  return Array.from(String(text || '').trim()).length;
}

function commentScoreDay(ts) {
  const n = typeof ts === 'number' ? ts : Date.parse(ts);
  return new Date((Number.isFinite(n) ? n : Date.now()) + 8 * 3600000).toISOString().slice(0, 10);
}

function commentAuthorLevel(user) {
  return user ? quotaTierForScore(user.contribution && user.contribution.score) : 1;
}

async function adjustCommentAuthorScore(env, uid, delta) {
  if (!uid || !delta) return null;
  const user = await readUser(env, uid);
  if (!user) return null;
  user.contribution = user.contribution && typeof user.contribution === 'object' ? user.contribution : {};
  const score = Number(user.contribution.score) || 0;
  user.contribution.score = Math.max(0, Math.round((score + delta) * 10) / 10);
  await writeUser(env, user);
  return user;
}

async function adjustUserContribution(env, uid, delta) {
  if (!uid) return null;
  const user = await readUser(env, uid);
  if (!user) return null;
  const c = (user.contribution = user.contribution && typeof user.contribution === 'object' ? user.contribution : {});
  const scoreDelta = Number(delta && delta.score) || 0;
  if (scoreDelta) c.score = Math.max(0, Math.round(((Number(c.score) || 0) + scoreDelta) * 10) / 10);
  const counts = delta && delta.counts && typeof delta.counts === 'object' ? delta.counts : {};
  for (const key of ['submissions', 'feedback', 'approvedSubmissions', 'acceptedFeedback']) {
    const d = Number(counts[key]) || 0;
    if (d) c[key] = Math.max(0, (Number(c[key]) || 0) + d);
  }
  await writeUser(env, user);
  return user;
}

function newFeedbackRecordId() {
  let n = 0;
  try { n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000; } catch (_) {}
  return Date.now() * 1000 + n;
}

const COMMENT_DAILY_SCORE_MAX = 5;
const COMMENT_RATE_WINDOW_MS = 10 * 60 * 1000;
const COMMENT_RATE_MAX = 20;
const COMMENT_PER_ITEM_DAILY_MAX = 5;
const COMMENT_LIKE_IP_DAILY_MAX = 200;

function commentEnvInt(env, name, fallback) {
  const n = Number(env && env[name]);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.floor(n)) : fallback;
}

function commentWriteOriginOk(request, url) {
  let origin = '';
  try {
    origin = String(request && request.headers ? request.headers.get('Origin') || '' : '').trim();
  } catch (_) {
    return true;
  }
  if (!origin) return true;
  try {
    const o = new URL(origin);
    const u = url && url.hostname ? url : new URL(String(url));
    return String(o.hostname || '').toLowerCase() === String(u.hostname || '').toLowerCase();
  } catch (_) {
    return false;
  }
}

function commentActorKey(accountUid, client) {
  return accountUid ? 'u:' + accountUid : 'c:' + String(client || 'anon');
}

function commentAuthorMatches(v, accountUid, client) {
  if (accountUid) return String(v.authorUid || '') === accountUid;
  return !v.authorUid && String(v.client || '') === String(client || 'anon');
}

async function commentBodyScoreKey(text) {
  const normalized = String(text || '').trim().replace(/\s+/g, ' ');
  return sha256b64(normalized);
}

async function claimCommentScoreSlot(env, item) {
  const KV = env && env.LTX_KV;
  if (!KV || !item || !item.authorUid || !item.code) return false;
  const key = 'comment-score:' + item.authorUid + ':' + commentScoreDay(item.created_at);
  let ledger = await KV.get(key, 'json');
  if (!ledger || typeof ledger !== 'object') ledger = {};
  if (!ledger.works || typeof ledger.works !== 'object') ledger.works = {};
  if (!ledger.texts || typeof ledger.texts !== 'object') ledger.texts = {};
  const textKey = await commentBodyScoreKey(item.body);
  if (ledger.works[item.code] === item.id) return true;
  if (ledger.works[item.code] || (Number(ledger.count) || 0) >= COMMENT_DAILY_SCORE_MAX || ledger.texts[textKey]) return false;
  ledger.works[item.code] = item.id;
  ledger.texts[textKey] = item.id;
  ledger.count = (Number(ledger.count) || 0) + 1;
  await kvPut(KV, key, JSON.stringify(ledger));
  return true;
}

async function releaseCommentScoreSlot(env, item) {
  const KV = env && env.LTX_KV;
  if (!KV || !item || !item.authorUid || !item.code) return;
  const key = 'comment-score:' + item.authorUid + ':' + commentScoreDay(item.created_at);
  const ledger = await KV.get(key, 'json');
  if (!ledger || !ledger.works || ledger.works[item.code] !== item.id) return;
  delete ledger.works[item.code];
  if (ledger.texts && typeof ledger.texts === 'object') {
    const textKey = await commentBodyScoreKey(item.body);
    if (ledger.texts[textKey] === item.id) delete ledger.texts[textKey];
  }
  ledger.count = Math.max(0, (Number(ledger.count) || 0) - 1);
  if (!ledger.count && !Object.keys(ledger.works).length && !(ledger.texts && Object.keys(ledger.texts).length)) await KV.delete(key);
  else await kvPut(KV, key, JSON.stringify(ledger));
}

function commentPublic(v, client, authUid, author) {
  const liked = normalizeCommentLikers(v.liked);
  const ts = typeof v.created_at === 'number' ? v.created_at : (Number.isFinite(Date.parse(v.created_at)) ? Date.parse(v.created_at) : Date.now());
  const hasAuthor = !!(v.authorUid && author);
  const ownByAccount = !!(authUid && v.authorUid && v.authorUid === authUid);
  const ownByClient = !!(!v.authorUid && client && v.client === client);
  const out = {
    id: v.id,
    uid: v.authorUid || v.uid || commentUid(v.client || ''),
    authorLevel: hasAuthor ? commentAuthorLevel(author) : (Number.isFinite(Number(v.authorLevel)) ? Number(v.authorLevel) : 1),
    body: v.body,
    created_at: ts,
    mine: ownByAccount || ownByClient,
    likes: liked.length,
    liked: commentHasLiked(liked, client, authUid),
  };
  const authorName = hasAuthor ? String(author.displayName || '') : String(v.authorName || '');
  if (authorName) out.authorName = authorName;
  return out;
}

function commentCode(raw) {
  const c = String(raw == null ? '' : raw).trim().toUpperCase();
  if (!c || c.length > 32 || !/^[A-Z0-9_-]+$/.test(c)) return '';
  return c;
}

async function handleComments(method, url, request, env, body) {
  const KV = env && env.LTX_KV;
  let authNow = null;
  try {
    authNow = await authUser(request, env);
  } catch (_) {}
  const account = authNow && authNow.user ? authNow.user : null;
  const accountUid = account ? account.uid : '';
  const commentWrite = method === 'POST' && (
    url.pathname === '/api/comments' ||
    url.pathname === '/api/comments/like' ||
    url.pathname === '/api/comments/remove'
  );
  if (commentWrite && !commentWriteOriginOk(request, url)) {
    return { status: 403, data: { error: '页面已过期，请刷新', reason: 'origin' } };
  }
  if (url.pathname === '/api/comments' && method === 'GET') {
    const code = commentCode(url.searchParams.get('code') || url.searchParams.get('movie') || '');
    const client = str(url.searchParams.get('client'), 128);
    if (!code) return { status: 400, data: { error: '番号格式无效', reason: 'code' } };
    if (!KV) return { status: 200, data: { items: [] } };
    const items = await listItems(KV, 'comment:' + code + ':');
    items.sort((a, b) => Number(b.id) - Number(a.id));
    const authors = new Map();
    for (const v of items) {
      if (v.authorUid && !authors.has(v.authorUid)) authors.set(v.authorUid, await readUser(env, v.authorUid));
    }
    const out = items.map((v) => commentPublic(v, client, accountUid, authors.get(v.authorUid) || null));
    return { status: 200, data: { items: out } };
  }
  if (url.pathname === '/api/comments' && method === 'POST') {
    const b = body || {};
    const code = commentCode(b.code);
    const text = (typeof b.body === 'string' ? b.body : '').trim();
    const client = str(b.client, 128) || 'anon';
    if (!code) return { status: 400, data: { error: '番号格式无效', reason: 'code' } };
    if (str(b.hp, 200)) return { status: 400, data: { error: '评论内容无效', reason: 'junk' } };
    if (!text || text.length < 2 || !/[0-9A-Za-z\u3040-\u30ff\u3400-\u9fff]/.test(text)) {
      return { status: 400, data: { error: '内容过短', reason: 'junk' } };
    }
    if (text.length > 500) return { status: 400, data: { error: '最多 500 字', reason: 'tooLong' } };
    if (/(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:com|net|org|cn|io|me|tv|xyz|top|cc|info|co|jp|la|to|club|vip|site|online|link|app)(?:\/|\b))/i.test(text)) {
      return { status: 400, data: { error: '禁止带链接；分享请点「提交资源」', reason: 'links' } };
    }
    if (!KV) {
      const id = Date.now();
      const item = {
        id,
        uid: account ? account.uid : commentUid(client),
        authorUid: account ? account.uid : '',
        authorName: account ? String(account.displayName || '') : '',
        code,
        authorLevel: commentAuthorLevel(account),
        body: text,
        client,
        liked: [],
        scoredLikers: [],
        likes: 0,
        baseScored: false,
        created_at: id,
      };
      return { status: 200, data: commentPublic(item, client, accountUid, account) };
    }
    const last = await KV.get('cooldown:' + client);
    if (last) {
      const left = 60000 - (Date.now() - Number(last));
      if (left > 0) return { status: 429, data: { reason: 'cooldown', retryAfter: Math.ceil(left / 1000) } };
    }
    const now = Date.now();
    const dayInfo = quotaDayInfo(now);
    const actorKey = commentActorKey(accountUid, client);
    const rateMax = commentEnvInt(env, 'COMMENT_RATE_MAX', COMMENT_RATE_MAX);
    const rateKey = 'crate:' + actorKey;
    let rateRecent = [];
    try {
      const rawRate = await KV.get(rateKey, 'json');
      if (Array.isArray(rawRate)) {
        rateRecent = rawRate
          .map(Number)
          .filter((t) => Number.isFinite(t) && t <= now && now - t < COMMENT_RATE_WINDOW_MS)
          .sort((a, b) => a - b);
      }
    } catch (_) {}
    if (rateRecent.length >= rateMax) {
      const oldest = rateRecent[rateRecent.length - rateMax];
      return {
        status: 429,
        data: {
          error: '操作频繁，请稍后重试',
          reason: 'rate',
          retryAfter: Math.max(1, Math.ceil((oldest + COMMENT_RATE_WINDOW_MS - now) / 1000)),
        },
      };
    }
    let existingComments = [];
    try {
      existingComments = await listItems(KV, 'comment:' + code + ':');
    } catch (_) {}
    const normalizedText = text.replace(/\s+/g, ' ');
    let sameWorkToday = 0;
    for (const v of existingComments) {
      if (!commentAuthorMatches(v, accountUid, client)) continue;
      if (String(v.body || '').trim().replace(/\s+/g, ' ') === normalizedText) {
        return { status: 409, data: { error: '请勿重复发表', reason: 'dup' } };
      }
      if (commentScoreDay(v.created_at) === dayInfo.day) sameWorkToday++;
    }
    const perItemMax = commentEnvInt(env, 'COMMENT_PER_ITEM_DAILY_MAX', COMMENT_PER_ITEM_DAILY_MAX);
    if (sameWorkToday >= perItemMax) {
      return {
        status: 429,
        data: {
          error: '该作品今日评论已达上限',
          reason: 'perItem',
          retryAfter: Math.max(1, Math.ceil((dayInfo.resetAt - now) / 1000)),
        },
      };
    }
    const id = now;
    const item = {
      id,
      uid: account ? account.uid : commentUid(client),
      authorUid: account ? account.uid : '',
      authorName: account ? String(account.displayName || '') : '',
      code,
      authorLevel: commentAuthorLevel(account),
      body: text,
      client,
      liked: [],
      scoredLikers: [],
      likes: 0,
      baseScored: false,
      created_at: now,
    };
    let authorView = account;
    if (account && commentBodyLength(text) >= 15) {
      let claimed = false;
      try {
        claimed = await claimCommentScoreSlot(env, item);
        if (claimed) {
          const updated = await adjustCommentAuthorScore(env, account.uid, 1);
          if (updated) {
            item.baseScored = true;
            item.authorLevel = commentAuthorLevel(updated);
            authorView = updated;
          } else {
            await releaseCommentScoreSlot(env, item);
          }
        }
      } catch (_) {
        if (claimed) {
          try { await releaseCommentScoreSlot(env, item); } catch (_) {}
        }
      }
    }
    await kvPut(KV, 'comment:' + code + ':' + id, JSON.stringify(item));
    await kvPut(KV, 'idx:comment:' + id, 'comment:' + code + ':' + id);
    await kvPut(KV, 'cooldown:' + client, String(Date.now()), { expirationTtl: 120 });
    try {
      const recent = rateRecent.concat([now]).slice(-rateMax);
      await kvPut(KV, rateKey, JSON.stringify(recent), { expirationTtl: 900 });
    } catch (_) {}
    try {
      const perItemKey = 'cpdi:' + actorKey + ':' + dayInfo.day + ':' + code;
      const used = Number(await KV.get(perItemKey)) || 0;
      await kvPut(KV, perItemKey, String(used + 1), { expirationTtl: 172800 });
    } catch (_) {}
    return { status: 200, data: commentPublic(item, client, accountUid, authorView) };
  }
  if (url.pathname === '/api/comments/like' && method === 'POST') {
    const b = body || {};
    const id = String(b.id == null ? '' : b.id).trim();
    const client = str(b.client, 128) || 'anon';
    const likeDayInfo = quotaDayInfo(Date.now());
    const likeIpKey = 'clikeip:' + clientIpOf(request) + ':' + likeDayInfo.day;
    const likeIpMax = commentEnvInt(env, 'COMMENT_LIKE_IP_DAILY_MAX', COMMENT_LIKE_IP_DAILY_MAX);
    if (!/^[0-9]{1,20}$/.test(id)) return { status: 400, data: { error: '评论 ID 无效', reason: 'id' } };
    if (!KV) return { status: 200, data: { id: Number(id), likes: 0, liked: !!b.like } };
    const fullKey = await KV.get('idx:comment:' + id);
    if (!fullKey) return { status: 404, data: { error: '评论不存在或已删除', reason: 'gone' } };
    const item = await KV.get(fullKey, 'json');
    if (!item) return { status: 404, data: { error: '评论不存在或已删除', reason: 'gone' } };
    const authorUid = String(item.authorUid || '');
    if (b.like && ((authorUid && accountUid && authorUid === accountUid) || (item.client && item.client === client))) {
      return { status: 403, data: { error: '不能给自己点赞', reason: 'own' } };
    }
    const liked = normalizeCommentLikers(item.liked);
    const scored = normalizeCommentLikers(item.scoredLikers);
    const clientKey = commentLikerKey(client, '');
    const accountKey = commentLikerKey(client, accountUid);
    let added = false;
    if (b.like) {
      if (accountUid) {
        if (liked.indexOf(accountKey) === -1) {
          const gi = liked.indexOf(clientKey);
          if (gi !== -1) {
            liked[gi] = accountKey;
            const si = scored.indexOf(clientKey);
            if (si !== -1) scored[si] = accountKey;
          } else {
            liked.push(accountKey);
            added = true;
          }
        }
      } else if (liked.indexOf(clientKey) === -1) {
        liked.push(clientKey);
        added = true;
      }
    } else {
      const targets = accountUid ? [accountKey, clientKey] : [clientKey];
      for (const key of targets) {
        const li = liked.indexOf(key);
        if (li !== -1) liked.splice(li, 1);
        const si = scored.indexOf(key);
        if (si !== -1) {
          scored.splice(si, 1);
          if (authorUid) await adjustCommentAuthorScore(env, authorUid, -0.5);
        }
      }
    }
    let likeIpUsed = 0;
    if (added) {
      try { likeIpUsed = Number(await KV.get(likeIpKey)) || 0; } catch (_) {}
      if (likeIpUsed >= likeIpMax) {
        return {
          status: 429,
          data: {
            error: '当前网络点赞已达上限',
            reason: 'likeIp',
            retryAfter: Math.max(1, Math.ceil((likeDayInfo.resetAt - Date.now()) / 1000)),
          },
        };
      }
    }
    if (added && authorUid && commentBodyLength(item.body) >= 15 && scored.length < 100) {
      const newKey = accountKey || clientKey;
      if (liked.indexOf(newKey) !== -1 && scored.indexOf(newKey) === -1) {
        const author = await readUser(env, authorUid);
        if (author && (await claimCommentScoreSlot(env, item))) {
          scored.push(newKey);
          const updated = await adjustCommentAuthorScore(env, authorUid, 0.5);
          if (!updated) scored.pop();
        }
      }
    }
    item.liked = liked;
    item.scoredLikers = scored;
    item.likes = liked.length;
    await kvPut(KV, fullKey, JSON.stringify(item));
    if (added) {
      try { await kvPut(KV, likeIpKey, String(likeIpUsed + 1), { expirationTtl: 172800 }); } catch (_) {}
    }
    return { status: 200, data: { id: item.id, likes: item.likes, liked: commentHasLiked(liked, client, accountUid) } };
  }
  if (url.pathname === '/api/comments/remove' && method === 'POST') {
    const b = body || {};
    const id = String(b.id == null ? '' : b.id).trim();
    const client = str(b.client, 128) || 'anon';
    if (!/^[0-9]{1,20}$/.test(id)) return { status: 400, data: { error: '评论 ID 无效', reason: 'id' } };
    if (!KV) return { status: 404, data: { error: '评论不存在或已删除', reason: 'gone' } };
    const idxKey = 'idx:comment:' + id;
    const fullKey = await KV.get(idxKey);
    if (!fullKey) return { status: 404, data: { error: '评论不存在或已删除', reason: 'gone' } };
    const item = await KV.get(fullKey, 'json');
    if (!item) return { status: 404, data: { error: '评论不存在或已删除', reason: 'gone' } };
    const authorUid = String(item.authorUid || '');
    const ownByAccount = !!(accountUid && authorUid && authorUid === accountUid);
    const ownByClient = !!(!authorUid && item.client && item.client === client);
    if (!ownByAccount && !ownByClient) {
      return { status: 403, data: { error: '只能删除自己的评论', reason: 'forbidden' } };
    }
    if (authorUid) {
      const scored = normalizeCommentLikers(item.scoredLikers);
      const base = item.baseScored ? 1 : 0;
      if (base || scored.length) await adjustCommentAuthorScore(env, authorUid, -(base + scored.length * 0.5));
      await releaseCommentScoreSlot(env, item);
    }
    await KV.delete(fullKey);
    await KV.delete(idxKey);
    return { status: 200, data: { ok: true, deleted: true, id: item.id } };
  }
  if (url.pathname === '/api/comments/delete' && method === 'POST') {
    const b = body || {};
    const adminToken = env && env.ADMIN_TOKEN;
    const ah = request.headers.get('Authorization') || '';
    const provided = /^Bearer\s+/i.test(ah) ? ah.replace(/^Bearer\s+/i, '').trim() : '';
    if (!adminToken || !provided || provided !== adminToken) {
      return { status: 401, data: { error: '凭证无效（需 Authorization: Bearer <ADMIN_TOKEN>）' } };
    }
    const id = String(b.id == null ? '' : b.id).trim();
    if (!/^[0-9]{1,20}$/.test(id)) return { status: 400, data: { error: '评论 ID 无效', reason: 'id' } };
    if (!KV) return { status: 404, data: { error: '评论不存在或已删除', reason: 'gone' } };
    const idxKey = 'idx:comment:' + id;
    const fullKey = await KV.get(idxKey);
    if (!fullKey) return { status: 404, data: { error: '评论不存在或已删除', reason: 'gone' } };
    const item = await KV.get(fullKey, 'json');
    if (!item) return { status: 404, data: { error: '评论不存在或已删除', reason: 'gone' } };
    const authorUid = String(item.authorUid || '');
    if (authorUid) {
      const scored = normalizeCommentLikers(item.scoredLikers);
      const base = item.baseScored ? 1 : 0;
      if (base || scored.length) await adjustCommentAuthorScore(env, authorUid, -(base + scored.length * 0.5));
      await releaseCommentScoreSlot(env, item);
    }
    await KV.delete(fullKey);
    await KV.delete(idxKey);
    return { status: 200, data: { deleted: true, id: item.id } };
  }
  return null;
}

const SUBMISSIONS_MAX_LINES = 200;
const SUBMISSIONS_MAX_LINK = 2000;
const SUBMISSIONS_MIN_BYTES = 2 * 1024 * 1024 * 1024;
const SUBMISSIONS_RATE_WINDOW_MS = 60 * 60 * 1000;
const SUBMISSIONS_RATE_MAX = 1000;
const SUBMISSION_CATALOG_INDEX = new WeakMap();

// Mirrors the original submit dialog's code normalisation (uf in the frontend
// bundle): Unicode dashes, full-width spaces, compact `SSIS001` / `SSIS 001`
// forms, uppercase, digits required and at most 32 characters.
function normalizeSubmissionCode(value) {
  let s = String(value == null ? '' : value)
    .trim()
    .replace(/[\u2010-\u2015\u2212\uFF0D]/g, '-')
    .replace(/\u3000/g, ' ')
    .toUpperCase();
  if (!s) return '';
  let m = /^([A-Z0-9]{2,8})[\s_]+(\d{2,6})$/.exec(s);
  if (m) s = m[1] + '-' + m[2];
  m = /^([A-Z]{2,6})(\d{3,5})$/.exec(s);
  if (m) s = m[1] + '-' + m[2];
  if (s.length > 32 || !/^[0-9A-Z]+(?:-[0-9A-Z]+)*$/.test(s) || !/\d/.test(s)) return '';
  return s;
}

// Canonical key used only for comparisons, so `DLDSS-052`/`DLDSS-52`,
// `ABP-001`/`ABP-1` and the two FC2 prefixes dedupe to one work.
function submissionCodeKey(code) {
  let c = String(code || '').trim().toUpperCase();
  if (!c) return '';
  if (/^FC2-PPV-/.test(c)) c = 'FC2-' + c.slice(8);
  return c
    .split('-')
    .map((part) => (/^\d+$/.test(part) ? part.replace(/^0+(?=\d)/, '') : part))
    .join('-');
}

function submissionCodeCandidates(text) {
  let raw = str(text, 1500);
  if (!raw) return [];
  try {
    raw = decodeURIComponent(raw);
  } catch (_) {}
  // The filenames in the catalogue often start with `www.98T.la@` or
  // `www.98T.la` directly before the code; remove it before tokenisation.
  raw = raw.replace(/(?:www\.)?98t\.la@?/ig, ' ');
  const out = [];
  const seen = new Set();
  const add = (c) => {
    if (c && !seen.has(c)) {
      seen.add(c);
      out.push(c);
    }
  };
  let m = /(?:^|[^A-Za-z0-9])FC2[-_ ]?(?:PPV[-_ ]?)?(\d{5,8})(?![0-9])/i.exec(raw);
  if (m) add(normalizeSubmissionCode('FC2-PPV-' + m[1]));
  const strong = [];
  const tokenRe = /(?:^|[^A-Za-z0-9])([A-Za-z0-9]{2,9})[-_ ](\d{2,6})(?![0-9A-Za-z])/g;
  while ((m = tokenRe.exec(raw))) {
    const c = normalizeSubmissionCode(m[1] + '-' + m[2]);
    if (c && strong.indexOf(c) === -1) strong.push(c);
  }
  for (const c of strong) add(c);
  const compactRe = /(?:^|[^A-Za-z0-9])\d{0,3}([A-Za-z]{2,6})0{0,2}(\d{3,5})/g;
  while ((m = compactRe.exec(raw))) add(normalizeSubmissionCode(m[1] + '-' + m[2]));
  return out;
}

function pickSubmissionCode(text, knownKeys) {
  const candidates = submissionCodeCandidates(text);
  if (!candidates.length) return '';
  if (knownKeys) {
    for (const c of candidates) {
      if (knownKeys.has(submissionCodeKey(c))) return c;
    }
  }
  // A year-month pair at the start of a filename is a date, not a work code.
  for (const c of candidates) {
    if (!/^(?:19|20)\d{2}-(?:[1-9]|1[0-2])$/.test(c)) return c;
  }
  return candidates[0];
}

function submissionBtihHex(value) {
  const m = /^urn:btih:([0-9a-fA-F]{40}|[A-Za-z2-7]{32})$/.exec(String(value || '').trim());
  if (!m) return '';
  const raw = m[1];
  if (raw.length === 40) return /^[0-9a-fA-F]{40}$/.test(raw) ? raw.toLowerCase() : '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of raw.toUpperCase()) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) return '';
    bits += idx.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i < 160; i += 8) hex += parseInt(bits.slice(i, i + 8), 2).toString(16).padStart(2, '0');
  return hex;
}

function submissionFingerprint(link) {
  const s = String(link || '').trim();
  if (!s) return '';
  if (/^ed2k:\/\//i.test(s)) {
    const p = s.split('|');
    if (p.length >= 6 && String(p[1] || '').toLowerCase() === 'file' && /^[0-9a-fA-F]{32}$/.test(String(p[4] || ''))) {
      return 'ed2k:' + String(p[4]).toLowerCase();
    }
    return '';
  }
  if (/^magnet:\?/i.test(s)) {
    try {
      const params = new URLSearchParams(s.slice(s.indexOf('?') + 1));
      const xts = params.getAll('xt').filter((x) => /^urn:btih:/i.test(x));
      if (xts.length !== 1) return '';
      const hex = submissionBtihHex(xts[0]);
      return hex ? 'magnet:' + hex : '';
    } catch (_) {}
  }
  return '';
}

function parseSubmissionLink(value, explicitCode, knownKeys) {
  const link = String(value == null ? '' : value).trim();
  if (!link || link.length > SUBMISSIONS_MAX_LINK) return null;
  let fingerprint = '';
  let text = '';
  let kind = '';
  let size = null;
  if (/^ed2k:\/\//i.test(link)) {
    const parts = link.split('|');
    if (
      parts.length < 6 ||
      String(parts[1] || '').toLowerCase() !== 'file' ||
      !parts[2] ||
      !/^\d+$/.test(String(parts[3] || '')) ||
      Number(parts[3]) <= 0 ||
      !/^[0-9a-fA-F]{32}$/.test(String(parts[4] || ''))
    ) {
      return null;
    }
    fingerprint = 'ed2k:' + String(parts[4]).toLowerCase();
    text = parts[2];
    kind = 'ed2k';
    size = Number(parts[3]);
  } else if (/^magnet:\?/i.test(link)) {
    let params;
    try {
      params = new URLSearchParams(link.slice(link.indexOf('?') + 1));
    } catch (_) {
      return null;
    }
    const xts = params.getAll('xt').filter((x) => /^urn:btih:/i.test(x));
    if (xts.length !== 1) return null;
    const hex = submissionBtihHex(xts[0]);
    if (!hex) return null;
    fingerprint = 'magnet:' + hex;
    text = params.get('dn') || '';
    kind = 'magnet';
    const xl = Number(params.get('xl'));
    if (Number.isFinite(xl) && xl > 0) size = Math.floor(xl);
  } else {
    return null;
  }
  const explicitRaw = explicitCode == null ? '' : String(explicitCode).trim();
  const explicit = explicitRaw ? normalizeSubmissionCode(explicitRaw) : '';
  if (explicitRaw && !explicit) return null;
  const code = explicit || pickSubmissionCode(text, knownKeys);
  if (!code) return null;
  return { link, code, codeKey: submissionCodeKey(code), fingerprint, kind, size };
}

function submissionCatalogIndex(catalog) {
  let idx = SUBMISSION_CATALOG_INDEX.get(catalog);
  if (idx) return idx;
  const codeMap = new Map();
  const fpMap = new Map();
  const codeKeys = new Set();
  for (const prepared of (catalog && catalog.prepared) || []) {
    const item = (prepared && prepared.item) || {};
    const rawCode = String((prepared && prepared.code) || item.code || '');
    const ck = submissionCodeKey(rawCode);
    if (ck) {
      codeKeys.add(ck);
      if (!codeMap.has(ck)) codeMap.set(ck, { code: rawCode, codeKey: ck, item });
    }
    const links = [];
    if (Array.isArray(item.links)) links.push(...item.links);
    if (item.link) links.push(item.link);
    for (const entry of links) {
      const fp = submissionFingerprint(typeof entry === 'string' ? entry : entry && entry.link);
      if (fp && !fpMap.has(fp)) fpMap.set(fp, ck);
    }
  }
  idx = { codeMap, fpMap, codeKeys };
  SUBMISSION_CATALOG_INDEX.set(catalog, idx);
  return idx;
}

async function submissionHashHex(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc(text)));
  let out = '';
  for (let i = 0; i < digest.length; i++) out += digest[i].toString(16).padStart(2, '0');
  return out;
}

async function checkSubmissionRateLimit(env, request, user, submitted) {
  const KV = env && env.LTX_KV;
  if (!KV) return null;
  const now = Date.now();
  const links = Math.max(1, Number(submitted) || 1);
  const accountUid = user && typeof user.uid === 'string' && user.uid ? user.uid : '';
  const bucket = accountUid ? 'u:' + accountUid : 'ip:' + clientIpOf(request);
  const key = 'rate:submission:hour:' + bucket;
  let recent = [];
  try {
    const stored = await KV.get(key, 'json');
    if (Array.isArray(stored)) {
      recent = stored
        .map((e) => (e && typeof e === 'object'
          ? { at: Number(e.at), links: Math.max(1, Number(e.links) || 1) }
          : null))
        .filter((e) => e && Number.isFinite(e.at) && e.at <= now && now - e.at < SUBMISSIONS_RATE_WINDOW_MS)
        .sort((a, b) => a.at - b.at);
    }
  } catch (_) {}
  const used = recent.reduce((sum, e) => sum + e.links, 0);
  if (used + links > SUBMISSIONS_RATE_MAX) {
    let need = used + links - SUBMISSIONS_RATE_MAX;
    let retryAfter = Math.ceil(SUBMISSIONS_RATE_WINDOW_MS / 1000);
    for (const e of recent) {
      need -= e.links;
      if (need <= 0) {
        retryAfter = Math.max(1, Math.ceil((e.at + SUBMISSIONS_RATE_WINDOW_MS - now) / 1000));
        break;
      }
    }
    return {
      status: 429,
      data: {
        error: '提交过于频繁，请稍后重试',
        reason: 'rate',
        retry_after: retryAfter,
      },
    };
  }
  recent.push({ at: now, links });
  try {
    await kvPut(KV, key, JSON.stringify(recent), {
      expirationTtl: Math.ceil(SUBMISSIONS_RATE_WINDOW_MS / 1000),
    });
  } catch (_) {
    // KV 8-hour-free-plan write exhaustion must not turn a normal submission
    // into a rate-limit error; the submission write itself reports storage
    // problems when it actually needs to persist the record.
  }
  return null;
}

async function handleSubmissions(method, url, request, env, body) {
  if (!(url.pathname === '/api/submissions' && method === 'POST')) return null;
  const KV = env && env.LTX_KV;
  const b = body && typeof body === 'object' ? body : {};
  const links = Array.isArray(b.links) ? b.links : (Array.isArray(body) ? body : []);
  if (!links.length) {
    return { status: 400, data: { error: '请至少提交一条链接', reason: 'links' } };
  }
  if (links.length > SUBMISSIONS_MAX_LINES) {
    return {
      status: 400,
      data: { error: '每次最多提交 ' + SUBMISSIONS_MAX_LINES + ' 条链接', reason: 'tooMany', limit: SUBMISSIONS_MAX_LINES },
    };
  }
  if (!KV) return { status: 503, data: { error: '提交服务暂不可用', reason: 'storage' } };

  const auth = await authUser(request, env);
  const author = auth && auth.user;
  const authorUid = author ? String(author.uid || '') : '';
  const authorName = author ? str(author.displayName, 80).trim() : '';
  const client = str(b.client, 128) || 'anon';
  // The original r24 change log raises the hourly link submission limit to
  // 1,000 lines, counted per submitted link rather than per request.
  const rateLimited = await checkSubmissionRateLimit(env, request, author, links.length);
  if (rateLimited) return rateLimited;

  let catalogIndex = null;
  try {
    catalogIndex = submissionCatalogIndex(await loadCatalog(env, request));
  } catch (_) {}
  const knownKeys = catalogIndex ? catalogIndex.codeKeys : null;

  const unrecognized = [];
  const tooSmall = [];
  const ids = [];
  const seen = new Map();
  const createdRecords = [];
  let queued = 0;
  let known = 0;

  try {
  for (const raw of links) {
    const rawLink = typeof raw === 'string'
      ? raw
      : raw && typeof raw === 'object' && typeof (raw.link || raw.url) === 'string'
        ? String(raw.link || raw.url)
        : '';
    const display = rawLink.trim();
    const reject = () => {
      const fallback = typeof raw === 'string' ? raw.trim() : raw == null ? '' : JSON.stringify(raw);
      unrecognized.push(str(display || fallback, 500));
    };
    if (!display) {
      reject();
      continue;
    }
    const explicit = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? String(raw.code == null ? '' : raw.code)
      : '';
    const parsed = parseSubmissionLink(display, explicit, knownKeys);
    if (!parsed) {
      reject();
      continue;
    }
    if (parsed.size != null && parsed.size < SUBMISSIONS_MIN_BYTES) {
      tooSmall.push(str(display, 500));
      continue;
    }

    const seenKey = seen.get(parsed.fingerprint);
    if (seenKey) {
      if (seenKey === parsed.codeKey) known++;
      else reject();
      continue;
    }

    const catalogOwner = catalogIndex ? catalogIndex.fpMap.get(parsed.fingerprint) : '';
    if (catalogOwner) {
      if (catalogOwner === parsed.codeKey) {
        known++;
        seen.set(parsed.fingerprint, parsed.codeKey);
      } else {
        reject();
      }
      continue;
    }

    const fpDigest = await submissionHashHex(parsed.fingerprint);
    const indexKey = 'submission-fp:' + fpDigest;
    let pending = null;
    try {
      pending = await KV.get(indexKey, 'json');
    } catch (_) {}
    if (pending) {
      const pendingKey = String(pending.codeKey || submissionCodeKey(pending.code || ''));
      if (pendingKey === parsed.codeKey) {
        known++;
        seen.set(parsed.fingerprint, parsed.codeKey);
      } else {
        reject();
      }
      continue;
    }

    const catalogItem = catalogIndex ? catalogIndex.codeMap.get(parsed.codeKey) : null;
    const finalCode = catalogItem ? catalogItem.code : parsed.code;
    const idDigest = await submissionHashHex(parsed.fingerprint + '\n' + parsed.codeKey);
    const id = parseInt(idDigest.slice(0, 13), 16);
    const nowIso = new Date().toISOString();
    const record = {
      id,
      code: finalCode,
      codeKey: parsed.codeKey,
      link: parsed.link,
      kind: parsed.kind,
      fingerprint: parsed.fingerprint,
      client,
      status: 'pending',
      creditApplied: !!authorUid,
      created_at: nowIso,
    };
    if (authorUid) {
      record.authorUid = authorUid;
      record.authorName = authorName;
    }
    await kvPut(KV, 'submission:' + id, JSON.stringify(record));
    try {
      await kvPut(KV, indexKey, JSON.stringify({
        id,
        code: finalCode,
        codeKey: parsed.codeKey,
        fingerprint: parsed.fingerprint,
        status: 'pending',
        created_at: nowIso,
      }));
    } catch (e) {
      try { await KV.delete('submission:' + id); } catch (_) {}
      throw e;
    }
    queued++;
    ids.push(id);
    createdRecords.push({ id, indexKey });
    seen.set(parsed.fingerprint, parsed.codeKey);
  }
  } catch (e) {
    for (const rec of createdRecords) {
      try { await KV.delete(rec.indexKey); } catch (_) {}
      try { await KV.delete('submission:' + rec.id); } catch (_) {}
    }
    throw e;
  }

  if (queued > 0 && authorUid) {
    try {
      const credited = await adjustUserContribution(env, authorUid, {
        score: queued * 3,
        counts: { submissions: queued },
      });
      if (!credited) throw new Error('account not found');
    } catch (e) {
      for (const rec of createdRecords.reverse()) {
        try { await KV.delete(rec.indexKey); } catch (_) {}
        try { await KV.delete('submission:' + rec.id); } catch (_) {}
      }
      throw e;
    }
  }

  return {
    status: 200,
    data: { approved: 0, queued, known, unrecognized, too_small: tooSmall, ids },
  };
}

function suggestionLooksJunk(text) {
  const compact = String(text || "").replace(/\s+/g, "");
  const chars = Array.from(compact);
  if (chars.length < 2) return true;
  if (!/[A-Za-z0-9\u0080-\uFFFF]/.test(compact)) return true;
  const distinct = new Set(chars).size;
  if (chars.length >= 4 && distinct <= 1) return true;
  if (chars.length >= 8 && distinct / chars.length < 0.08) return true;
  return false;
}

async function handleSuggestions(method, url, request, env, body) {
  const KV = env && env.LTX_KV;
  if (url.pathname === '/api/suggestions' && method === 'POST') {
    const b = body || {};
    if (b.hp != null && String(b.hp).trim() !== '') {
      return { status: 403, data: { error: '当前无法提交反馈', reason: 'blocked' } };
    }
    const text = String(b.body ?? b.message ?? b.content ?? '').trim();
    if (!text) return { status: 400, data: { error: '请输入建议或反馈内容', reason: 'empty' } };
    if (suggestionLooksJunk(text)) {
      return { status: 400, data: { error: '请输入有意义的建议内容', reason: 'junk' } };
    }
    if (Array.from(text).length > 500) {
      return { status: 400, data: { error: '最多 500 字', reason: 'tooLong', max: 500 } };
    }
    const clientLabel = str(b.client, 128) || 'anon';
    const clientBucket = clientLabel !== 'anon' ? clientLabel : 'ip:' + clientIpOf(request);
    const now = Date.now();
    const COOLDOWN_MS = 15000;
    const RATE_WINDOW_MS = 10 * 60 * 1000;
    const RATE_MAX = 5;
    const DUP_WINDOW_MS = 10 * 60 * 1000;
    let stateKey = '';
    let pendingState = null;
    if (KV) {
      stateKey = 'sug:state:' + (await sha256b64(clientBucket));
      let state = null;
      try { state = await KV.get(stateKey, 'json'); } catch (_) {}
      if (!state || typeof state !== 'object') state = {};
      const lastAt = Number(state.lastAt) || 0;
      const left = COOLDOWN_MS - (now - lastAt);
      if (lastAt && left > 0) {
        return {
          status: 429,
          data: { error: '提交太快了，请稍后再试', reason: 'cooldown', retry_after: Math.max(1, Math.ceil(left / 1000)) },
        };
      }
      const recent = (Array.isArray(state.recent) ? state.recent : [])
        .map(Number)
        .filter((t) => Number.isFinite(t) && t <= now && now - t < RATE_WINDOW_MS)
        .sort((a, b) => a - b);
      if (recent.length >= RATE_MAX) {
        const oldest = recent[Math.max(0, recent.length - RATE_MAX)];
        return {
          status: 429,
          data: {
            error: '提交过于频繁，请稍后再试',
            reason: 'rate',
            retry_after: Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000)),
          },
        };
      }
      const seen = (Array.isArray(state.hashes) ? state.hashes : [])
        .filter((x) => x && typeof x.h === 'string' && Number.isFinite(Number(x.at)) && now - Number(x.at) < DUP_WINDOW_MS);
      const contentHash = await sha256b64(text);
      if (seen.some((x) => x.h === contentHash)) {
        return { status: 409, data: { error: '已收到相同建议，感谢反馈', reason: 'dup' } };
      }
      pendingState = {
        lastAt: now,
        recent: [...recent, now],
        hashes: [...seen, { h: contentHash, at: now }].slice(-20),
      };
    }
    const id = Date.now();
    const item = {
      id,
      kind: str(b.kind || b.type, 40) || 'suggestion',
      body: text,
      client: clientLabel,
      status: 'new',
      created_at: new Date().toISOString(),
    };
    if (KV) {
      try {
        await kvPut(KV, 'feedback:' + id, JSON.stringify(item));
        if (pendingState) {
          await kvPut(KV, stateKey, JSON.stringify(pendingState), { expirationTtl: 3600 });
        }
      } catch (e) {
        return { status: 503, data: { error: '提交失败，请稍后再试', reason: 'storage' } };
      }
    }
    return { status: 200, data: { ok: true, id } };
  }
  return null;
}

async function handleFeedback(method, url, request, env, body) {
  const KV = env && env.LTX_KV;
  const summarizeLinkFeedback = (rec, client) => {
    const counts = {};
    const reported = [];
    const seen = new Set();
    for (const r of (rec && Array.isArray(rec.reports) ? rec.reports : [])) {
      if (!r || typeof r.link !== 'string' || !r.link || typeof r.client !== 'string') continue;
      const key = r.client + '\u0000' + r.link;
      if (seen.has(key)) continue;
      seen.add(key);
      counts[r.link] = (counts[r.link] || 0) + 1;
      if (client && r.client === client && reported.indexOf(r.link) === -1) reported.push(r.link);
    }
    return { counts, reported };
  };
  const FEEDBACK_BROKEN_GRACE_MS = 72 * 60 * 60 * 1000;
  const feedbackResourceAddedAt = (item, key) => {
    const k = typeof key === 'string' ? key : String(key || '');
    if (!item || typeof item !== 'object' || !k) return 0;
    const resources = Array.isArray(item.resources) ? item.resources : [];
    for (const r of resources) {
      if (r && typeof r === 'object' && (String(r.id || '') === k || String(r.link || '') === k || String(r.linkId || '') === k)) {
        return Number(r.added_at) || 0;
      }
    }
    if (String(item.linkId || '') === k || String(item.link || '') === k) return Number(item.added_at) || 0;
    return Number(item.added_at) || 0;
  };
  const validCode = (c) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(c);

  if (url.pathname === '/api/feedback/link-status' && method === 'GET') {
    const rawCode = str(url.searchParams.get('code') || url.searchParams.get('movie') || '', 64).toUpperCase();
    if (!rawCode || !validCode(rawCode)) {
      return { status: 400, data: { error: '番号格式不对', reason: 'invalidCode' } };
    }
    const client = str(url.searchParams.get('client'), 128);
    let rec = null;
    if (KV) {
      try { rec = await KV.get('linkfb:' + rawCode, 'json'); } catch (_) {}
    }
    const summary = summarizeLinkFeedback(rec, client);
    return { status: 200, data: { code: rawCode, counts: summary.counts, reported: summary.reported } };
  }

  if (url.pathname === '/api/feedback/link-cancel' && method === 'POST') {
    const b = body || {};
    const code = str(b.code || b.movie, 64).toUpperCase();
    if (!code || !validCode(code)) return { status: 400, data: { error: '番号格式不对', reason: 'invalidCode' } };
    const links = (Array.isArray(b.links) ? b.links : []).filter((x) => typeof x === 'string' && x).slice(0, 20);
    const client = str(b.client, 128) || 'anon';
    if (!links.length) return { status: 400, data: { error: '缺少链接', reason: 'invalidLinks' } };
    let rec = null;
    if (KV) {
      try { rec = await KV.get('linkfb:' + code, 'json'); } catch (_) {}
    }
    if (!rec || !Array.isArray(rec.reports)) return { status: 404, data: { error: '反馈不存在', reason: 'notFound' } };
    const drop = new Set(links);
    const before = rec.reports.length;
    rec.reports = rec.reports.filter((r) => !(r && r.client === client && drop.has(r.link)));
    if (rec.reports.length === before) return { status: 404, data: { error: '反馈不存在', reason: 'notFound' } };
    if (KV) {
      try { await KV.put('linkfb:' + code, JSON.stringify(rec)); } catch (_) {}
    }
    const summary = summarizeLinkFeedback(rec, client);
    return { status: 200, data: { ok: true, code, counts: summary.counts, reported: summary.reported } };
  }

  if (url.pathname === '/api/feedback' && method === 'POST') {
    const b = body || {};
    let author = null;
    try {
      const auth = await authUser(request, env);
      author = auth && auth.user;
    } catch (_) {}
    const authorUid = author ? String(author.uid || '') : '';
    const authorName = author ? str(author.displayName, 80).trim() : '';
    const code = str(b.code || b.movie, 64).toUpperCase();
    const reason = str(b.reason || b.kind || b.type, 40);
    const links = (Array.isArray(b.links) ? b.links : []).filter((x) => typeof x === 'string' && x).slice(0, 20);
    if (reason === 'bad_link' || links.length) {
      if (!code || !validCode(code)) return { status: 400, data: { error: '番号格式不对', reason: 'invalidCode' } };
      if (!links.length) return { status: 400, data: { error: '缺少链接', reason: 'invalidLinks' } };
      let catalog = null;
      try { catalog = await loadCatalog(env, request); } catch (_) {}
      const hit = catalog ? findItem(catalog, code) : null;
      if (catalog && !hit) {
        return { status: 404, data: { error: '作品不存在', reason: 'notFound' } };
      }
      if (reason === 'bad_link') {
        const nowMs = Date.now();
        const tooNew = links.some((linkKey) => {
          const addedAt = feedbackResourceAddedAt(hit && hit.item, linkKey);
          return addedAt > 0 && nowMs < addedAt + FEEDBACK_BROKEN_GRACE_MS;
        });
        if (tooNew) {
          return { status: 400, data: { error: '新入库资源需满 72 小时后才可反馈异常', reason: 'tooNew' } };
        }
      }
      const client = str(b.client, 128) || 'anon';
      let rec = null;
      let existed = false;
      if (KV) {
        try {
          const got = await KV.get('linkfb:' + code, 'json');
          if (got && Array.isArray(got.reports)) { rec = got; existed = true; }
        } catch (_) {}
      }
      const previous = existed
        ? {
            ...rec,
            reports: rec.reports.slice(),
            ...(Array.isArray(rec.scoredUids) ? { scoredUids: rec.scoredUids.slice() } : {}),
          }
        : null;
      if (!rec || !Array.isArray(rec.reports)) rec = { reports: [] };
      const scoredUids = Array.isArray(rec.scoredUids) ? rec.scoredUids.slice() : [];
      if (authorUid && scoredUids.indexOf(authorUid) !== -1) {
        const summary = summarizeLinkFeedback(rec, client);
        return { status: 409, data: { error: '已反馈过该作品', reason: 'duplicate', code, counts: summary.counts, reported: summary.reported } };
      }
      const already = new Set(
        rec.reports
          .filter((r) => r && (r.client === client || (!!authorUid && r.authorUid === authorUid)))
          .map((r) => r.link)
      );
      if (links.some((l) => already.has(l))) {
        const summary = summarizeLinkFeedback(rec, client);
        return { status: 409, data: { error: '已反馈过该链接异常', reason: 'duplicate', code, counts: summary.counts, reported: summary.reported } };
      }
      const freshLinks = [...new Set(links)].filter((l) => !already.has(l));
      if (!freshLinks.length) {
        const summary = summarizeLinkFeedback(rec, client);
        return { status: 409, data: { error: '已反馈过该链接异常', reason: 'duplicate', code, counts: summary.counts, reported: summary.reported } };
      }
      const now = Date.now();
      for (const link of freshLinks) rec.reports.push({ link, client, ts: now, ...(authorUid ? { authorUid } : {}) });
      if (rec.reports.length > 2000) rec.reports = rec.reports.slice(-2000);
      if (authorUid) scoredUids.push(authorUid);
      rec.scoredUids = scoredUids;
      const note = str(b.note || b.body || b.message, 2000);
      const evidence = [];
      if (Array.isArray(b.evidence)) {
        for (const item of b.evidence.slice(0, 10)) {
          const s = str(item, 500);
          if (s) evidence.push(s);
        }
      } else if (typeof b.evidence === 'string' && b.evidence.trim()) {
        evidence.push(str(b.evidence, 500));
      }
      const id = newFeedbackRecordId();
      const record = {
        id,
        kind: 'resource_feedback',
        reason: reason || 'not_ltx',
        code,
        links: freshLinks,
        note,
        evidence,
        client,
        status: 'pending',
        created_at: new Date(now).toISOString(),
        ...(authorUid ? { authorUid, authorName, creditApplied: true } : {}),
      };
      if (KV) {
        let wroteLinkfb = false;
        const revertLinkfb = async () => {
          try {
            if (previous) await kvPut(KV, 'linkfb:' + code, JSON.stringify(previous));
            else await KV.delete('linkfb:' + code);
          } catch (_) {}
        };
        try {
          await kvPut(KV, 'linkfb:' + code, JSON.stringify(rec));
          wroteLinkfb = true;
          await kvPut(KV, 'feedback:' + id, JSON.stringify(record));
          if (authorUid) {
            const credited = await adjustUserContribution(env, authorUid, { score: 2, counts: { feedback: 1 } });
            if (!credited) throw new Error('account not found');
          }
        } catch (e) {
          try { if (wroteLinkfb) await KV.delete('feedback:' + id); } catch (_) {}
          await revertLinkfb();
          throw e;
        }
      }
      const summary = summarizeLinkFeedback(rec, client);
      return { status: 200, data: { ok: true, code, id, counts: summary.counts, reported: summary.reported } };
    }
    const id = Date.now();
    const item = {
      id,
      code,
      kind: str(b.kind || b.type || b.reason, 40) || 'feedback',
      body: str(b.body || b.message || b.content || b.text, 2000),
      contact: str(b.contact, 200),
      client: str(b.client, 128) || 'anon',
      status: 'new',
      created_at: new Date().toISOString(),
      ...(authorUid ? { authorUid, authorName, creditApplied: false } : {}),
    };
    if (KV) await KV.put('feedback:' + id, JSON.stringify(item));
    return { status: 200, data: { ok: true, id } };
  }
  return null;
}

function invertContributionDelta(delta) {
  if (!delta) return {};
  const out = {};
  if (Number(delta.score)) out.score = -Number(delta.score);
  if (delta.counts && typeof delta.counts === 'object') {
    const counts = {};
    for (const [key, value] of Object.entries(delta.counts)) {
      if (Number(value)) counts[key] = -Number(value);
    }
    if (Object.keys(counts).length) out.counts = counts;
  }
  return out;
}

async function handleContributionAdmin(method, url, env, body) {
  const KV = env && env.LTX_KV;
  const path = url.pathname;
  const validId = (v) => /^[0-9]{1,20}$/.test(String(v == null ? '' : v));

  if (path === '/api/v2/contributions/review') {
    if (method !== 'POST') return { status: 405, data: { error: 'method not allowed' } };
    if (!KV) return { status: 503, data: { ok: false, reason: 'storage' } };
    const b = body && typeof body === 'object' ? body : {};
    const kind = str(b.kind || 'submission', 20);
    const action = str(b.action, 20);
    const id = String(b.id == null ? '' : b.id).trim();
    const okActions = kind === 'submission' ? ['approve', 'reject'] : kind === 'feedback' ? ['accept', 'reject'] : [];
    if (!okActions.length) return { status: 400, data: { error: 'kind 无效', reason: 'invalidKind' } };
    if (!validId(id)) return { status: 400, data: { error: 'id 无效', reason: 'invalidId' } };
    if (okActions.indexOf(action) === -1) return { status: 400, data: { error: 'action 无效', reason: 'invalidAction' } };
    const key = (kind === 'submission' ? 'submission:' : 'feedback:') + id;
    let record = null;
    try { record = await KV.get(key, 'json'); } catch (_) {}
    if (!record || typeof record !== 'object') return { status: 404, data: { error: '记录不存在', reason: 'notFound' } };
    if (record.status !== 'pending') return { status: 409, data: { error: '记录已处理', reason: 'invalidState', status: record.status } };
    const authorUid = String(record.authorUid || '');
    let delta = null;
    if (kind === 'submission') {
      if (action === 'approve' && authorUid) {
        delta = record.creditApplied === true
          ? { counts: { approvedSubmissions: 1 } }
          : { score: 3, counts: { submissions: 1, approvedSubmissions: 1 } };
      } else if (action === 'reject' && authorUid && record.creditApplied === true) {
        delta = { score: -3 };
      }
    } else if (action === 'accept' && authorUid && record.creditApplied === true) {
      delta = { counts: { acceptedFeedback: 1 } };
    } else if (action === 'reject' && authorUid && record.creditApplied === true) {
      delta = { score: -2 };
    }
    if (delta && authorUid) {
      const updated = await adjustUserContribution(env, authorUid, delta);
      if (!updated) return { status: 404, data: { error: '用户不存在', reason: 'notFound' } };
    }
    let compensation = null;
    if (kind === 'feedback' && action === 'accept' && record.code) {
      try {
        compensation = await grantFeedbackCompensation(env, record.code);
      } catch (e) {
        if (delta && authorUid) {
          try { await adjustUserContribution(env, authorUid, invertContributionDelta(delta)); } catch (_) {}
        }
        throw e;
      }
    }
    record.status = kind === 'submission'
      ? (action === 'approve' ? 'approved' : 'rejected')
      : (action === 'accept' ? 'accepted' : 'rejected');
    record.reviewed_at = new Date().toISOString();
    if (action === 'reject' && authorUid && record.creditApplied === true) record.creditRefunded = true;
    if (kind === 'submission' && action === 'approve' && authorUid) record.creditApplied = true;
    if (compensation && compensation.granted && compensation.granted.length) {
      record.monthlyBonusCompensated = compensation.granted.length;
      record.monthlyBonusCompensatedAt = new Date().toISOString();
    }
    try {
      await kvPut(KV, key, JSON.stringify(record));
    } catch (e) {
      if (compensation && compensation.rollback) {
        try { await compensation.rollback(); } catch (_) {}
      }
      if (delta && authorUid) {
        try { await adjustUserContribution(env, authorUid, invertContributionDelta(delta)); } catch (_) {}
      }
      throw e;
    }
    return {
      status: 200,
      data: {
        ok: true,
        kind,
        id: String(record.id == null ? id : record.id),
        status: record.status,
        creditApplied: record.creditApplied === true,
      },
    };
  }

  if (path === '/api/v2/contributions/pending') {
    if (method !== 'GET') return { status: 405, data: { error: 'method not allowed' } };
    if (!KV) return { status: 503, data: { ok: false, reason: 'storage' } };
    const kind = str(url.searchParams.get('kind') || 'submission', 20);
    if (kind !== 'submission' && kind !== 'feedback') {
      return { status: 400, data: { error: 'kind 无效', reason: 'invalidKind' } };
    }
    const limitRaw = parseInt(url.searchParams.get('limit') || '20', 10);
    const limit = Math.min(100, Math.max(1, Number.isFinite(limitRaw) ? limitRaw : 20));
    const prefix = kind === 'submission' ? 'submission:' : 'feedback:';
    // Submission ids are deterministic hashes, so KV key order is unrelated to
    // creation time.  Lists therefore have to scan all matching records before
    // selecting the newest ones (a previous 200-record prefix missed new rows).
    const keys = await listKeys(KV, prefix);
    const items = [];
    for (let i = 0; i < keys.length; i += 50) {
      const batch = keys.slice(i, i + 50);
      const rows = await Promise.all(batch.map(async (name) => {
        try { return await KV.get(name, 'json'); } catch (_) { return null; }
      }));
      for (const rec of rows) {
        if (!rec || rec.status !== 'pending') continue;
        if (kind === 'feedback' && !(Array.isArray(rec.links) && rec.links.length)) continue;
        items.push(rec);
      }
    }
    const createdAt = (rec) => {
      const t = Date.parse(String((rec && rec.created_at) || ''));
      if (Number.isFinite(t)) return t;
      const n = Number(rec && rec.id);
      return Number.isFinite(n) ? (n > 1e15 ? Math.floor(n / 1000) : n) : 0;
    };
    items.sort((a, b) => createdAt(b) - createdAt(a) || Number(b.id || 0) - Number(a.id || 0));
    return { status: 200, data: { ok: true, kind, scanned: keys.length, total: items.length, items: items.slice(0, limit) } };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Playlists (anonymous edit-key model, KV-backed)
// ---------------------------------------------------------------------------
const LIST_PREFIX = 'ulist:';
const LIST_LIKE_PREFIX = 'ulike:';
const LIST_ID_CHARS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LIST_EDIT_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
const LIST_SCORE_MIN_ITEMS = 10;
const LIST_SCORE_BASE = 2;
const LIST_SCORE_LIKE = 0.5;
const LIST_SCORE_MAX_LISTS = 15;
const LIST_SCORE_DAILY_LISTS = 2;

function randChars(alphabet, len) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

function cleanListId(v) {
  const s = String(v == null ? '' : v).trim();
  return /^[A-Za-z0-9_-]{6,16}$/.test(s) ? s : '';
}

function cleanListEditKey(v) {
  const s = String(v == null ? '' : v).trim();
  return /^[A-Za-z0-9_-]{16,64}$/.test(s) ? s : '';
}

function parseEditKeysHeader(request) {
  try {
    const raw = request.headers.get('X-LTX-Edit-Keys');
    if (!raw) return {};
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      const id = cleanListId(k);
      const key = cleanListEditKey(v);
      if (id && key) out[id] = key;
    }
    return out;
  } catch (_) {
    return {};
  }
}

function normalizeListItems(items) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(items)) return out;
  for (const raw of items.slice(0, 3000)) {
    const code = str(typeof raw === 'string' ? raw : raw && raw.code, 64).toUpperCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const row = { code };
    const note = str(typeof raw === 'object' && raw ? raw.note : '', 200);
    if (note) row.note = note;
    out.push(row);
  }
  return out;
}

async function catalogItemsForList(catalog, items) {
  const out = [];
  for (const row of items) {
    const hit = catalog ? findItem(catalog, row.code) : null;
    if (hit) {
      const obj = Object.assign({}, hit.item);
      if (row.note) obj.note = row.note;
      out.push(obj);
    } else {
      const obj = {
        code: row.code, title: '', title_zh: '', actors: [], date: '', maker: '', cover: '', url: '',
        score: 0, votes: 0, pending: true, shot: '', subtitle: '', link: '', linkType: '', size: 0, genres: [],
      };
      if (row.note) obj.note = row.note;
      out.push(obj);
    }
  }
  return out;
}

function listCovers(catalog, items) {
  const covers = [];
  for (const row of items) {
    if (covers.length >= 12) break;
    const hit = catalog ? findItem(catalog, row.code) : null;
    if (hit && hit.item && hit.item.cover) {
      covers.push({ code: row.code, cover: hit.item.cover, title: hit.item.title_zh || hit.item.title || '' });
    }
  }
  return covers;
}

function kvListMeta(rec, opts) {
  const client = (opts && opts.client) || '';
  const editKeys = (opts && opts.editKeys) || null;
  const likedBy = normalizeCommentLikers(rec.likedBy);
  return {
    id: rec.id,
    title: rec.title || '',
    description: rec.description || '',
    visibility: rec.visibility === 'public' ? 'public' : 'unlisted',
    itemCount: Array.isArray(rec.items) ? rec.items.length : Number(rec.itemCount) || 0,
    likes: (Number(rec.baseLikes) || 0) + likedBy.length,
    liked: commentHasLiked(likedBy, client, opts && opts.authUid),
    mine: !!((rec.editKey && editKeys && editKeys[rec.id] === rec.editKey) || ((opts && opts.authUid) && rec.authorUid === opts.authUid)),
    authorUid: rec.authorUid || '',
    authorName: rec.authorName || '',
    authorLevel: Number(rec.authorLevel) || 0,
    covers: Array.isArray(rec.covers) ? rec.covers : [],
    version: Number(rec.version) || 1,
    createdAt: Number(rec.createdAt) || 0,
    updatedAt: Number(rec.updatedAt) || 0,
  };
}

async function readKvList(env, id) {
  if (!env || !env.LTX_KV || !id) return null;
  try {
    const rec = await env.LTX_KV.get(LIST_PREFIX + id, 'json');
    return rec && typeof rec === 'object' ? rec : null;
  } catch (_) {
    return null;
  }
}

async function kvPublicRecords(env) {
  const KV = env && env.LTX_KV;
  if (!KV || typeof KV.list !== 'function') return [];
  const out = [];
  let cursor = null;
  for (let i = 0; i < 5; i++) {
    let page;
    try {
      page = await KV.list(cursor ? { prefix: LIST_PREFIX, cursor } : { prefix: LIST_PREFIX });
    } catch (_) {
      break;
    }
    for (const k of page.keys || []) {
      try {
        const rec = await KV.get(k.name, 'json');
        if (rec && rec.id && rec.visibility === 'public') out.push(rec);
      } catch (_) {}
    }
    if (page.list_complete) break;
    cursor = page.cursor;
  }
  return out;
}

async function seedListMeta(env, seed, client, authUid) {
  let likedBy = [];
  if (env && env.LTX_KV) {
    try {
      const ov = await env.LTX_KV.get(LIST_LIKE_PREFIX + seed.id, 'json');
      if (ov && Array.isArray(ov.likedBy)) likedBy = normalizeCommentLikers(ov.likedBy);
    } catch (_) {}
  }
  return Object.assign({}, seed, {
    likes: (Number(seed.likes) || 0) + likedBy.length,
    liked: commentHasLiked(likedBy, client, authUid),
    mine: false,
  });
}

async function fullListData(catalog, rec, opts) {
  const meta = kvListMeta(rec, opts);
  const items = await catalogItemsForList(catalog, Array.isArray(rec.items) ? rec.items : []);
  const out = Object.assign({}, meta, { items });
  if (opts && opts.includeEditKey && rec.editKey) out.editKey = rec.editKey;
  return out;
}

function listScoreTarget(rec) {
  if (!rec || rec.visibility !== 'public') return 0;
  if (!Array.isArray(rec.items) || rec.items.length < LIST_SCORE_MIN_ITEMS) return 0;
  const likes = normalizeCommentLikers(rec.likedBy).length;
  return Math.round((LIST_SCORE_BASE + likes * LIST_SCORE_LIKE) * 10) / 10;
}

// A user may have at most 15 reward-scoring public lists, with at most two new
// lists entering the program per UTC+8 day.  Once a list has entered the
// program its slot is kept even if the list is hidden or deleted, so a slot
// cannot be recycled to collect the base award more than 15 times.  Lists
// that qualified before this cap existed stay in the program.
function listRewardAllowed(user, rec, qualifies) {
  if (!user.listReward || typeof user.listReward !== 'object' || Array.isArray(user.listReward)) {
    user.listReward = {};
  }
  const reward = user.listReward;
  if (!reward.lists || typeof reward.lists !== 'object' || Array.isArray(reward.lists)) reward.lists = {};
  if (typeof reward.day !== 'string') reward.day = '';
  reward.dayCount = Math.max(0, Math.floor(Number(reward.dayCount) || 0));
  if (reward.lists[rec.id]) return true;
  if (rec.rewardVersion === 2 && (Number(rec.rewardTotal) || 0) > 0) {
    reward.lists[rec.id] = { at: Number(rec.createdAt) || 0, day: 'legacy' };
    return true;
  }
  if (!qualifies) return false;
  const today = commentScoreDay(Date.now());
  if (reward.day !== today) {
    reward.day = today;
    reward.dayCount = 0;
  }
  if (Object.keys(reward.lists).length >= LIST_SCORE_MAX_LISTS || reward.dayCount >= LIST_SCORE_DAILY_LISTS) {
    return false;
  }
  reward.lists[rec.id] = { at: Date.now(), day: today };
  reward.dayCount += 1;
  return true;
}

// Bring a list's contribution award in line with its current visibility,
// item count and unique likes.  The list stores the amount already settled in
// rewardTotal so every reward/deduction is applied at most once.
async function reconcileListScore(env, rec, opts) {
  if (!rec || !rec.id || !env || !env.LTX_KV) return false;
  const authorUid = String(rec.authorUid || '');
  if (!authorUid) return false;
  const user = await readUser(env, authorUid);
  if (!user) return false;
  user.awarded = user.awarded && typeof user.awarded === 'object' ? user.awarded : {};
  user.contribution = user.contribution && typeof user.contribution === 'object' ? user.contribution : {};
  let delta = 0;
  let prior = Number(rec.rewardTotal);
  if (!Number.isFinite(prior)) prior = 0;
  if (rec.rewardVersion !== 2) {
    if (!user.awarded.publicListV2) {
      // Older clone versions gave one flat +2 for the first public list
      // regardless of its size.  Take that legacy award back once before the
      // exact 10-item / per-like model starts tracking this list.
      if (user.awarded.publicList) delta -= LIST_SCORE_BASE;
      user.awarded.publicListV2 = true;
    }
    prior = 0;
  }
  const qualifies = !(opts && opts.deleted) &&
    rec.visibility === 'public' &&
    Array.isArray(rec.items) &&
    rec.items.length >= LIST_SCORE_MIN_ITEMS;
  const allowed = listRewardAllowed(user, rec, qualifies);
  const target = opts && opts.deleted ? 0 : (allowed ? listScoreTarget(rec) : 0);
  delta = Math.round((delta + target - prior) * 10) / 10;
  if (delta) {
    const score = Number(user.contribution.score) || 0;
    user.contribution.score = Math.max(0, Math.round((score + delta) * 10) / 10);
  }
  rec.rewardVersion = 2;
  rec.rewardTotal = target;
  await writeUser(env, user);
  return delta !== 0;
}

function applyListLike(likedBy, client, authUid, like) {
  const guestKey = commentLikerKey(client, '');
  const accountKey = commentLikerKey(client, authUid);
  const activeKey = accountKey || guestKey;
  if (like) {
    if (activeKey && likedBy.indexOf(activeKey) === -1) {
      const gi = authUid && guestKey ? likedBy.indexOf(guestKey) : -1;
      if (gi !== -1) likedBy[gi] = activeKey;
      else likedBy.push(activeKey);
    }
  } else if (activeKey) {
    const targets = authUid ? [accountKey, guestKey] : [guestKey];
    for (const key of targets) {
      const idx = likedBy.indexOf(key);
      if (idx !== -1) likedBy.splice(idx, 1);
    }
  }
  return likedBy;
}

async function handleLists(method, url, request, env, body) {
  const path = url.pathname;
  const KV = env && env.LTX_KV;
  const isListsRoot = path === '/api/lists';
  const isListItem = path.indexOf('/api/lists/') === 0;
  if (!isListsRoot && !isListItem) return null;
  const editKeys = parseEditKeysHeader(request);
  const headerKey = cleanListEditKey(request.headers.get('X-LTX-Edit-Key') || '');
  const b = body && typeof body === 'object' ? body : {};
  const client = str(url.searchParams.get('client') || b.client || request.headers.get('X-LTX-Client') || '', 128);
  let authNow = null;
  try {
    authNow = await authUser(request, env);
  } catch (_) {}
  const authUid = authNow && authNow.user ? authNow.user.uid : '';
  const authName = authNow && authNow.user ? String(authNow.user.displayName || '') : '';
  const metaOpts = { client, editKeys, authUid };

  if (isListsRoot && method === 'GET') {
    const scope = url.searchParams.get('scope') || 'public';
    const sort = url.searchParams.get('sort') || 'hot';
    const q = foldHan(str(url.searchParams.get('q'), 80).toLowerCase());
    const author = foldHan(str(url.searchParams.get('author'), 80).toLowerCase());
    const codeFilter = str(url.searchParams.get('code'), 64).toUpperCase();
    const limitRaw = Number.parseInt(url.searchParams.get('limit') || '20', 10);
    const offsetRaw = Number.parseInt(url.searchParams.get('offset') || '0', 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, limitRaw), 60) : 20;
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0;

    if (scope === 'mine') {
      const seen = new Set();
      const mineItems = [];
      const pushMine = (rec) => {
        if (!rec || seen.has(rec.id)) return;
        seen.add(rec.id);
        const meta = kvListMeta(rec, metaOpts);
        meta.mine = true;
        if (codeFilter) {
          const hit = (rec.items || []).find((x) => x.code === codeFilter);
          meta.probe = { code: codeFilter, contains: !!hit, note: hit && hit.note ? hit.note : '' };
        }
        mineItems.push(meta);
      };
      for (const id of Object.keys(editKeys).slice(0, 60)) {
        const rec = await readKvList(env, id);
        if (!rec || rec.editKey !== editKeys[id]) continue;
        pushMine(rec);
      }
      if (authUid && authNow && authNow.user && Array.isArray(authNow.user.ownedLists)) {
        for (const id of authNow.user.ownedLists.slice(-200)) {
          const rec = await readKvList(env, id);
          if (rec && rec.authorUid === authUid) pushMine(rec);
        }
      }
      if (authUid && KV && typeof KV.list === 'function') {
        try {
          let cursor = null;
          for (let i = 0; i < 5; i++) {
            const page = await KV.list(cursor ? { prefix: LIST_PREFIX, cursor } : { prefix: LIST_PREFIX });
            for (const k of page.keys || []) {
              const rec = await KV.get(k.name, 'json');
              if (rec && rec.authorUid === authUid) pushMine(rec);
            }
            if (page.list_complete) break;
            cursor = page.cursor;
          }
        } catch (_) {}
      }
      mineItems.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
      return { status: 200, data: { items: mineItems, total: mineItems.length, hasMore: false } };
    }

    let items = [];
    if (scope === 'public') {
      const seed = await loadPublicLists(env, request);
      for (const s of seed) items.push(await seedListMeta(env, s, client, authUid));
      for (const rec of await kvPublicRecords(env)) items.push(kvListMeta(rec, metaOpts));
      if (q) {
        items = items.filter((x) => foldHan((String(x.title || '') + ' ' + String(x.description || '')).toLowerCase()).indexOf(q) !== -1);
      }
      if (author) {
        items = items.filter((x) =>
          String(x.authorUid || '').toLowerCase() === author ||
          foldHan(String(x.authorName || '').toLowerCase()).indexOf(author) !== -1
        );
      }
      if (sort === 'new') items.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
      else if (sort === 'items') items.sort((a, b) => Number(b.itemCount || 0) - Number(a.itemCount || 0));
      else items.sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0) || Number(b.createdAt || 0) - Number(a.createdAt || 0));
    } else if (scope === 'saved') {
      const seed = await loadPublicLists(env, request);
      const ids = (url.searchParams.get('ids') || '').split(',').map((x) => cleanListId(x)).filter(Boolean).slice(0, 60);
      for (const id of ids) {
        const s = seed.find((x) => String(x.id) === id);
        if (s) {
          items.push(await seedListMeta(env, s, client, authUid));
          continue;
        }
        const rec = await readKvList(env, id);
        if (rec) items.push(kvListMeta(rec, metaOpts));
      }
    } else {
      return { status: 400, data: { error: '未知的片单范围', reason: 'invalidScope' } };
    }
    const pageItems = items.slice(offset, offset + limit).map((x) => {
      const out = Object.assign({}, x);
      delete out.likedBy;
      delete out.editKey;
      return out;
    });
    return { status: 200, data: { items: pageItems, total: items.length, hasMore: offset + pageItems.length < items.length } };
  }

  if (isListItem && method === 'GET') {
    const id = cleanListId(path.slice('/api/lists/'.length));
    if (!id) return { status: 404, data: { reason: 'notFound' } };
    let catalog = null;
    try {
      catalog = await loadCatalog(env, request);
    } catch (_) {}
    const seed = await loadPublicLists(env, request);
    const found = seed.find((x) => String(x.id) === id);
    if (found) {
      const seen = new Set();
      const items = [];
      for (const cover of Array.isArray(found.covers) ? found.covers : []) {
        const code = String((cover && cover.code) || '').toUpperCase();
        if (!code || seen.has(code)) continue;
        seen.add(code);
        const hit = catalog ? findItem(catalog, code) : null;
        if (hit) items.push(hit.item);
      }
      const meta = await seedListMeta(env, found, client, authUid);
      return { status: 200, data: Object.assign({}, meta, { items }) };
    }
    const rec = await readKvList(env, id);
    if (!rec) return { status: 404, data: { reason: 'notFound' } };
    const mine = !!(headerKey && rec.editKey === headerKey) || !!(editKeys[id] && editKeys[id] === rec.editKey) || !!(authUid && rec.authorUid === authUid);
    const data = await fullListData(catalog, rec, { client, editKeys, authUid });
    data.mine = mine;
    return { status: 200, data };
  }

  if (!KV) return { status: 503, data: { error: '片单服务尚未启用', reason: 'kvUnavailable' } };

  if (isListsRoot && method === 'POST') {
    const title = str(b.title, 80).trim();
    if ([...title].length < 2) return { status: 400, data: { error: '片单标题至少需要 2 个字', reason: 'invalidTitle' } };
    const description = str(b.description, 200);
    const visibility = b.visibility === 'public' ? 'public' : 'unlisted';
    const items = normalizeListItems(b.items);
    let catalog = null;
    try {
      catalog = await loadCatalog(env, request);
    } catch (_) {}
    let id = '';
    const seed = await loadPublicLists(env, request);
    for (let i = 0; i < 6; i++) {
      const cand = randChars(LIST_ID_CHARS, 8);
      if (seed.some((s) => String(s.id) === cand)) continue;
      if (await readKvList(env, cand)) continue;
      id = cand;
      break;
    }
    if (!id) return { status: 500, data: { error: '片单创建失败', reason: 'listId' } };
    const now = Date.now();
    const authorUid = authUid || (client ? 'u_' + client.slice(0, 8) : 'u_anon0000');
    const rec = {
      id, title, description, visibility, items, baseLikes: 0, likedBy: [],
      authorUid, authorName: authUid ? authName : '', authorLevel: authUid ? 1 : 0, covers: listCovers(catalog, items),
      version: 1, createdAt: now, updatedAt: now, editKey: randChars(LIST_EDIT_CHARS, 26), client,
    };
    await kvPut(KV, LIST_PREFIX + id, JSON.stringify(rec));
    if (authUid && authNow && authNow.user) {
      try {
        const owner = (await readUser(env, authUid)) || authNow.user;
        if (!Array.isArray(owner.ownedLists)) owner.ownedLists = [];
        owner.ownedLists = owner.ownedLists.filter((x) => x !== id).slice(-199);
        owner.ownedLists.push(id);
        await writeUser(env, owner);
      } catch (_) {}
    }
    try {
      await reconcileListScore(env, rec);
      await kvPut(KV, LIST_PREFIX + id, JSON.stringify(rec));
    } catch (_) {}
    const data = await fullListData(catalog, rec, { client, editKeys, authUid, includeEditKey: true });
    data.mine = true;
    return { status: 200, data };
  }

  if (path === '/api/lists/update' && method === 'POST') {
    const id = cleanListId(b.id);
    const rec = await readKvList(env, id);
    if (!rec) return { status: 404, data: { reason: 'notFound' } };
    const ek = cleanListEditKey(b.editKey || '') || headerKey;
    const ownedByAccount = !!(authUid && rec.authorUid === authUid);
    if (!ownedByAccount && (!ek || ek !== rec.editKey)) return { status: 403, data: { error: '无权编辑该片单', reason: 'forbidden' } };
    if (b.expectedVersion != null && Number(b.expectedVersion) !== Number(rec.version)) {
      return { status: 409, data: { error: '片单已在其他设备更新', reason: 'versionConflict' } };
    }
    const title = str(b.title != null ? b.title : rec.title, 80).trim();
    if ([...title].length < 2) return { status: 400, data: { error: '片单标题至少需要 2 个字', reason: 'invalidTitle' } };
    let catalog = null;
    try {
      catalog = await loadCatalog(env, request);
    } catch (_) {}
    rec.title = title;
    rec.description = b.description != null ? str(b.description, 200) : rec.description || '';
    rec.visibility = b.visibility === 'public' ? 'public' : b.visibility === 'unlisted' ? 'unlisted' : rec.visibility;
    if (b.items != null) rec.items = normalizeListItems(b.items);
    rec.covers = listCovers(catalog, rec.items || []);
    rec.version = Number(rec.version) + 1;
    rec.updatedAt = Date.now();
    try {
      await reconcileListScore(env, rec);
    } catch (_) {}
    await kvPut(KV, LIST_PREFIX + id, JSON.stringify(rec));
    const data = await fullListData(catalog, rec, { client, editKeys, authUid });
    data.mine = true;
    return { status: 200, data };
  }

  if (path === '/api/lists/items' && method === 'POST') {
    const id = cleanListId(b.id);
    const rec = await readKvList(env, id);
    if (!rec) return { status: 404, data: { reason: 'notFound' } };
    const ek = cleanListEditKey(b.editKey || '') || headerKey;
    const ownedByAccount = !!(authUid && rec.authorUid === authUid);
    if (!ownedByAccount && (!ek || ek !== rec.editKey)) return { status: 403, data: { error: '无权编辑该片单', reason: 'forbidden' } };
    if (b.expectedVersion != null && Number(b.expectedVersion) !== Number(rec.version)) {
      return { status: 409, data: { error: '片单已在其他设备更新', reason: 'versionConflict' } };
    }
    const action = b.action === 'remove' ? 'remove' : 'add';
    const incoming = normalizeListItems(
      Array.isArray(b.codes) ? b.codes.map((c) => ({ code: c })) : b.code ? [{ code: b.code }] : []
    );
    let catalog = null;
    try {
      catalog = await loadCatalog(env, request);
    } catch (_) {}
    let items = Array.isArray(rec.items) ? rec.items.slice() : [];
    if (action === 'remove') {
      const drop = new Set(incoming.map((x) => x.code));
      items = items.filter((x) => !drop.has(x.code));
    } else {
      const have = new Set(items.map((x) => x.code));
      for (const row of incoming) if (!have.has(row.code)) { items.push(row); have.add(row.code); }
    }
    rec.items = items;
    rec.covers = listCovers(catalog, items);
    rec.version = Number(rec.version) + 1;
    rec.updatedAt = Date.now();
    try {
      await reconcileListScore(env, rec);
    } catch (_) {}
    await kvPut(KV, LIST_PREFIX + id, JSON.stringify(rec));
    const data = await fullListData(catalog, rec, { client, editKeys, authUid });
    data.mine = true;
    return { status: 200, data };
  }

  if (path === '/api/lists/delete' && method === 'POST') {
    const id = cleanListId(b.id);
    const rec = await readKvList(env, id);
    if (!rec) return { status: 404, data: { reason: 'notFound' } };
    const ek = cleanListEditKey(b.editKey || '') || headerKey;
    const ownedByAccount = !!(authUid && rec.authorUid === authUid);
    if (!ownedByAccount && (!ek || ek !== rec.editKey)) return { status: 403, data: { error: '无权编辑该片单', reason: 'forbidden' } };
    try {
      await reconcileListScore(env, rec, { deleted: true });
    } catch (_) {}
    await KV.delete(LIST_PREFIX + id);
    try {
      await KV.delete(LIST_LIKE_PREFIX + id);
    } catch (_) {}
    try {
      const owner = await readUser(env, rec.authorUid);
      if (owner && Array.isArray(owner.ownedLists) && owner.ownedLists.indexOf(id) !== -1) {
        owner.ownedLists = owner.ownedLists.filter((x) => x !== id);
        await writeUser(env, owner);
      }
    } catch (_) {}
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/lists/like' && method === 'POST') {
    const id = cleanListId(b.id);
    if (!id) return { status: 404, data: { reason: 'notFound' } };
    const like = !!b.like;
    const cl = str(b.client || client || 'anon', 128);
    const seed = await loadPublicLists(env, request);
    const s = seed.find((x) => String(x.id) === id);
    if (s) {
      if (like && authUid && String(s.authorUid || '') === authUid) {
        return { status: 403, data: { error: '不能给自己点赞', reason: 'own' } };
      }
      let ov = null;
      try {
        ov = await KV.get(LIST_LIKE_PREFIX + id, 'json');
      } catch (_) {}
      const likedBy = normalizeCommentLikers(ov && ov.likedBy);
      applyListLike(likedBy, cl, authUid, like);
      await kvPut(KV, LIST_LIKE_PREFIX + id, JSON.stringify({ likedBy }));
      return { status: 200, data: { likes: (Number(s.likes) || 0) + likedBy.length, liked: commentHasLiked(likedBy, cl, authUid) } };
    }
    const rec = await readKvList(env, id);
    if (!rec) return { status: 404, data: { reason: 'notFound' } };
    if (like && ((authUid && rec.authorUid === authUid) || (rec.client && rec.client === cl))) {
      return { status: 403, data: { error: '不能给自己点赞', reason: 'own' } };
    }
    const likedBy = normalizeCommentLikers(rec.likedBy);
    applyListLike(likedBy, cl, authUid, like);
    rec.likedBy = likedBy;
    try {
      await reconcileListScore(env, rec);
    } catch (_) {}
    await kvPut(KV, LIST_PREFIX + id, JSON.stringify(rec));
    return { status: 200, data: { likes: (Number(rec.baseLikes) || 0) + likedBy.length, liked: commentHasLiked(likedBy, cl, authUid) } };
  }

  return { status: 404, data: { reason: 'notFound' } };
}

// ---------------------------------------------------------------------------
// Accounts (stateless signed cookie + KV user records + cloud-sync state)
// ---------------------------------------------------------------------------
const AUTH_COOKIE = 'ltx_u';
const AUTH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const AUTH_HMAC_SECRET = 'ltx-auth-cookie-v1-9f3c1a7d5e2b4c6f8a0d3e5b7c9f1a2b';
const SYNC_KINDS = new Set([
  'want', 'added', 'fav_actor', 'fav_seen', 'block_actor', 'saved_list',
  'dismiss', 'dislike_genre', 'dislike_actor', 'expect',
]);
const SYNC_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const AUTH_EMAIL_DOMAINS = new Set('gmail.com,googlemail.com,outlook.com,hotmail.com,live.com,msn.com,icloud.com,me.com,mac.com,yahoo.com,qq.com,foxmail.com,163.com,126.com,yeah.net,sina.com,sina.cn,aliyun.com,139.com,189.cn,yahoo.co.jp,naver.com,daum.net,hanmail.net,kakao.com,yahoo.com.tw,yahoo.com.hk,proton.me,protonmail.com'.split(','));

function emailDomainError(email) {
  const at = email.indexOf('@');
  if (at < 1) return 'invalidEmail';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!AUTH_EMAIL_DOMAINS.has(domain)) return 'emailDomainNotAllowed';
  if (local.indexOf('+') !== -1) return 'emailPlusNotAllowed';
  return '';
}

const USER_CACHE = new Map();
let hmacKeyPromise = null;

function hmacKey() {
  if (!hmacKeyPromise) {
    hmacKeyPromise = crypto.subtle.importKey('raw', enc(AUTH_HMAC_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }
  return hmacKeyPromise;
}

async function signPayload(obj) {
  const p = b64u(enc(JSON.stringify(obj)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), enc(p)));
  return p + '.' + b64u(sig);
}

async function verifyPayload(token) {
  try {
    const i = token.indexOf('.');
    if (i < 1) return null;
    const p = token.slice(0, i);
    const sig = ub64u(token.slice(i + 1));
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(), sig, enc(p));
    if (!ok) return null;
    const obj = JSON.parse(new TextDecoder().decode(ub64u(p)));
    if (!obj || typeof obj.u !== 'string' || typeof obj.s !== 'string' || typeof obj.e !== 'number') return null;
    if (obj.e <= Date.now()) return null;
    return obj;
  } catch (_) {
    return null;
  }
}

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return '';
}

function cookieFor(url, name, value, maxAge) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return name + '=' + value + '; Path=/; Max-Age=' + maxAge + '; HttpOnly; SameSite=Lax' + secure;
}

async function sha256b64(str) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc(str)));
  return b64u(d);
}

async function hashPassword(password, saltBytes, iterations) {
  const km = await crypto.subtle.importKey('raw', enc(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBytes, iterations: iterations || 100000, hash: 'SHA-256' }, km, 256);
  return b64u(new Uint8Array(bits));
}

function deviceHint(request) {
  const ua = request.headers.get('User-Agent') || '';
  let b = 'Browser';
  if (/Edg\//.test(ua)) b = 'Edge';
  else if (/Chrome\//.test(ua)) b = 'Chrome';
  else if (/Firefox\//.test(ua)) b = 'Firefox';
  else if (/Safari\//.test(ua)) b = 'Safari';
  let os = '';
  if (/Windows/.test(ua)) os = 'Windows';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iOS/.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  return os ? b + ' · ' + os : b;
}

async function readUser(env, uid) {
  if (!uid) return null;
  let u = null;
  if (env && env.LTX_KV) {
    try {
      u = await env.LTX_KV.get('user:' + uid, 'json');
    } catch (_) {}
  }
  if (u && typeof u === 'object') {
    USER_CACHE.set(uid, u);
    return u;
  }
  return USER_CACHE.get(uid) || null;
}

async function writeUser(env, user) {
  USER_CACHE.set(user.uid, user);
  if (env && env.LTX_KV) {
    await kvPut(env.LTX_KV, 'user:' + user.uid, JSON.stringify(user));
  }
}

// Nickname uniqueness is indexed by name:<sha256>. Login and recovery
// backfill missing entries for accounts that predate this index; profile
// saves never scan all users because that exhausts Worker operations.
// Returns null only when the account KV binding is unavailable.
async function backfillNicknameIndex(env, user) {
  const KV = env && env.LTX_KV;
  if (!KV || !user) return;
  const name = str(user.displayName, 80).trim();
  if (!name) return;
  try {
    const key = 'name:' + (await sha256b64(name));
    if (!(await KV.get(key))) await KV.put(key, user.uid);
  } catch (_) {}
}

async function findNicknameOwner(env, name, key) {
  const KV = env && env.LTX_KV;
  if (!KV) return null;
  const indexed = await KV.get(key);
  if (indexed) {
    const indexedUser = await readUser(env, indexed);
    if (indexedUser && str(indexedUser.displayName, 80).trim() === name) return String(indexed);
    try { await KV.delete(key); } catch (_) {}
  }
  // Nicknames are stored in the per-name index.  Do not fall back to a full
  // scan of every user record: that costs one KV read per account and makes
  // a profile update fail once the user collection grows past the Worker
  // operation limit.
  return '';
}

async function authUser(request, env) {
  const token = readCookie(request, AUTH_COOKIE);
  if (!token) return null;
  const claims = await verifyPayload(token);
  if (!claims) return null;
  const user = await readUser(env, claims.u);
  if (!user) return null;
  if (env && env.LTX_KV) {
    try {
      let alive = false;
      if (Array.isArray(user.sessions)) {
        alive = user.sessions.some((x) => x && x.id === claims.s && (Number(x.expiresAt) || 0) > Date.now());
      }
      if (!alive) {
        const sess = await env.LTX_KV.get('usess:' + claims.u + ':' + claims.s);
        alive = !!sess;
      }
      if (!alive) return null;
    } catch (_) {}
  }
  return { user, sid: claims.s };
}

async function createSession(env, user, request, url) {
  const sid = b64u(crypto.getRandomValues(new Uint8Array(12)));
  const now = Date.now();
  const exp = now + AUTH_TTL_MS;
  try {
    if (env && env.LTX_KV) {
      await env.LTX_KV.put(
        'usess:' + user.uid + ':' + sid,
        JSON.stringify({ id: sid, deviceHint: deviceHint(request), createdAt: now, lastUsedAt: now, expiresAt: exp }),
        { expirationTtl: 2592000 }
      );
    }
  } catch (_) {}
  try {
    if (!Array.isArray(user.sessions)) user.sessions = [];
    user.sessions = user.sessions.filter((x) => x && x.id && (Number(x.expiresAt) || 0) > now && x.id !== sid).slice(-19);
    user.sessions.push({ id: sid, deviceHint: deviceHint(request), createdAt: now, lastUsedAt: now, expiresAt: exp });
    await writeUser(env, user);
  } catch (_) {}
  const token = await signPayload({ u: user.uid, s: sid, e: exp });
  return { sid, token };
}

async function revokeOtherSessions(env, user, keepSid) {
  let revoked = 0;
  const KV = env && env.LTX_KV;
  const keep = [];
  for (const x of (Array.isArray(user.sessions) ? user.sessions : [])) {
    if (!x || !x.id) continue;
    if (x.id === keepSid) { keep.push(x); continue; }
    try { if (KV) await KV.delete('usess:' + user.uid + ':' + x.id); } catch (_) {}
    revoked++;
  }
  user.sessions = keep;
  try { await writeUser(env, user); } catch (_) {}
  if (KV) {
    try {
      const page = await KV.list({ prefix: 'usess:' + user.uid + ':' });
      for (const k of page.keys || []) {
        const sid = k.name.slice(('usess:' + user.uid + ':').length);
        if (keepSid && sid === keepSid) continue;
        await KV.delete(k.name);
      }
    } catch (_) {}
  }
  return revoked;
}

function contributionOf(user, today) {
  const c = (user && user.contribution) || {};
  const score = Number(c.score) || 0;
  const level = quotaTierForScore(score);
  const storedFloor = Math.max(1, Math.min(6, Math.floor(Number(c.levelFloor) || 0)));
  return {
    score,
    level,
    levelFloor: Math.max(level, storedFloor),
    submissions: Number(c.submissions) || 0,
    feedback: Number(c.feedback) || 0,
    approvedSubmissions: Number(c.approvedSubmissions) || 0,
    acceptedFeedback: Number(c.acceptedFeedback) || 0,
    submissionDownloads: Number(c.submissionDownloads) || 0,
    submissionDownloadPoints: Number(c.submissionDownloadPoints) || 0,
    checkins: Number(c.checkins) || 0,
    checkedInToday: c.lastCheckin === today,
  };
}

function publicSyncState(user, since) {
  const cols = [];
  const entries = user && user.entries && typeof user.entries === 'object' ? user.entries : {};
  for (const key of Object.keys(entries)) {
    const e = entries[key];
    if (!e || typeof e !== 'object') continue;
    if (Number(e.seq || 0) <= since) continue;
    const row = { kind: e.kind, key: e.key, deleted: !!e.deleted, updatedAt: Number(e.updatedAt) || 0 };
    if (e.meta != null) row.meta = String(e.meta);
    cols.push(row);
  }
  cols.sort((a, b) => Number(a.updatedAt) - Number(b.updatedAt));
  return { cursor: Number(user && user.cursor) || 0, collections: cols };
}

function authPayload(user) {
  const st = publicSyncState(user, 0);
  return {
    userId: user.uid,
    email: user.email || '',
    displayName: user.displayName || '',
    blocked: !!user.blocked,
    hasSyncCode: !!user.hasSyncCode,
    recoveryRotatedAt: Number(user.recoveryRotatedAt) || 0,
    contribution: contributionOf(user, new Date().toISOString().slice(0, 10)),
    cursor: st.cursor,
    state: st,
  };
}

function applySyncOps(user, ops) {
  let changed = false;
  if (!user.entries || typeof user.entries !== 'object') user.entries = {};
  for (const op of (Array.isArray(ops) ? ops : []).slice(0, 200)) {
    if (!op || typeof op !== 'object') continue;
    const kind = String(op.kind || '');
    const key = str(op.key, 200);
    if (!SYNC_KINDS.has(kind) || !key) continue;
    const updatedAt = Number.isFinite(op.updatedAt) ? Math.floor(op.updatedAt) : Date.now();
    const mk = kind + '\0' + key;
    const cur = user.entries[mk];
    if (cur && Number(cur.updatedAt) > updatedAt) continue;
    user.cursor = (Number(user.cursor) || 0) + 1;
    const row = { kind, key, deleted: !!op.deleted, updatedAt, seq: user.cursor };
    if (op.meta != null) row.meta = String(op.meta).slice(0, 500);
    user.entries[mk] = row;
    changed = true;
  }
  return changed;
}

function applySnapshot(user, snapshot) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const now = Date.now();
  if (!user.entries || typeof user.entries !== 'object') user.entries = {};
  const put = (kind, key, meta) => {
    const k = str(key, 200);
    if (!k) return;
    user.cursor = (Number(user.cursor) || 0) + 1;
    const row = { kind, key: k, deleted: false, updatedAt: now, seq: user.cursor };
    if (meta != null) row.meta = String(meta);
    user.entries[kind + '\0' + k] = row;
  };
  const arrMap = [
    ['want', 'want'], ['added', 'added'], ['favActors', 'fav_actor'], ['blockActors', 'block_actor'],
    ['savedLists', 'saved_list'], ['dismiss', 'dismiss'], ['dislikeGenres', 'dislike_genre'],
    ['dislikeActors', 'dislike_actor'], ['expect', 'expect'],
  ];
  for (const [src, kind] of arrMap) {
    const list = snap[src];
    if (Array.isArray(list)) {
      for (const v of list.slice(0, 5000)) {
        if (typeof v === 'string' && v) put(kind, v);
      }
    }
  }
  if (snap.favSeen && typeof snap.favSeen === 'object' && !Array.isArray(snap.favSeen)) {
    for (const [k, v] of Object.entries(snap.favSeen).slice(0, 5000)) put('fav_seen', k, v);
  }
}

// Mirrors the original client's level/quota table:
//   guest = 60/day; Lv.1..Lv.5 = 120/240/480/960/1920; Lv.6 = unlimited.
const QUOTA_TIER_LIMITS = [60, 120, 240, 480, 960, 1920, null];
const ACCOUNT_LEVEL_MIN_SCORES = [0, 50, 200, 500, 1200, 3000];
const QUOTA_TIER_COLLECTION_CAPS = [
  { fav_actor: 20, block_actor: 20, expect: 20 },
  { fav_actor: 60, block_actor: 60, expect: 60 },
  { fav_actor: 120, block_actor: 120, expect: 160 },
  { fav_actor: 240, block_actor: 240, expect: 400 },
  { fav_actor: 480, block_actor: 480, expect: 800 },
  { fav_actor: 1000, block_actor: 1000, expect: 1600 },
  { fav_actor: 2000, block_actor: 2000, expect: 4000 },
];

function quotaTierForScore(score) {
  const s = Number(score) || 0;
  let level = 1;
  for (let i = 0; i < ACCOUNT_LEVEL_MIN_SCORES.length; i++) {
    if (s >= ACCOUNT_LEVEL_MIN_SCORES[i]) level = i + 1;
  }
  return level;
}

function accountQuotaTier(user) {
  const score = user && user.contribution ? Number(user.contribution.score) || 0 : 0;
  return quotaTierForScore(score);
}

function quotaLimitForTier(tier) {
  const t = Number.isFinite(tier) ? Math.max(0, Math.min(QUOTA_TIER_LIMITS.length - 1, Math.floor(tier))) : 0;
  return QUOTA_TIER_LIMITS[t];
}

function collectionCapsForTier(tier) {
  const t = Number.isFinite(tier) ? Math.max(0, Math.min(QUOTA_TIER_COLLECTION_CAPS.length - 1, Math.floor(tier))) : 0;
  return QUOTA_TIER_COLLECTION_CAPS[t];
}

// Reject only operations that would add a capped collection entry over the
// account's current level limit.  Deletions and metadata updates stay allowed
// even if an older account already holds more than its current tier allows.
function syncCollectionCapViolation(user, tier, ops) {
  const caps = collectionCapsForTier(tier);
  const counts = { fav_actor: 0, block_actor: 0, expect: 0 };
  const state = new Map();
  for (const [mk, e] of Object.entries((user && user.entries) || {})) {
    if (!e || typeof e !== 'object') continue;
    const kind = String(e.kind || mk.split('\u0000')[0]);
    const active = !e.deleted;
    state.set(mk, { kind, active, updatedAt: Number(e.updatedAt) || 0 });
    if (active && caps[kind] !== undefined) counts[kind] += 1;
  }
  for (const op of (Array.isArray(ops) ? ops : []).slice(0, 200)) {
    if (!op || typeof op !== 'object') continue;
    const kind = String(op.kind || '');
    const key = str(op.key, 200);
    if (!SYNC_KINDS.has(kind) || !key || caps[kind] === undefined) continue;
    const mk = kind + '\u0000' + key;
    const updatedAt = Number.isFinite(op.updatedAt) ? Math.floor(op.updatedAt) : Date.now();
    const cur = state.get(mk);
    if (cur && cur.updatedAt > updatedAt) continue;
    const was = !!(cur && cur.active);
    const will = !op.deleted;
    if (will && !was) {
      if (counts[kind] >= caps[kind]) return { kind, limit: caps[kind] };
      counts[kind] += 1;
    } else if (!will && was) {
      counts[kind] -= 1;
    }
    state.set(mk, { kind, active: will, updatedAt });
  }
  return null;
}

function snapshotCollectionCapViolation(user, tier, snapshot, mode) {
  const caps = collectionCapsForTier(tier);
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const arrays = [
    ['fav_actor', snap.favActors],
    ['block_actor', snap.blockActors],
    ['expect', snap.expect],
  ];
  const active = new Set();
  const counts = { fav_actor: 0, block_actor: 0, expect: 0 };
  if (mode !== 'replace') {
    for (const [mk, e] of Object.entries((user && user.entries) || {})) {
      if (!e || typeof e !== 'object' || e.deleted) continue;
      const kind = String(e.kind || mk.split('\u0000')[0]);
      if (caps[kind] === undefined) continue;
      active.add(mk);
      counts[kind] += 1;
    }
  }
  for (const [kind, list] of arrays) {
    if (!Array.isArray(list)) continue;
    for (const raw of list.slice(0, 5000)) {
      if (typeof raw !== 'string' || !raw) continue;
      const mk = kind + '\u0000' + str(raw, 200);
      if (active.has(mk)) continue;
      if (counts[kind] >= caps[kind]) return { kind, limit: caps[kind] };
      active.add(mk);
      counts[kind] += 1;
    }
  }
  return null;
}

function quotaCapError(violation) {
  return {
    status: 403,
    data: {
      error: '当前等级容量已满',
      reason: 'quotaExceeded',
      kind: violation.kind,
      limit: violation.limit,
    },
  };
}

function clientIpOf(request) {
  const h = request && request.headers;
  if (!h) return 'local';
  const cf = h.get('CF-Connecting-IP');
  if (cf) return String(cf).trim();
  const xff = h.get('X-Forwarded-For');
  if (xff) return String(xff).split(',')[0].trim();
  const xr = h.get('X-Real-IP');
  if (xr) return String(xr).trim();
  return 'local';
}

function quotaDayInfo(nowMs) {
  const t = nowMs + 8 * 3600 * 1000;
  const d = new Date(t);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const dd = d.getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  const day = y + '-' + pad(m + 1) + '-' + pad(dd);
  const resetAt = Date.UTC(y, m, dd + 1, 0, 0, 0) - 8 * 3600 * 1000;
  return { day, resetAt };
}

function quotaMonthInfo(nowMs) {
  // Monthly bonuses reset at 00:00 on the 1st in UTC+8, matching the
  // original client's month-boundary calculation.
  const t = new Date(nowMs + 8 * 3600 * 1000);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const pad = (n) => String(n).padStart(2, '0');
  const month = y + '-' + pad(m + 1);
  const resetAt = Date.UTC(y, m + 1, 1, 0, 0, 0) - 8 * 3600 * 1000;
  return { month, resetAt };
}

function monthlyBonusPublic(state) {
  const limit = Math.max(0, Math.floor(Number(state && state.limit) || 0));
  const used = Math.max(
    0,
    Math.min(limit, Math.floor(Number(state && state.used) || 0))
  );
  return {
    limit,
    remaining: limit - used,
    used,
    resetAt: (state && state.resetAt) || quotaMonthInfo(Date.now()).resetAt,
  };
}

async function readMonthlyBonusState(env, uid, nowMs = Date.now()) {
  const info = quotaMonthInfo(nowMs);
  const base = { month: info.month, resetAt: info.resetAt, limit: 0, used: 0 };
  const KV = env && env.LTX_KV;
  if (!uid || !KV) return base;
  try {
    const raw = await KV.get('bonus:' + info.month + ':u:' + uid, 'json');
    if (raw && typeof raw === 'object') {
      const limit = Math.max(0, Math.floor(Number(raw.limit) || 0));
      const used = Math.max(0, Math.min(limit, Math.floor(Number(raw.used) || 0)));
      base.limit = limit;
      base.used = used;
    }
  } catch (_) {}
  return base;
}

async function writeMonthlyBonusState(env, uid, monthly) {
  const KV = env && env.LTX_KV;
  if (!uid || !KV) return false;
  await kvPut(
    KV,
    'bonus:' + monthly.month + ':u:' + uid,
    JSON.stringify({ month: monthly.month, limit: monthly.limit, used: monthly.used }),
    { expirationTtl: 40 * 86400 }
  );
  return true;
}

async function grantMonthlyBonus(env, uid, count, nowMs = Date.now()) {
  const current = await readMonthlyBonusState(env, uid, nowMs);
  const next = Object.assign({}, current, {
    limit: current.limit + Math.max(0, Math.floor(Number(count) || 0)),
  });
  await writeMonthlyBonusState(env, uid, next);
  return next;
}

// Keep claim records in a small number of reverse-index buckets.  A batch
// claim may contain up to 120 new codes, so one key per code/user would exceed
// the Worker subrequest limit.  Eight buckets cap the extra work at 8 reads +
// 8 writes for the largest batch while letting feedback review find claimants
// with a single bucket read.  The record is also used to prevent the same
// claim from being compensated more than once.
const CLAIM_BUCKET_COUNT = 8;

function claimBucketIndex(code) {
  let h = 0;
  const s = String(code || '').toUpperCase();
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) >>> 0;
  return h % CLAIM_BUCKET_COUNT;
}

async function readClaimBucket(KV, index) {
  const raw = await KV.get('claimbk:' + index, 'json');
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

async function writeClaimBucket(KV, index, bucket) {
  await kvPut(KV, 'claimbk:' + index, JSON.stringify(bucket || {}));
}

async function recordClaimHistory(env, uid, codes, day) {
  const KV = env && env.LTX_KV;
  if (!KV || !uid || !Array.isArray(codes) || !codes.length || !day) return;
  const groups = new Map();
  for (const code of codes) {
    const c = String(code || '').toUpperCase();
    if (!c) continue;
    const idx = claimBucketIndex(c);
    if (!groups.has(idx)) groups.set(idx, []);
    groups.get(idx).push(c);
  }
  for (const [idx, list] of groups.entries()) {
    try {
      const bucket = await readClaimBucket(KV, idx);
      let changed = false;
      for (const code of list) {
        const entry = bucket[code] && typeof bucket[code] === 'object' ? bucket[code] : {};
        const days = Array.isArray(entry[uid])
          ? entry[uid].filter((d) => typeof d === 'string')
          : [];
        if (!days.includes(day)) {
          days.push(day);
          days.sort();
          entry[uid] = days;
          bucket[code] = entry;
          changed = true;
        }
      }
      if (changed) await writeClaimBucket(KV, idx, bucket);
    } catch (_) {
      // Claim logging must never block handing out a successfully paid link.
    }
  }
}

async function removeClaimHistory(env, uid, codes, day) {
  const KV = env && env.LTX_KV;
  if (!KV || !uid || !Array.isArray(codes) || !codes.length || !day) return;
  const groups = new Map();
  for (const code of codes) {
    const c = String(code || '').toUpperCase();
    if (!c) continue;
    const idx = claimBucketIndex(c);
    if (!groups.has(idx)) groups.set(idx, []);
    groups.get(idx).push(c);
  }
  for (const [idx, list] of groups.entries()) {
    try {
      const bucket = await readClaimBucket(KV, idx);
      let changed = false;
      for (const code of list) {
        const entry = bucket[code];
        if (!entry || typeof entry !== 'object') continue;
        if (!Array.isArray(entry[uid])) continue;
        const days = entry[uid].filter((d) => d !== day);
        if (days.length === entry[uid].length) continue;
        if (days.length) entry[uid] = days;
        else delete entry[uid];
        if (Object.keys(entry).length) bucket[code] = entry;
        else delete bucket[code];
        changed = true;
      }
      if (changed) await writeClaimBucket(KV, idx, bucket);
    } catch (_) {
      // Best-effort cleanup; the quota refund has already been persisted.
    }
  }
}

async function grantFeedbackCompensation(env, code, nowMs = Date.now()) {
  const KV = env && env.LTX_KV;
  const c = String(code || '').toUpperCase();
  if (!KV || !c) return { granted: [], rollback: async () => {} };
  const idx = claimBucketIndex(c);
  const bucket = await readClaimBucket(KV, idx);
  const entry = bucket[c];
  if (!entry || typeof entry !== 'object') return { granted: [], rollback: async () => {} };
  const uids = Object.keys(entry).filter(
    (uid) => Array.isArray(entry[uid]) && entry[uid].length > 0
  );
  if (!uids.length) return { granted: [], rollback: async () => {} };
  const originalEntry = JSON.parse(JSON.stringify(entry));
  const changed = [];
  try {
    for (const uid of uids) {
      const before = await readMonthlyBonusState(env, uid, nowMs);
      const after = Object.assign({}, before, {
        limit: Math.max(0, Math.floor(Number(before.limit) || 0)) + 1,
      });
      await writeMonthlyBonusState(env, uid, after);
      changed.push({ uid, before });
    }
    delete bucket[c];
    await writeClaimBucket(KV, idx, bucket);
  } catch (e) {
    for (const item of changed.reverse()) {
      try { await writeMonthlyBonusState(env, item.uid, item.before); } catch (_) {}
    }
    throw e;
  }
  return {
    granted: uids.slice(),
    rollback: async () => {
      for (const item of changed.slice().reverse()) {
        try { await writeMonthlyBonusState(env, item.uid, item.before); } catch (_) {}
      }
      try {
        const current = await readClaimBucket(KV, idx);
        if (!current[c] || typeof current[c] !== 'object') current[c] = originalEntry;
        await writeClaimBucket(KV, idx, current);
      } catch (_) {}
    },
  };
}

async function readQuotaState(request, env, user = null) {
  const now = Date.now();
  const { day, resetAt } = quotaDayInfo(now);
  const ip = clientIpOf(request);
  const uid = user && typeof user.uid === 'string' && user.uid ? user.uid : '';
  const tier = uid ? accountQuotaTier(user) : 0;
  const key = 'claimq:' + day + ':' + (uid ? 'u:' + uid : ip);
  let codes = [];
  let bonusCodes = [];
  const KV = env && env.LTX_KV;
  if (KV) {
    try {
      const raw = await KV.get(key, 'json');
      if (Array.isArray(raw)) codes = raw.filter((x) => typeof x === 'string');
      else if (raw && typeof raw === 'object') {
        if (Array.isArray(raw.codes)) codes = raw.codes.filter((x) => typeof x === 'string');
        if (Array.isArray(raw.bonusCodes)) {
          bonusCodes = raw.bonusCodes.filter((x) => typeof x === 'string');
        }
      }
    } catch (_) {}
  }
  codes = Array.from(new Set(codes));
  const codeSet = new Set(codes);
  bonusCodes = Array.from(new Set(bonusCodes.filter((x) => codeSet.has(x))));
  const monthlyBonus = await readMonthlyBonusState(env, uid, now);
  return {
    key,
    day,
    resetAt,
    ip,
    uid,
    tier,
    limit: quotaLimitForTier(tier),
    codes,
    bonusCodes,
    monthlyBonus,
  };
}

function quotaPublic(state, used) {
  const n = Number(used) || 0;
  const tier = Number.isFinite(Number(state.tier)) ? Number(state.tier) : 0;
  const limit = state.limit === null ? null : (Number.isFinite(Number(state.limit)) ? Number(state.limit) : 60);
  const month = quotaMonthInfo(Date.now());
  const monthlyBonus = monthlyBonusPublic(
    state && state.monthlyBonus ? state.monthlyBonus : { limit: 0, used: 0, resetAt: month.resetAt }
  );
  return {
    tier,
    used: n,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - n),
    day: state.day,
    resetAt: state.resetAt,
    monthlyBonus,
  };
}

async function currentQuota(request, env, user = null) {
  const st = await readQuotaState(request, env, user);
  return quotaPublic(st, st.codes.length - st.bonusCodes.length);
}

async function makeReleaseToken(request, day, codes, user = null) {
  try {
    const payload = {
      a: clientIpOf(request),
      d: day,
      c: Array.isArray(codes) ? codes.slice() : [],
      e: Math.floor(Date.now() / 1000) + 300,
    };
    if (user && typeof user.uid === 'string' && user.uid) payload.u = user.uid;
    const p = b64u(enc(JSON.stringify(payload)));
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(), enc(p)));
    return p + '.' + b64u(sig);
  } catch (_) {
    return '';
  }
}

async function verifyReleaseToken(token) {
  try {
    if (typeof token !== 'string' || !token) return null;
    const i = token.indexOf('.');
    if (i < 1) return null;
    const p = token.slice(0, i);
    const sig = ub64u(token.slice(i + 1));
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(), sig, enc(p));
    if (!ok) return null;
    const obj = JSON.parse(new TextDecoder().decode(ub64u(p)));
    if (!obj || typeof obj !== 'object' || typeof obj.e !== 'number') return null;
    if (obj.e < Math.floor(Date.now() / 1000)) return null;
    if (!Array.isArray(obj.c) || !obj.d) return null;
    return obj;
  } catch (_) {
    return null;
  }
}

async function handleAuth(method, url, request, env, body, ctx) {
  const path = url.pathname;
  if (!(path.indexOf('/api/auth/') === 0 || path.indexOf('/api/me/') === 0)) return null;
  const KV = env && env.LTX_KV;
  const b = body && typeof body === 'object' ? body : {};
  const auth = await authUser(request, env);
  const user = auth ? auth.user : null;
  const today = new Date().toISOString().slice(0, 10);
  const setCookie = (value, maxAge) => {
    if (ctx) {
      ctx.cookies = ctx.cookies || [];
      ctx.cookies.push(cookieFor(url, AUTH_COOKIE, value, maxAge));
    }
  };

  if (path === '/api/auth/me' && method === 'GET') {
    if (!user) {
      return {
        status: 200,
        data: {
          authenticated: false,
          resourceQuota: await currentQuota(request, env),
          turnstileSitekey: '',
        },
      };
    }
    const sessions = [];
    try {
      const nowMs = Date.now();
      if (!Array.isArray(user.sessions)) user.sessions = [];
      let cur = user.sessions.find((x) => x && x.id === auth.sid);
      if (!cur) {
        cur = { id: auth.sid, deviceHint: deviceHint(request), createdAt: nowMs, lastUsedAt: nowMs, expiresAt: nowMs + AUTH_TTL_MS };
        user.sessions.push(cur);
      } else {
        cur.lastUsedAt = nowMs;
        cur.expiresAt = nowMs + AUTH_TTL_MS;
      }
      user.sessions = user.sessions.filter((x) => x && x.id && (Number(x.expiresAt) || 0) > nowMs).slice(-20);
      try { await writeUser(env, user); } catch (_) {}
      if (KV) {
        try {
          const sk = 'usess:' + user.uid + ':' + auth.sid;
          const srec = await KV.get(sk, 'json');
          const recOut = srec || { id: auth.sid, deviceHint: cur.deviceHint || '', createdAt: cur.createdAt || nowMs };
          recOut.lastUsedAt = nowMs;
          recOut.expiresAt = nowMs + AUTH_TTL_MS;
          await KV.put(sk, JSON.stringify(recOut), { expirationTtl: 2592000 });
        } catch (_) {}
      }
      const map = new Map();
      for (const x of user.sessions) {
        if (!x || !x.id) continue;
        map.set(x.id, { id: x.id, deviceHint: x.deviceHint || '', current: x.id === auth.sid, lastUsedAt: Number(x.lastUsedAt) || 0 });
      }
      if (KV) {
        try {
          const page = await KV.list({ prefix: 'usess:' + user.uid + ':' });
          for (const k of page.keys || []) {
            const sid = k.name.slice(('usess:' + user.uid + ':').length);
            if (map.has(sid)) continue;
            const srec = await KV.get(k.name, 'json');
            if (srec && srec.id) map.set(sid, { id: srec.id, deviceHint: srec.deviceHint || '', current: srec.id === auth.sid, lastUsedAt: Number(srec.lastUsedAt) || 0 });
          }
        } catch (_) {}
      }
      for (const row of map.values()) sessions.push(row);
    } catch (_) {}
    if (!sessions.some((x) => x.current)) {
      sessions.unshift({ id: auth.sid, deviceHint: deviceHint(request), current: true, lastUsedAt: Date.now() });
    }
    sessions.sort((x, y) => Number(y.current) - Number(x.current) || Number(y.lastUsedAt) - Number(x.lastUsedAt));
    return {
      status: 200,
      data: {
        authenticated: true,
        turnstileSitekey: '',
        userId: user.uid,
        email: user.email || '',
        displayName: user.displayName || '',
        blocked: !!user.blocked,
        hasSyncCode: !!user.hasSyncCode,
        recoveryRotatedAt: Number(user.recoveryRotatedAt) || 0,
        sessions,
        contribution: contributionOf(user, today),
        resourceQuota: await currentQuota(request, env, user),
      },
    };
  }

  if (path === '/api/auth/register' && method === 'POST') {
    if (!KV) return { status: 503, data: { error: '账号服务尚未启用', reason: 'kv' } };
    const email = str(b.email, 254).trim().toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { status: 400, data: { error: '邮箱格式不正确', reason: 'invalidEmail' } };
    const domErr = emailDomainError(email);
    if (domErr) return { status: 400, data: { error: domErr === 'emailPlusNotAllowed' ? '注册邮箱不支持 + 别名' : '该邮箱域名暂不支持注册', reason: domErr } };
    if (password.length < 8 || password.length > 128) return { status: 400, data: { error: '密码长度需为 8–128 位', reason: 'invalidPassword' } };
    const emailKey = 'email:' + (await sha256b64(email));
    try {
      const existing = await KV.get(emailKey);
      if (existing) return { status: 409, data: { error: '该邮箱已注册', reason: 'emailTaken' } };
    } catch (_) {}
    let uid = '';
    for (let i = 0; i < 5; i++) {
      const cand = 'u_' + Array.from(crypto.getRandomValues(new Uint8Array(4))).map((x) => x.toString(16).padStart(2, '0')).join('');
      if (!(await readUser(env, cand))) {
        uid = cand;
        break;
      }
    }
    if (!uid) return { status: 500, data: { error: '注册失败，请重试', reason: 'uid' } };
    const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await hashPassword(password, ub64u(salt), 100000);
    const now = Date.now();
    const rec = {
      uid, email, displayName: '', salt, pwHash: hash, pwIter: 100000, createdAt: now,
      hasSyncCode: false, syncCodeHash: '', recoveryRotatedAt: 0,
      contribution: { score: 3, submissions: 0, feedback: 0, approvedSubmissions: 0, acceptedFeedback: 0, checkins: 0, lastCheckin: '' },
      cursor: 0, entries: {}, sessions: [], awarded: { email: true },
    };
    await writeUser(env, rec);
    try {
      await KV.put(emailKey, uid);
    } catch (_) {}
    const sess = await createSession(env, rec, request, url);
    setCookie(sess.token, 2592000);
    return { status: 200, data: authPayload(rec) };
  }

  if (path === '/api/auth/login' && method === 'POST') {
    if (!KV) return { status: 503, data: { error: '账号服务尚未启用', reason: 'kv' } };
    const email = str(b.email, 254).trim().toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    let uid = '';
    try {
      uid = (await KV.get('email:' + (await sha256b64(email)))) || '';
    } catch (_) {}
    const rec = uid ? await readUser(env, uid) : null;
    if (!rec) return { status: 401, data: { error: '邮箱或密码错误', reason: 'invalidCredentials' } };
    let ok = false;
    try {
      const hash = await hashPassword(password, ub64u(rec.salt), Number(rec.pwIter) || 100000);
      ok = hash === rec.pwHash;
    } catch (_) {}
    if (!ok) return { status: 401, data: { error: '邮箱或密码错误', reason: 'invalidCredentials' } };
    await backfillNicknameIndex(env, rec);
    const sess = await createSession(env, rec, request, url);
    setCookie(sess.token, 2592000);
    return { status: 200, data: authPayload(rec) };
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    if (auth && user) {
      try {
        if (KV) await KV.delete('usess:' + user.uid + ':' + auth.sid);
      } catch (_) {}
      try {
        if (Array.isArray(user.sessions)) {
          user.sessions = user.sessions.filter((x) => x && x.id !== auth.sid);
          await writeUser(env, user);
        }
      } catch (_) {}
    }
    setCookie('', 0);
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/auth/checkin' && method === 'POST') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    const c = (user.contribution = user.contribution || {});
    const before = contributionOf(user, today);
    if (c.lastCheckin === today) {
      return { status: 200, data: { alreadyCheckedIn: true, contribution: before } };
    }
    let streak = Number(c.streak) || 0;
    const yKey = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    streak = c.lastCheckin === yKey ? streak + 1 : 1;
    c.streak = streak;
    let gain = 2;
    if (streak > 0 && streak % 7 === 0) gain += 5;
    if (streak > 0 && streak % 30 === 0) gain += 20;
    c.score = (Number(c.score) || 0) + gain;
    c.checkins = (Number(c.checkins) || 0) + 1;
    c.lastCheckin = today;
    await writeUser(env, user);
    return { status: 200, data: { alreadyCheckedIn: false, contribution: contributionOf(user, today) } };
  }

  if (path === '/api/auth/profile' && method === 'POST') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    const name = str(b.displayName, 80).trim();
    if ([...name].length > 24 || /[\u0000-\u001f\u007f]/.test(name) || /(https?:\/\/|www\.)/i.test(name)) {
      return { status: 400, data: { error: '昵称不符合要求', reason: 'invalidDisplayName' } };
    }
    if (!name) return { status: 400, data: { error: '昵称不符合要求', reason: 'invalidDisplayName' } };
    const previousName = str(user.displayName, 80).trim();
    if (previousName === name) {
      return { status: 200, data: { userId: user.uid, displayName: name } };
    }
    const nameKey = 'name:' + (await sha256b64(name));
    let owner;
    try {
      owner = await findNicknameOwner(env, name, nameKey);
    } catch (_) {
      return { status: 503, data: { error: '昵称服务暂不可用，请稍后重试', reason: 'nameUnavailable' } };
    }
    if (owner === null) {
      return { status: 503, data: { error: '账号服务尚未启用', reason: 'kv' } };
    }
    if (owner && owner !== user.uid) {
      return { status: 409, data: { error: '该昵称已被使用，请换一个', reason: 'nameTaken' } };
    }
    if (!user.awarded || typeof user.awarded !== 'object') user.awarded = {};
    if (name && !user.awarded.displayName) {
      user.awarded.displayName = true;
      const c = (user.contribution = user.contribution || {});
      c.score = (Number(c.score) || 0) + 3;
    }
    user.displayName = name;
    await writeUser(env, user);
    if (KV) {
      try {
        await KV.put(nameKey, user.uid);
        if (previousName) {
          const oldKey = 'name:' + (await sha256b64(previousName));
          if (oldKey !== nameKey) {
            const oldOwner = await KV.get(oldKey);
            if (!oldOwner || oldOwner === user.uid) await KV.delete(oldKey);
          }
        }
      } catch (_) {}
    }
    return { status: 200, data: { userId: user.uid, displayName: name } };
  }

  if (path === '/api/auth/sessions/revoke' && method === 'POST') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    let revoked = 0;
    try {
      if (b.allOthers) {
        revoked = await revokeOtherSessions(env, user, auth.sid);
      } else if (b.sessionId) {
        const sid = str(b.sessionId, 64);
        let existed = false;
        if (Array.isArray(user.sessions) && user.sessions.some((x) => x && x.id === sid)) existed = true;
        if (KV) {
          try {
            if (await KV.get('usess:' + user.uid + ':' + sid)) existed = true;
            await KV.delete('usess:' + user.uid + ':' + sid);
          } catch (_) {}
        }
        if (Array.isArray(user.sessions)) {
          user.sessions = user.sessions.filter((x) => x && x.id !== sid);
          try { await writeUser(env, user); } catch (_) {}
        }
        if (existed) revoked++;
        if (sid === auth.sid) setCookie('', 0);
      }
    } catch (_) {}
    return { status: 200, data: { revoked } };
  }

  if (path === '/api/auth/password' && method === 'POST') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    const cur = typeof b.currentPassword === 'string' ? b.currentPassword : '';
    const next = typeof b.newPassword === 'string' ? b.newPassword : '';
    if (next.length < 8 || next.length > 128) return { status: 400, data: { error: '密码长度需为 8–128 位', reason: 'invalidPassword' } };
    let curOk = false;
    try {
      curOk = (await hashPassword(cur, ub64u(user.salt), Number(user.pwIter) || 100000)) === user.pwHash;
    } catch (_) {}
    if (!curOk) return { status: 400, data: { error: '当前密码不正确', reason: 'invalidCurrentPassword' } };
    if (cur === next) return { status: 400, data: { error: '新密码不能与当前密码相同', reason: 'samePassword' } };
    const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
    user.salt = salt;
    user.pwHash = await hashPassword(next, ub64u(salt), 100000);
    user.pwIter = 100000;
    await writeUser(env, user);
    if (b.revokeOthers) {
      try { await revokeOtherSessions(env, user, auth.sid); } catch (_) {}
    }
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/auth/sync-code/rotate' && method === 'POST') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    if (!KV) return { status: 503, data: { error: '账号服务尚未启用', reason: 'kv' } };
    const code = randChars(SYNC_ALPHABET, 26);
    const hash = await sha256b64(code);
    if (user.syncCodeHash) {
      try {
        await KV.delete('scode:' + user.syncCodeHash);
      } catch (_) {}
    }
    user.syncCodeHash = hash;
    user.hasSyncCode = true;
    user.recoveryRotatedAt = Date.now();
    await writeUser(env, user);
    try {
      await KV.put('scode:' + hash, user.uid);
    } catch (_) {}
    if (b.revokeOthers) {
      try { await revokeOtherSessions(env, user, auth.sid); } catch (_) {}
    }
    return { status: 200, data: { syncCode: code, rotatedAt: user.recoveryRotatedAt } };
  }

  if (path === '/api/auth/recover' && method === 'POST') {
    if (!KV) return { status: 503, data: { error: '账号服务尚未启用', reason: 'kv' } };
    const code = str(b.syncCode, 64).trim().toUpperCase();
    if (!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{26}$/.test(code)) {
      return { status: 400, data: { error: '恢复码格式不正确', reason: 'invalidSyncCode' } };
    }
    let uid = '';
    try {
      uid = (await KV.get('scode:' + (await sha256b64(code)))) || '';
    } catch (_) {}
    const rec = uid ? await readUser(env, uid) : null;
    if (!rec) return { status: 401, data: { error: '恢复码无效', reason: 'invalidSyncCode' } };
    await backfillNicknameIndex(env, rec);
    const sess = await createSession(env, rec, request, url);
    setCookie(sess.token, 2592000);
    return { status: 200, data: Object.assign(authPayload(rec), { mergedIntoCurrent: false }) };
  }

  if (path === '/api/auth/password/reset' && method === 'POST') {
    if (!KV) return { status: 503, data: { error: '账号服务尚未启用', reason: 'kv' } };
    const code = str(b.syncCode, 64).trim().toUpperCase();
    const next = typeof b.newPassword === 'string' ? b.newPassword : '';
    if (!/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{26}$/.test(code)) {
      return { status: 400, data: { error: '恢复码格式不正确', reason: 'invalidSyncCode' } };
    }
    if (next.length < 8 || next.length > 128) return { status: 400, data: { error: '密码长度需为 8–128 位', reason: 'invalidPassword' } };
    let uid = '';
    try {
      uid = (await KV.get('scode:' + (await sha256b64(code)))) || '';
    } catch (_) {}
    const rec = uid ? await readUser(env, uid) : null;
    if (!rec) return { status: 401, data: { error: '恢复码无效', reason: 'invalidSyncCode' } };
    const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
    rec.salt = salt;
    rec.pwHash = await hashPassword(next, ub64u(salt), 100000);
    rec.pwIter = 100000;
    try {
      await revokeOtherSessions(env, rec, '');
    } catch (_) {}
    await writeUser(env, rec);
    return { status: 200, data: { email: rec.email || '' } };
  }

  if (path === '/api/auth/bind-email' && method === 'POST') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    if (user.email) return { status: 409, data: { error: '已绑定邮箱', reason: 'emailAlreadyBound' } };
    const email = str(b.email, 254).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { status: 400, data: { error: '邮箱格式不正确', reason: 'invalidEmail' } };
    const domErr = emailDomainError(email);
    if (domErr) return { status: 400, data: { error: domErr === 'emailPlusNotAllowed' ? '邮箱不支持 + 别名' : '该邮箱域名暂不支持', reason: domErr } };
    try {
      const existingUid = await KV.get('email:' + (await sha256b64(email)));
      if (existingUid && existingUid !== user.uid) return { status: 409, data: { error: '该邮箱已注册', reason: 'emailTaken' } };
    } catch (_) {}
    if (!user.awarded || typeof user.awarded !== 'object') user.awarded = {};
    if (!user.awarded.email) {
      user.awarded.email = true;
      user.contribution = user.contribution || {};
      user.contribution.score = (Number(user.contribution.score) || 0) + 3;
    }
    user.email = email;
    await writeUser(env, user);
    if (KV) {
      try {
        await KV.put('email:' + (await sha256b64(email)), user.uid);
      } catch (_) {}
    }
    return { status: 200, data: { email } };
  }

  if (path === '/api/me/state' && method === 'GET') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    const since = Number.parseInt(url.searchParams.get('since') || '0', 10);
    return { status: 200, data: publicSyncState(user, Number.isFinite(since) ? since : 0) };
  }

  if (path === '/api/me/sync' && method === 'POST') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    const since = Number.parseInt(b.since == null ? '0' : String(b.since), 10);
    const sinceN = Number.isFinite(since) ? since : 0;
    const capViolation = syncCollectionCapViolation(user, accountQuotaTier(user), b.ops);
    if (capViolation) return quotaCapError(capViolation);
    const changed = applySyncOps(user, b.ops);
    if (changed) await writeUser(env, user);
    const state = publicSyncState(user, sinceN);
    const seen = new Set(state.collections.map((c) => c.kind + '\0' + c.key));
    const entries = user.entries || {};
    for (const op of (Array.isArray(b.ops) ? b.ops : []).slice(0, 200)) {
      if (!op || typeof op !== 'object') continue;
      const kind = String(op.kind || '');
      const key = str(op.key, 200);
      const mk = kind + '\0' + key;
      if (!SYNC_KINDS.has(kind) || !key || seen.has(mk)) continue;
      const cur = entries[mk];
      if (!cur) continue;
      const row = { kind: cur.kind, key: cur.key, deleted: !!cur.deleted, updatedAt: Number(cur.updatedAt) || 0 };
      if (cur.meta != null) row.meta = String(cur.meta);
      state.collections.push(row);
    }
    return { status: 200, data: state };
  }

  if (path === '/api/me/migrate' && method === 'POST') {
    if (!user) return { status: 401, data: { error: '请先登录', reason: 'auth' } };
    const migrateMode = b.mode === 'replace' ? 'replace' : 'merge';
    const migrateViolation = snapshotCollectionCapViolation(user, accountQuotaTier(user), b.snapshot, migrateMode);
    if (migrateViolation) return quotaCapError(migrateViolation);
    if (migrateMode === 'replace') {
      user.entries = {};
    }
    applySnapshot(user, b.snapshot);
    await writeUser(env, user);
    const state = publicSyncState(user, -1);
    state.fullResyncRequired = true;
    return { status: 200, data: state };
  }

  if (path.indexOf('/api/auth/') === 0) {
    return { status: 404, data: { error: '未知的账号接口', reason: 'notFound' } };
  }
  return { status: 401, data: { error: '请先登录', reason: 'auth' } };
}


async function dispatch(method, url, request, env, body, ctx) {
  const path = url.pathname;

  const authRes = await handleAuth(method, url, request, env, body, ctx);
  if (authRes) return authRes;

  const items = await handleItems(method, url, request, env, body);
  if (items) return items;

  const comments = await handleComments(method, url, request, env, body);
  if (comments) return comments;

  const submissions = await handleSubmissions(method, url, request, env, body);
  if (submissions) return submissions;

  const suggestions = await handleSuggestions(method, url, request, env, body);
  if (suggestions) return suggestions;

  const feedback = await handleFeedback(method, url, request, env, body);
  if (feedback) return feedback;

  const lists = await handleLists(method, url, request, env, body);
  if (lists) return lists;

  if (path === '/api/trending/pulse' && method === 'POST') {
    const b = body && typeof body === 'object' ? body : {};
    const rawEvents = b.events;
    if (!Array.isArray(rawEvents) || rawEvents.length > PULSE_MAX_EVENTS) {
      return { status: 400, data: { error: '参数无效', reason: 'invalidEvents' } };
    }
    const events = [];
    for (const ev of rawEvents) {
      if (!ev || typeof ev !== 'object') continue;
      const code = cleanPulseCode(ev.code);
      const action = typeof ev.action === 'string' ? ev.action.toLowerCase() : '';
      if (code && PULSE_ACTIONS.has(action)) events.push({ code, action });
    }
    await recordTrendPulse(env, events);
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/announcement' && method === 'GET') {
    return { status: 200, data: { announcement: ACTIVE_ANNOUNCEMENT } };
  }

  if (path === '/api/feedback/link-status' && method === 'GET') {
    return { status: 200, data: { counts: {}, reported: [] } };
  }

  if (path === '/api/feedback/link-cancel' && method === 'POST') {
    return { status: 200, data: { ok: true } };
  }

  if (path === '/api/resources/release' && method === 'POST') {
    const KV = env && env.LTX_KV;
    const b = body && typeof body === 'object' ? body : {};
    const token = typeof b.token === 'string' ? b.token : '';
    const codes = (Array.isArray(b.codes) ? b.codes : [])
      .map((c) => str(c, 64).toUpperCase())
      .filter(Boolean)
      .slice(0, 200);
    if (!token || !codes.length) {
      return { status: 400, data: { error: '参数无效', reason: 'invalidRelease' } };
    }
    if (!KV) {
      return { status: 503, data: { error: '服务暂不可用，请稍后重试', reason: 'storage' } };
    }
    const claims = await verifyReleaseToken(token);
    if (!claims) {
      return { status: 403, data: { error: '额度退还凭证无效或已过期', reason: 'invalidToken' } };
    }
    const releaseAuth = await authUser(request, env);
    const releaseUser = releaseAuth ? releaseAuth.user : null;
    const qstate = await readQuotaState(request, env, releaseUser);
    if (claims.d !== qstate.day || String(claims.a || '') !== qstate.ip || String(claims.u || '') !== qstate.uid) {
      return { status: 403, data: { error: '额度退还凭证无效或已过期', reason: 'invalidToken' } };
    }
    const allowed = new Set((claims.c || []).map((c) => String(c).toUpperCase()));
    const drop = new Set(codes.filter((c) => allowed.has(c)));
    const before = qstate.codes.length;
    const beforeDailyUsed = before - qstate.bonusCodes.length;
    const kept = qstate.codes.filter((c) => !drop.has(c));
    const keptBonusCodes = qstate.bonusCodes.filter((c) => !drop.has(c));
    const released = before - kept.length;
    const bonusRefund = qstate.bonusCodes.filter((c) => drop.has(c)).length;
    const nextMonthlyBonus = bonusRefund > 0
      ? Object.assign({}, qstate.monthlyBonus, {
          used: Math.max(0, (Number(qstate.monthlyBonus.used) || 0) - bonusRefund),
        })
      : qstate.monthlyBonus;
    if (KV && released > 0) {
      try {
        await kvPut(
          KV,
          qstate.key,
          JSON.stringify({ codes: kept, bonusCodes: keptBonusCodes }),
          { expirationTtl: 172800 }
        );
        if (bonusRefund > 0) {
          try {
            await writeMonthlyBonusState(env, qstate.uid, nextMonthlyBonus);
          } catch (_) {
            try {
              await kvPut(
                KV,
                qstate.key,
                JSON.stringify({ codes: qstate.codes, bonusCodes: qstate.bonusCodes }),
                { expirationTtl: 172800 }
              );
            } catch (_) {}
            return {
              status: 503,
              data: {
                error: '服务暂不可用，请稍后重试',
                reason: 'storage',
                quota: quotaPublic(qstate, beforeDailyUsed),
              },
            };
          }
        }
      } catch (_) {
        // Report storage failure rather than claiming a refund that was not
        // persisted.  The client will keep its previous quota display.
        return {
          status: 503,
          data: {
            error: '服务暂不可用，请稍后重试',
            reason: 'storage',
            quota: quotaPublic(qstate, beforeDailyUsed),
          },
        };
      }
    }
    const releasedCodes = codes.filter((c) => drop.has(c));
    if (releaseUser && releaseUser.uid && released > 0) {
      await removeClaimHistory(env, releaseUser.uid, releasedCodes, qstate.day);
    }
    return {
      status: 200,
      data: {
        ok: true,
        released,
        codes: releasedCodes,
        quota: quotaPublic(
          Object.assign({}, qstate, {
            codes: kept,
            bonusCodes: keptBonusCodes,
            monthlyBonus: nextMonthlyBonus,
          }),
          kept.length - keptBonusCodes.length
        ),
      },
    };
  }

  if (path === '/api/resources/claim' && method === 'POST') {
    return await claimResources(request, env, body);
  }

  if (path.indexOf('/api/v2/') === 0) {
    const adminToken = env && env.ADMIN_TOKEN;
    const ah = request.headers.get('Authorization') || '';
    const provided = /^Bearer\s+/i.test(ah) ? ah.replace(/^Bearer\s+/i, '').trim() : '';
    if (!adminToken || !provided || provided !== adminToken) {
      return { status: 401, data: { error: '凭证无效（需 Authorization: Bearer <ADMIN_TOKEN>）' } };
    }
  }

  if (path === '/api/status' && method === 'GET') {
    const adminToken = env && env.ADMIN_TOKEN;
    const ah = request.headers.get('Authorization') || '';
    const provided = /^Bearer\s+/i.test(ah) ? ah.replace(/^Bearer\s+/i, '').trim() : '';
    if (!adminToken || !provided || provided !== adminToken) {
      return { status: 401, data: { error: '凭证无效（需 Authorization: Bearer <ADMIN_TOKEN>）' } };
    }
    let catalog = null;
    try {
      catalog = await loadCatalog(env, request);
    } catch (_) {}
    const summary = catalog ? catalogSummary(catalog) : null;
    return {
      status: 200,
      data: {
        ok: true,
        status: 'ok',
        data: {
          catalog: summary,
          updated_at: new Date().toISOString(),
          backend: 'pages-functions',
        },
      },
    };
  }

  if ((path === '/api/health' || path === '/api/version') && method === 'GET') {
    const adminToken = env && env.ADMIN_TOKEN;
    const ah = request.headers.get('Authorization') || '';
    const provided = /^Bearer\s+/i.test(ah) ? ah.replace(/^Bearer\s+/i, '').trim() : '';
    if (!adminToken || !provided || provided !== adminToken) {
      return { status: 401, data: { error: '凭证无效（需 Authorization: Bearer <ADMIN_TOKEN>）' } };
    }
    if (path === '/api/health') {
      return { status: 200, data: { ok: true, status: 'ok', data: { backend: 'pages-functions' } } };
    }
    return { status: 200, data: { ok: true, version: 'v4.6.0' } };
  }

  if (path === '/api/v2/monthly-bonus/grant' && method === 'POST') {
    const uid = str(body && body.uid, 128);
    const count = Number(body && body.count);
    if (!uid || !Number.isInteger(count) || count < 1 || count > 1000) {
      return { status: 400, data: { error: '参数无效', reason: 'invalidGrant' } };
    }
    if (!env || !env.LTX_KV) {
      return { status: 503, data: { error: '服务暂不可用，请稍后重试', reason: 'storage' } };
    }
    const target = await readUser(env, uid);
    if (!target) return { status: 404, data: { error: '用户不存在', reason: 'notFound' } };
    try {
      const next = await grantMonthlyBonus(env, uid, count);
      return { status: 200, data: { ok: true, uid, count, monthlyBonus: monthlyBonusPublic(next) } };
    } catch (_) {
      return { status: 503, data: { error: '服务暂不可用，请稍后重试', reason: 'storage' } };
    }
  }

  if (path.startsWith('/api/v2/')) {
    const contributionAdmin = await handleContributionAdmin(method, url, env, body);
    if (contributionAdmin) return contributionAdmin;
    if (path === '/api/v2/app/version') return { status: 200, data: { ok: true, version: 'v4.6.0' } };
    return { status: 200, data: { ok: true, data: {} } };
  }

  return { status: 404, data: { ok: false, reason: 'notFound' } };
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  let path = url.pathname;
  if (path.length > 1) path = path.replace(/\/+$/, '');
  const method = request.method;

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  // Plain (unencrypted) endpoints — same exceptions as the original client.
  if (path === '/api/crypto/session') {
    if (method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return handleCryptoSession(request, env);
  }

  if (path === '/api/verify' && method === 'POST') {
    const b = await readJSON(request);
    if (!gateEnabled(env)) {
      return json({ ok: true }, 200, { 'Set-Cookie': 'ltx_verified=1; Path=/; Max-Age=31536000; Secure; SameSite=Lax' });
    }
    const token = str(b.token, 4096);
    if (!token) return json({ ok: false }, 400);
    try {
      const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
      const ip = request.headers.get('CF-Connecting-IP');
      if (ip) form.set('remoteip', ip);
      const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: form,
      });
      const result = await r.json();
      if (!result || !result.success) return json({ ok: false }, 400);
      return json({ ok: true }, 200, { 'Set-Cookie': 'ltx_verified=1; Path=/; Max-Age=31536000; Secure; SameSite=Lax' });
    } catch (_) {
      return json({ ok: false }, 502);
    }
  }

  if (path === '/api/export' && method === 'GET') {
    return json({ ok: true, data: { hint: 'honeypot' } });
  }

  if (path === '/api/metrics/rum' && method === 'POST') {
    return new Response(null, { status: 204, headers: CORS });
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

  // Gate check for everything else.
  if (gateEnabled(env) && !isVerified(request) && path.startsWith('/api/')) {
    return gateBlocked(env);
  }

  // Encrypted transport for all remaining /api/* endpoints.
  if (method === 'HEAD') return new Response(null, { status: 204, headers: CORS });

  const sid = request.headers.get('X-LTX-Session') || '';
  const rid = request.headers.get('X-LTX-Request') || '';
  const session = await readSid(sid);
  if (!session || !rid) {
    return json({ error: '请重新建立安全会话', reason: 'cryptoSession' }, 428);
  }
  const key = session.key;

  const ctx = {
    key,
    sid,
    rid,
    method,
    pathWithSearch: url.pathname + url.search,
    cookies: [],
  };

  let body = undefined;
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    body = await readJSON(request);
  }

  try {
    const result = await dispatch(method, url, request, env, body, ctx);
    const acceptBin = (request.headers.get('X-LTX-Accept-Format') || '').trim() === 'bin-v2';
    if (acceptBin) return encryptedBinResponse(result.data, result.status || 200, ctx);
    return encryptedResponse(result.data, result.status || 200, ctx);
  } catch (e) {
    const err = { ok: false, reason: 'serverError', error: String(e && e.message ? e.message : e).slice(0, 160) };
    const acceptBin = (request.headers.get('X-LTX-Accept-Format') || '').trim() === 'bin-v2';
    if (acceptBin) return encryptedBinResponse(err, 500, ctx);
    return encryptedResponse(err, 500, ctx);
  }
}
