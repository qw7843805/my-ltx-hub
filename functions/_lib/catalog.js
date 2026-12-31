/**
 * Runtime catalogue for Jasna-LTX (1:1 access parity with ltxlib.dpdns.org).
 *
 * The slim catalogue (`data/catalog.json`, built by scripts/build_catalog.py)
 * is loaded once per isolate from the Pages static assets binding, indexed in
 * memory, and served through the same query semantics the original frontend
 * expects from `/api/items` and `/api/items/query`.
 */

import { foldHan } from './han-variants.js';

const CATALOG_PATH = '/data/catalog.json';
const PAGE_SIZE = 60;
const TOP_ACTORS = 48;
const TOP_LIMIT = 100;
const BATCH_LIMIT = 10000;
const UNKNOWN_ACTOR = '（未知女优）';
const PLACEHOLDER_ACTORS = new Set([
  'n',
  'a',
  'n/a',
  'na',
  'unknown',
  '未知',
  '不明',
  '（未知女优）',
  '(未知女优)',
  '未知女优',
  '-',
  '—',
]);

function normalizeActor(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function validActorName(value) {
  const s = normalizeActor(value);
  if (!s) return false;
  if (PLACEHOLDER_ACTORS.has(s.toLowerCase())) return false;
  if (s.length === 1 && /^[A-Za-z]$/.test(s)) return false;
  return true;
}

function cleanActors(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of value) {
    const name = normalizeActor(raw);
    if (!name || seen.has(name) || !validActorName(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

// The original "98T" filter looks at ED2K resource names (including pending
// secondary resources), not at recoverable URLs such as 98T@ in the file URL.
function isT98Item(item) {
  const names = [];
  const add = (name, type) => {
    const s = String(name ?? '').trim();
    const t = String(type ?? '').toLowerCase();
    if (s && t === 'ed2k') names.push(s);
  };
  const topType = String(item.linkType ?? '').toLowerCase();
  if (topType === 'ed2k' || /^ed2k:/i.test(String(item.link ?? ''))) {
    add(item.linkName, 'ed2k');
  }
  for (const r of Array.isArray(item.resources) ? item.resources : []) {
    if (!r || typeof r !== 'object') continue;
    let t = String(r.type ?? '').toLowerCase();
    if (!t && /^ed2k:/i.test(String(r.link ?? ''))) t = 'ed2k';
    add(r.name, t);
  }
  for (const l of Array.isArray(item.links) ? item.links : []) {
    if (!l || typeof l !== 'object') continue;
    let t = String(l.type ?? '').toLowerCase();
    if (!t && /^ed2k:/i.test(String(l.link ?? ''))) t = 'ed2k';
    add(l.name || l.linkName, t);
  }
  return names.some((name) => /98T/i.test(name));
}
const BATCH_FIELDS = new Set([
  'q',
  'actor',
  'actors',
  'status',
  'genres',
  'maker',
  'type',
  'sub',
  'solo',
  't98',
  'dateFrom',
  'dateTo',
  'dateField',
  'dateTz',
  'downloaded',
  'downloadedCodes',
  'sort',
  'scoreWindow',
  'trendWindow',
  'recommend',
  'randomSeed',
  'hideActors',
  'wantCodes',
  'hideCodes',
  'snapshot',
  'limit',
  'offset',
  'locate',
  'metadata',
]);
const SORT_FIELDS = new Set([
  'score',
  'trending',
  'recommend',
  'date',
  'added',
  'size',
  'code',
  'comments',
  'list',
]);
const WINDOW_MS = Object.freeze({
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
});

/** Return the validated trend window needed to preload pulse counters, if any. */
export function requestedTrendWindow(rawParams) {
  const p = rawParams && typeof rawParams === 'object' ? rawParams : {};
  if (p.recommend && typeof p.recommend === 'object' && p.recommend.similarTo) return null;
  const sort = p.sort;
  if (!sort || typeof sort !== 'object' || Array.isArray(sort) || sort.field !== 'trending') return null;
  if (sort.dir !== 'asc' && sort.dir !== 'desc') return null;
  const window = p.trendWindow === undefined ? '24h' : p.trendWindow;
  return typeof window === 'string' && WINDOW_MS[window] ? window : null;
}

let cachePromise = null;

export function loadCatalog(env, request) {
  if (!cachePromise) {
    cachePromise = (async () => {
      const origin = new URL(request.url).origin;
      let res;
      if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
        res = await env.ASSETS.fetch(new Request(origin + CATALOG_PATH));
      } else {
        res = await fetch(origin + CATALOG_PATH, { cf: { cacheTtl: 300 } });
      }
      if (!res || !res.ok) throw new Error('catalog asset unavailable');
      const raw = await res.json();
      return buildCatalog(raw);
    })().catch((err) => {
      cachePromise = null;
      throw err;
    });
  }
  return cachePromise;
}

let publicListsPromise = null;

/** Load the seeded public playlist metadata (captured from the reference SSR playlist). */
export function loadPublicLists(env, request) {
  if (!publicListsPromise) {
    publicListsPromise = (async () => {
      const origin = new URL(request.url).origin;
      let res;
      if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
        res = await env.ASSETS.fetch(new Request(origin + '/data/public-lists.json'));
      } else {
        res = await fetch(origin + '/data/public-lists.json', { cf: { cacheTtl: 300 } });
      }
      if (!res || !res.ok) return [];
      const raw = await res.json();
      return Array.isArray(raw && raw.lists) ? raw.lists : [];
    })().catch(() => {
      publicListsPromise = null;
      return [];
    });
  }
  return publicListsPromise;
}

/** User-created public playlists stored in KV (`ulist:*`), metadata only. */
export async function loadKvPublicLists(env) {
  const KV = env && env.LTX_KV;
  if (!KV || typeof KV.list !== 'function' || typeof KV.get !== 'function') return [];
  const out = [];
  let cursor = null;
  for (let i = 0; i < 5; i++) {
    let page;
    try {
      page = await KV.list(cursor ? { prefix: 'ulist:', cursor } : { prefix: 'ulist:' });
    } catch (_) {
      break;
    }
    for (const k of page.keys || []) {
      try {
        const rec = await KV.get(k.name, 'json');
        if (!rec || !rec.id || rec.visibility !== 'public') continue;
        const likedBy = Array.isArray(rec.likedBy) ? rec.likedBy : [];
        out.push({
          id: rec.id,
          title: rec.title || '',
          description: rec.description || '',
          visibility: 'public',
          itemCount: Array.isArray(rec.items) ? rec.items.length : Number(rec.itemCount) || 0,
          likes: (Number(rec.baseLikes) || 0) + likedBy.length,
          liked: false,
          mine: false,
          authorUid: rec.authorUid || '',
          authorName: rec.authorName || '',
          authorLevel: Number(rec.authorLevel) || 0,
          covers: Array.isArray(rec.covers) ? rec.covers : [],
          version: Number(rec.version) || 1,
          createdAt: Number(rec.createdAt) || 0,
          updatedAt: Number(rec.updatedAt) || 0,
        });
      } catch (_) {}
    }
    if (page.list_complete) break;
    cursor = page.cursor;
  }
  return out;
}

function hash64(str) {
  // Cheap deterministic 64-hex identifier (eight FNV-1a lanes).
  let out = '';
  for (let lane = 0; lane < 8; lane++) {
    let h = (0x811c9dc5 ^ (lane * 0x9e3779b1)) >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i) + lane;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out += h.toString(16).padStart(8, '0');
  }
  return out;
}

function buildCatalog(raw) {
  const items = Array.isArray(raw.items) ? raw.items : [];
  const now = Number(raw.updated_at) || Date.now();

  // Bayesian + recency rank similar to the original "综合评分" ordering.
  const scored = items.filter((it) => typeof it.score === 'number' && !Number.isNaN(it.score));
  const mean = scored.length ? scored.reduce((s, it) => s + it.score, 0) / scored.length : 3;
  const votes = scored.map((it) => Number(it.votes) || 0).sort((a, b) => a - b);
  const prior = Math.max(1, votes[Math.floor(votes.length / 4)] || 1);

  const prepared = items.map((item, index) => {
    const actors = cleanActors(item.actors);
    const genres = Array.isArray(item.genres) ? item.genres : [];
    const votesN = Number(item.votes) || 0;
    const scoreN = typeof item.score === 'number' ? item.score : 0;
    const bayes = (votesN * scoreN + prior * mean) / (votesN + prior);
    const added = Number(item.added_at) || 0;
    const days = added > 0 ? Math.max(0, (now - added) / 86400000) : 3650;
    const recency = 0.8 * Math.pow(2, -days / 30);
    const buzz = Math.min(0.2, ((Number(item.people) || 0) + (Number(item.likers) || 0)) * 0.02);
    const rank = Math.min(5, bayes + recency + buzz);
    const actorKeys = (actors.length ? actors : [UNKNOWN_ACTOR]).map((a) => foldHan(a));
    const genreKeys = genres.map((g) => foldHan(g));
    const makerKey = foldHan(item.maker || '');
    const searchText = foldHan([
      item.code || '',
      item.title || '',
      item.title_zh || '',
      actors.join(' '),
      item.maker || '',
      item.director || '',
      item.series || '',
    ]
      .join(' ')
    )
      .toLowerCase();
    const t98 = isT98Item(item);

    return {
      item,
      index,
      actors,
      genres,
      actorKeys,
      genreKeys,
      makerKey,
      code: item.code || '',
      codeLower: (item.code || '').toLowerCase(),
      title: item.title || '',
      titleZh: item.title_zh || '',
      maker: item.maker || '',
      date: item.date || '',
      type: item.linkType || '',
      size: Number(item.size) || 0,
      added,
      comments: Number(item.comments) || 0,
      people: Number(item.people) || 0,
      likers: Number(item.likers) || 0,
      lists: Number(item.lists) || 0,
      votes: votesN,
      pending: !!item.pending,
      hasSub: !!item.subtitle,
      solo: actors.length === 1,
      t98,
      score: scoreN,
      rank,
      searchText,
    };
  });

  const byCode = new Map();
  for (const p of prepared) {
    if (p.code) byCode.set(p.code.toUpperCase(), p);
  }

  const globalCounts = {
    statusCounts: { all: items.length, ok: 0, pending: 0 },
    typeCounts: new Map(),
    subCount: 0,
    soloCount: 0,
    t98Count: 0,
    detailsPending: 0,
  };
  for (const p of prepared) {
    if (p.pending) {
      globalCounts.statusCounts.pending++;
      globalCounts.detailsPending++;
    } else {
      globalCounts.statusCounts.ok++;
    }
    if (p.type) globalCounts.typeCounts.set(p.type, (globalCounts.typeCounts.get(p.type) || 0) + 1);
    if (p.hasSub) globalCounts.subCount++;
    if (p.solo) globalCounts.soloCount++;
    if (p.t98) globalCounts.t98Count++;
  }

  const { actorTotals, avatars } = buildActorMeta(raw, prepared);
  const actorNames = new Set(actorTotals.map(([name]) => name));
  const genreTotals = Array.isArray(raw.genreTotals) ? raw.genreTotals : [];
  const genres = raw.genres && typeof raw.genres === 'object' ? raw.genres : {};
  const nyaa = raw.nyaa ?? null;
  const updatedAt = raw.updated_at ?? null;
  const snapshot = hash64(`${items.length}:${updatedAt}:${now}`);

  return {
    raw,
    prepared,
    byCode,
    count: items.length,
    catalogTotal: items.length,
    globalCounts,
    actorTotals,
    actorNames,
    avatars,
    genreTotals,
    genres,
    nyaa,
    updatedAt,
    snapshot,
    hasPending: globalCounts.statusCounts.pending > 0,
  };
}

function buildActorMeta(raw, prepared) {
  const rawTotals = Array.isArray(raw.actorTotals) && raw.actorTotals.length
    ? raw.actorTotals
    : Array.isArray(raw.actors)
      ? raw.actors
      : null;
  const totals = [];
  const seen = new Set();
  if (rawTotals) {
    for (const entry of rawTotals) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const name = normalizeActor(entry[0]);
      const count = Number(entry[1]) || 0;
      if (!validActorName(name) || seen.has(name)) continue;
      seen.add(name);
      totals.push([name, count]);
    }
  }
  const itemCounts = new Map();
  let unknownCount = 0;
  for (const p of prepared) {
    if (!p.actors.length) {
      unknownCount++;
      continue;
    }
    for (const a of p.actors) itemCounts.set(a, (itemCounts.get(a) || 0) + 1);
  }
  if (rawTotals) {
    for (const [name, count] of itemCounts) {
      if (seen.has(name)) continue;
      seen.add(name);
      totals.push([name, count]);
    }
  } else {
    for (const [name, count] of itemCounts) totals.push([name, count]);
    totals.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }
  if (unknownCount > 0) totals.push([UNKNOWN_ACTOR, unknownCount]);
  const avatarsRaw = raw.avatars && typeof raw.avatars === 'object' ? raw.avatars : {};
  const avatars = {};
  // The upstream API ships its full avatar map as-is, including entries for
  // actors that are not present in actorTotals.  SSR narrows this to the top
  // actors separately.
  for (const [name, url] of Object.entries(avatarsRaw)) {
    if (url && (validActorName(name) || name === UNKNOWN_ACTOR)) avatars[name] = url;
  }
  return { actorTotals: totals, avatars };
}

function pickAvatars(all, names) {
  const out = {};
  for (const [name] of names) {
    if (all[name]) out[name] = all[name];
  }
  return out;
}

function stripSsrItem(item) {
  const out = { ...item };
  out.link = '';
  out.linkType = null;
  delete out.hasLink;
  delete out.links;
  delete out.pending_links;
  // The original home/actor SSR payload only carries a slim item; resource
  // variants are delivered by the client-side query after hydration.
  delete out.resources;
  return out;
}

/**
 * `/api/items*` responses of the original site never expose the real link:
 * every item carries `link: ""` and the client fetches it lazily through
 * `/api/resources/claim`.  Keep the link only in the internal catalogue used
 * by the claim handler.
 */
function stripItemLink(item) {
  if (!item || typeof item !== 'object') return item;
  const out = { ...item, link: '' };
  delete out.links;
  delete out.pending_links;
  if (Array.isArray(item.resources)) {
    const available = item.resources
      .filter((r) => r && typeof r === 'object' && typeof r.link === 'string' && r.link.trim())
      .map((r) => {
        const c = { ...r };
        delete c.link;
        return c;
      });
    // A lone available resource is just the primary file; only expose a
    // resource picker when at least two real downloads remain.
    if (available.length > 1) out.resources = available;
    else delete out.resources;
  } else {
    delete out.resources;
  }
  return out;
}

function topCounts(map, limit) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, limit || 48);
}

function invalidQueryError() {
  const err = new Error('invalidQuery');
  err.code = 'invalidQuery';
  return err;
}

function batchTooLargeError() {
  const err = new Error('batchTooLarge');
  err.code = 'batchTooLarge';
  return err;
}

function validateBatchParams(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw invalidQueryError();
  for (const key of Object.keys(p)) {
    if (!BATCH_FIELDS.has(key)) throw invalidQueryError();
  }
  if (Object.prototype.hasOwnProperty.call(p, 'sub') && typeof p.sub !== 'boolean') {
    throw invalidQueryError();
  }
}

/**
 * Local trending score.  The original service exposes a live trend feed that
 * is not part of our own catalogue, so this combines the engagement counters we
 * own with anonymous pulse events recorded by this deployment and decays it
 * over the selected window. API responses label the source as "local".
 */
function trendFor(p, window, now, pulseCounts) {
  const spanDays = window === '7d' ? 7 : window === '30d' ? 30 : 1;
  const pulse = pulseCounts instanceof Map ? pulseCounts.get(String(p.code || '').toUpperCase()) : null;
  const pulseWant = pulse ? Number(pulse.want) || 0 : 0;
  const pulseDownload = pulse ? Number(pulse.download) || 0 : 0;
  const activity =
    p.comments * 4 +
    p.people * 3 +
    p.likers * 5 +
    p.lists * 0.1 +
    Math.sqrt(Math.max(0, p.votes)) * 1.5 +
    pulseWant * 1 +
    pulseDownload * 3;
  if (!(activity > 0)) return null;
  const days = p.added > 0 ? Math.max(0, (now - p.added) / 86400000) : 3650;
  const weight = 0.05 + 0.95 * Math.pow(0.5, days / spanDays);
  const score = Math.round(activity * weight * 100) / 100;
  let badge = 'hot';
  if (days <= 2) badge = 'rising';
  else if (p.comments + p.people >= 8 || p.likers >= 20) badge = 'hot';
  else if (p.votes >= 1500) badge = 'downloads';
  else if (p.lists >= 10) badge = 'listed';
  return { score, heat: Math.round(activity), badge };
}

function windowBucket(p, window, now) {
  return p.added > 0 && p.added >= now - WINDOW_MS[window] ? 1 : 0;
}

function validDateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function dateOnlyParam(value) {
  if (value === undefined || value === null) return null;
  if (!validDateOnly(value)) throw invalidQueryError();
  return value;
}

function normalizeParams(input, defaults) {
  const p = input && typeof input === 'object' ? input : {};
  const has = (key) => Object.prototype.hasOwnProperty.call(p, key);
  if (has('responseMode') && p.responseMode !== 'full') throw invalidQueryError();

  let genres = [];
  if (has('genres') && p.genres !== undefined) {
    if (!Array.isArray(p.genres)) throw invalidQueryError();
    genres = p.genres.filter((x) => typeof x === 'string' && x);
  }
  let actors;
  if (has('actors') && p.actors !== undefined && p.actors !== null) {
    if (!Array.isArray(p.actors)) throw invalidQueryError();
    actors = p.actors.filter((x) => typeof x === 'string' && x);
  }
  let type = null;
  if (has('type') && p.type !== undefined && p.type !== null) {
    if (p.type !== 'ed2k' && p.type !== 'magnet') throw invalidQueryError();
    type = p.type;
  }
  let status = 'all';
  if (has('status') && p.status !== undefined) {
    if (p.status !== 'all' && p.status !== 'ok' && p.status !== 'pending') throw invalidQueryError();
    status = p.status;
  }
  let limit;
  if (p.limit === undefined) limit = defaults.limit || PAGE_SIZE;
  else {
    if (!Number.isInteger(p.limit) || p.limit <= 0) throw invalidQueryError();
    limit = Math.min(p.limit, TOP_LIMIT);
  }
  let offset = 0;
  if (p.offset !== undefined) {
    if (!Number.isInteger(p.offset) || p.offset < 0) throw invalidQueryError();
    offset = p.offset;
  }
  let field = defaults.sortField || 'score';
  let dir = defaults.sortDir || 'desc';
  if (has('sort') && p.sort !== undefined && p.sort !== null) {
    if (typeof p.sort !== 'object' || Array.isArray(p.sort)) throw invalidQueryError();
    if (typeof p.sort.field !== 'string' || !SORT_FIELDS.has(p.sort.field)) throw invalidQueryError();
    if (p.sort.dir !== 'asc' && p.sort.dir !== 'desc') throw invalidQueryError();
    field = p.sort.field;
    dir = p.sort.dir;
  }
  if (!SORT_FIELDS.has(field)) throw invalidQueryError();
  let scoreWindow = null;
  let trendWindow = null;
  if (field === 'score') {
    if (Object.prototype.hasOwnProperty.call(p, 'scoreWindow')) {
      if (typeof p.scoreWindow !== 'string' || !WINDOW_MS[p.scoreWindow]) throw invalidQueryError();
      scoreWindow = p.scoreWindow;
    } else {
      scoreWindow = '24h';
    }
  }
  if (field === 'trending') {
    if (Object.prototype.hasOwnProperty.call(p, 'trendWindow')) {
      if (typeof p.trendWindow !== 'string' || !WINDOW_MS[p.trendWindow]) throw invalidQueryError();
      trendWindow = p.trendWindow;
    } else {
      trendWindow = '24h';
    }
  }
  const q = typeof p.q === 'string' ? p.q.trim() : '';
  const actor = typeof p.actor === 'string' && p.actor ? p.actor : null;
  const maker = typeof p.maker === 'string' && p.maker ? p.maker : null;
  let hideActors = [];
  if (has('hideActors') && p.hideActors !== undefined) {
    if (!Array.isArray(p.hideActors)) throw invalidQueryError();
    hideActors = p.hideActors.filter((x) => typeof x === 'string' && x);
  }
  let downloadedCodes;
  if (has('downloadedCodes') && p.downloadedCodes !== undefined && p.downloadedCodes !== null) {
    if (!Array.isArray(p.downloadedCodes)) throw invalidQueryError();
    downloadedCodes = p.downloadedCodes;
  }
  let wantCodes;
  if (has('wantCodes') && p.wantCodes !== undefined && p.wantCodes !== null) {
    if (!Array.isArray(p.wantCodes)) throw invalidQueryError();
    wantCodes = p.wantCodes;
  }
  let hideCodesRaw = [];
  if (has('hideCodes') && p.hideCodes !== undefined) {
    if (!Array.isArray(p.hideCodes)) throw invalidQueryError();
    hideCodesRaw = p.hideCodes;
  }
  const dateFrom = dateOnlyParam(p.dateFrom);
  const dateTo = dateOnlyParam(p.dateTo);
  // The original client switches to admission-time filtering with
  // dateField:'added' and sends the browser's getTimezoneOffset() in
  // dateTz.  Keep release-date filtering as the default for older clients.
  if (has('dateField') && p.dateField !== undefined && p.dateField !== null) {
    if (p.dateField !== 'date' && p.dateField !== 'added') throw invalidQueryError();
  }
  const dateField = (dateFrom || dateTo) && p.dateField === 'added' ? 'added' : 'date';
  const dateTzRaw = Number(p.dateTz);
  const dateTz =
    dateField === 'added' && Number.isFinite(dateTzRaw)
      ? Math.max(-840, Math.min(840, Math.trunc(dateTzRaw)))
      : 0;
  let locate = null;
  if (has('locate') && p.locate !== undefined) {
    if (typeof p.locate !== 'string' || !p.locate.trim()) throw invalidQueryError();
    locate = p.locate.trim();
  }
  return {
    q,
    qFolded: q ? foldHan(q).toLowerCase() : '',
    actor,
    actorKey: actor ? foldHan(actor) : null,
    actors,
    actorKeys: actors ? actors.map((a) => foldHan(a)) : undefined,
    status,
    genres,
    genreKeys: genres.map((g) => foldHan(g)),
    maker,
    makerKey: maker ? foldHan(maker) : null,
    type,
    sub: p.sub === true || p.sub === 1 || p.sub === '1',
    solo: p.solo === true || p.solo === 1 || p.solo === '1',
    t98: p.t98 === true || p.t98 === 1 || p.t98 === '1',
    downloaded: p.downloaded === true || p.downloaded === 1 || p.downloaded === '1',
    dateFrom,
    dateTo,
    dateField,
    dateTz,
    downloadedCodes,
    wantCodes,
    hideCodes: hideCodesRaw,
    hideActors,
    hideActorKeys: hideActors.map((a) => foldHan(a)),
    sort: {
      field,
      dir,
    },
    scoreWindow,
    trendWindow,
    recommend: p.recommend && typeof p.recommend === 'object' ? p.recommend : null,
    limit,
    offset,
    locate,
  };
}

function matches(p, q, sets) {
  if (sets.want) {
    if (!sets.want.has(p.code.toUpperCase())) return false;
  }
  if (q.actorKey && !p.actorKeys.includes(q.actorKey)) return false;
  if (sets.actors && !p.actorKeys.some((a) => sets.actors.has(a))) return false;
  if (q.status === 'ok' && p.pending) return false;
  if (q.status === 'pending' && !p.pending) return false;
  if (q.genreKeys.length && !q.genreKeys.every((g) => p.genreKeys.includes(g))) return false;
  if (q.makerKey && p.makerKey !== q.makerKey) return false;
  if (q.type && p.type !== q.type) return false;
  if (q.sub && !p.hasSub) return false;
  if (q.solo && !p.solo) return false;
  if (q.t98 && !p.t98) return false;
  if (q.dateField === 'added') {
    if (q.dateFrom || q.dateTo) {
      // added_at is UTC milliseconds; dateTz uses JS getTimezoneOffset()
      // (UTC - local) so subtracting it yields the browser-local calendar day.
      const localDate = p.added > 0 ? new Date(p.added - q.dateTz * 60000).toISOString().slice(0, 10) : '';
      if (q.dateFrom && (!localDate || localDate < q.dateFrom)) return false;
      if (q.dateTo && (!localDate || localDate > q.dateTo)) return false;
    }
  } else {
    if (q.dateFrom && (!p.date || p.date < q.dateFrom)) return false;
    if (q.dateTo && (!p.date || p.date > q.dateTo)) return false;
  }
  if (q.downloaded) {
    if (sets.downloaded) {
      if (!sets.downloaded.has(p.code.toUpperCase())) return false;
    } else {
      return false;
    }
  }
  if (sets.hideCodes && sets.hideCodes.has(p.code.toUpperCase())) return false;
  // Blocking an actress hides her solo works only; multi-actress works stay
  // visible (original r23_i4 behavior).
  if (sets.hideActors && p.solo && p.actorKeys.some((a) => sets.hideActors.has(a))) return false;
  if (q.qFolded) {
    for (const token of q.qFolded.split(/\s+/).filter(Boolean)) {
      if (!p.searchText.includes(token)) return false;
    }
  }
  return true;
}

function sortMatched(list, q, now) {
  const { field, dir } = q.sort;
  const sign = dir === 'asc' ? 1 : -1;
  const wantIndex = new Map();
  if (field === 'list' && q.wantCodes) {
    q.wantCodes.forEach((c, i) => wantIndex.set(String(c).toUpperCase(), i));
    list.sort((a, b) => sign * ((wantIndex.get(a.code.toUpperCase()) ?? 0) - (wantIndex.get(b.code.toUpperCase()) ?? 0)));
    return;
  }
  let cmp;
  switch (field) {
    case 'date':
      cmp = (a, b) => sign * (a.date < b.date ? -1 : a.date > b.date ? 1 : a.rank - b.rank);
      break;
    case 'added':
      cmp = (a, b) => sign * (a.added - b.added) || a.index - b.index;
      break;
    case 'size':
      cmp = (a, b) => sign * (a.size - b.size);
      break;
    case 'code':
      cmp = (a, b) => sign * a.code.localeCompare(b.code);
      break;
    case 'comments':
      cmp = (a, b) => sign * (a.comments - b.comments);
      break;
    case 'list':
      cmp = (a, b) => sign * (a.added - b.added);
      break;
    case 'recommend':
    case 'score':
    default:
      cmp = (a, b) => {
        const c = q.scoreWindow
          ? sign * (windowBucket(a, q.scoreWindow, now) - windowBucket(b, q.scoreWindow, now))
          : 0;
        return (
          c ||
          sign * (a.rank - b.rank) ||
          sign * (a.score - b.score) ||
          (q.sort.field === 'score' ? sign * (a.votes - b.votes) : 0) ||
          a.index - b.index
        );
      };
      break;
  }
  list.sort(cmp);
}

export function queryCatalog(catalog, rawParams, opts = {}) {
  if (opts.batch) validateBatchParams(rawParams);
  const reverseParams = rawParams && typeof rawParams === 'object' ? rawParams : {};
  const q = normalizeParams(reverseParams, opts);
  if (Object.prototype.hasOwnProperty.call(reverseParams, 'snapshot') && reverseParams.snapshot !== undefined) {
    if (typeof reverseParams.snapshot !== 'string' || !reverseParams.snapshot.trim()) throw invalidQueryError();
    if (reverseParams.snapshot !== catalog.snapshot) {
      const err = new Error('snapshotExpired');
      err.code = 'snapshotExpired';
      throw err;
    }
  }
  const now = Date.now();
  const pulseCounts = opts.pulseCounts instanceof Map ? opts.pulseCounts : null;
  const sets = {
    want: q.wantCodes ? new Set(q.wantCodes.map((c) => String(c).toUpperCase())) : null,
    actors: q.actorKeys && q.actorKeys.length ? new Set(q.actorKeys) : null,
    downloaded: q.downloaded && q.downloadedCodes ? new Set(q.downloadedCodes.map((c) => String(c).toUpperCase())) : null,
    hideCodes: q.hideCodes.length ? new Set(q.hideCodes.map((c) => String(c).toUpperCase())) : null,
    hideActors: q.hideActorKeys.length ? new Set(q.hideActorKeys) : null,
  };

  let matched = catalog.prepared.filter((p) => matches(p, q, sets));

  // `recommend.similarTo` — basic related works fallback.
  let trendMap = null;
  if (q.recommend && q.recommend.similarTo) {
    const target = catalog.byCode.get(String(q.recommend.similarTo).toUpperCase());
    if (target) {
      const actorSet = new Set(target.actors);
      const genreSet = new Set(target.genres);
      matched = matched
        .filter((p) => p.code !== target.code)
        .map((p) => {
          let overlap = 0;
          for (const a of p.actors) if (actorSet.has(a)) overlap += 3;
          for (const g of p.genres) if (genreSet.has(g)) overlap += 1;
          return { p, overlap };
        })
        .filter((x) => x.overlap > 0)
        .sort((a, b) => b.overlap - a.overlap || b.p.rank - a.p.rank)
        .map((x) => x.p);
    } else {
      matched = [];
    }
  } else if (q.sort.field === 'trending') {
    trendMap = new Map();
    matched = matched.filter((p) => {
      const trend = trendFor(p, q.trendWindow, now, pulseCounts);
      if (!trend) return false;
      trendMap.set(p, trend);
      return true;
    });
    matched.sort(
      (a, b) =>
        trendMap.get(b).score - trendMap.get(a).score ||
        b.rank - a.rank ||
        b.score - a.score ||
        a.index - b.index
    );
    for (let i = 0; i < Math.min(20, matched.length); i++) {
      trendMap.get(matched[i]).rank = i + 1;
    }
  } else {
    sortMatched(matched, q, now);
  }

  const total = matched.length;
  if (opts.batch && total > BATCH_LIMIT) throw batchTooLargeError();
  let pageOffset = opts.batch ? 0 : q.offset;
  if (!opts.batch && q.locate) {
    const locateCode = q.locate.toUpperCase();
    const locateIndex = matched.findIndex((p) => p.code.toUpperCase() === locateCode);
    if (locateIndex >= 0) pageOffset = Math.floor(locateIndex / q.limit) * q.limit;
  }
  const page = opts.batch ? matched : matched.slice(pageOffset, pageOffset + q.limit);

  // Personalised filters: counts reflect matched set.
  const statusCounts = { all: total, ok: 0, pending: 0 };
  const typeCountsMap = new Map();
  const actorCountsMap = new Map();
  const genreCountsMap = new Map();
  const makerCountsMap = new Map();
  let subCount = 0;
  let soloCount = 0;
  let t98Count = 0;
  let detailsPending = 0;
  for (const p of matched) {
    if (p.pending) {
      statusCounts.pending++;
      detailsPending++;
    } else {
      statusCounts.ok++;
    }
    if (p.type) typeCountsMap.set(p.type, (typeCountsMap.get(p.type) || 0) + 1);
    const countActors = p.actors.length ? p.actors : [UNKNOWN_ACTOR];
    for (const actor of new Set(countActors)) {
      if (catalog.actorNames && !catalog.actorNames.has(actor)) continue;
      actorCountsMap.set(actor, (actorCountsMap.get(actor) || 0) + 1);
    }
    for (const genre of new Set(p.genres)) {
      if (!Object.prototype.hasOwnProperty.call(catalog.genres, genre)) continue;
      genreCountsMap.set(genre, (genreCountsMap.get(genre) || 0) + 1);
    }
    if (p.maker) makerCountsMap.set(p.maker, (makerCountsMap.get(p.maker) || 0) + 1);
    if (p.hasSub) subCount++;
    if (p.solo) soloCount++;
    if (p.t98) t98Count++;
  }
  // API queries always include faceted counts, even when metadata=false is
  // used for lightweight list refreshes.  The SSR firstPage payload is a
  // special slim shape in the original: top-48 global actorCounts, empty
  // genreCounts/makerCounts, but still both typeCounts entries.  Heavy actor/
  // genre/avatar dictionaries remain gated below.
  const typeCounts = [
    ['ed2k', typeCountsMap.get('ed2k') || 0],
    ['magnet', typeCountsMap.get('magnet') || 0],
  ];

  const metadataIncluded = opts.metadataIncluded ?? (rawParams && rawParams.metadata !== false);
  const ssrMeta = !!opts.ssrMeta;
  const includeMeta = metadataIncluded || ssrMeta;
  const ssrActorTotals = ssrMeta ? catalog.actorTotals.slice(0, TOP_ACTORS) : null;
  const ssrAvatars = ssrMeta ? pickAvatars(catalog.avatars, ssrActorTotals) : null;

  const base = {
    items: page.map((p) => {
      const item = ssrMeta ? stripSsrItem(p.item) : stripItemLink(p.item);
      if (trendMap) {
        const trend = trendMap.get(p);
        if (trend) item.trend = { ...trend };
      }
      return item;
    }),
    total,
    offset: pageOffset,
    limit: q.limit,
    snapshot: catalog.snapshot,
    metadataIncluded,
    catalogTotal: catalog.catalogTotal,
    baseTotal: total,
    hasPending: catalog.hasPending,
    detailsPending,
    statusCounts,
    actorCounts: ssrMeta ? ssrActorTotals : [...actorCountsMap.entries()],
    genreCounts: ssrMeta ? [] : [...genreCountsMap.entries()],
    makerCounts: ssrMeta ? [] : [...makerCountsMap.entries()],
    typeCounts,
    subCount,
    soloCount,
    t98Count,
    actors: metadataIncluded || ssrMeta ? (ssrMeta ? ssrActorTotals : catalog.actorTotals) : [],
    actorTotals: metadataIncluded || ssrMeta ? (ssrMeta ? ssrActorTotals : catalog.actorTotals) : [],
    genreTotals: metadataIncluded && !opts.ssrMeta ? catalog.genreTotals : [],
    updated_at: catalog.updatedAt,
    nyaa: ssrMeta ? null : catalog.nyaa,
    avatars: metadataIncluded || ssrMeta ? (ssrMeta ? ssrAvatars : catalog.avatars) : {},
    genres: metadataIncluded || ssrMeta ? catalog.genres : {},
  };
  if (trendMap) {
    base.trendSummary = {
      window: q.trendWindow,
      updatedAt: Number(catalog.updatedAt) || 0,
      activeCount: matched.length,
      source: 'local',
    };
  }
  if (opts.extraMeta && typeof opts.extraMeta === 'object') Object.assign(base, opts.extraMeta);
  return base;
}

/** Page data embedded in SSR HTML (matches original `__LTX_INIT__`). */
export function homeFirstPage(catalog) {
  return queryCatalog(
    catalog,
    { sort: { field: 'score', dir: 'desc' }, limit: PAGE_SIZE, offset: 0 },
    { metadataIncluded: false, ssrMeta: true }
  );
}

export function actorFirstPage(catalog, actor) {
  return queryCatalog(
    catalog,
    { actor, sort: { field: 'score', dir: 'desc' }, limit: PAGE_SIZE, offset: 0 },
    { metadataIncluded: false, ssrMeta: true }
  );
}

export function movieFirstPage(catalog, code) {
  const p = catalog.byCode.get(String(code || '').toUpperCase());
  if (!p) {
    return {
      items: [],
      total: 0,
      offset: 0,
      limit: 1,
      snapshot: catalog.snapshot,
      metadataIncluded: false,
      catalogTotal: catalog.catalogTotal,
      baseTotal: 0,
      hasPending: catalog.hasPending,
      detailsPending: catalog.globalCounts.detailsPending,
      statusCounts: { all: 0, ok: 0, pending: 0 },
      actorCounts: [],
      genreCounts: [],
      makerCounts: [],
      typeCounts: [],
      subCount: 0,
      soloCount: 0,
      t98Count: 0,
      actors: [],
      actorTotals: [],
      genreTotals: [],
      updated_at: catalog.updatedAt,
      nyaa: null,
      avatars: {},
      genres: {},
    };
  }
  const item = p.item;
  const genres = {};
  for (const g of p.genres) if (catalog.genres[g]) genres[g] = catalog.genres[g];
  const pending = p.pending ? 1 : 0;
  return {
    items: [item],
    total: 1,
    offset: 0,
    limit: 1,
    snapshot: catalog.snapshot,
    metadataIncluded: false,
    catalogTotal: catalog.catalogTotal,
    baseTotal: 1,
    hasPending: catalog.hasPending,
    detailsPending: catalog.globalCounts.detailsPending,
    statusCounts: { all: 1, ok: 1 - pending, pending },
    actorCounts: [],
    genreCounts: [],
    makerCounts: [],
    typeCounts: [],
    subCount: p.hasSub ? 1 : 0,
    soloCount: p.solo ? 1 : 0,
    t98Count: p.t98 ? 1 : 0,
    actors: [],
    actorTotals: [],
    genreTotals: [],
    updated_at: catalog.updatedAt,
    nyaa: null,
    avatars: {},
    genres,
  };
}

export function findItem(catalog, code) {
  return catalog.byCode.get(String(code || '').toUpperCase()) || null;
}

export function relatedItems(catalog, code, limit = 12) {
  const target = catalog.byCode.get(String(code || '').toUpperCase());
  if (!target) return [];
  const actorSet = new Set(target.actors);
  const genreSet = new Set(target.genres);
  return catalog.prepared
    .filter((p) => p.code !== target.code)
    .map((p) => {
      let overlap = 0;
      for (const a of p.actors) if (actorSet.has(a)) overlap += 3;
      for (const g of p.genres) if (genreSet.has(g)) overlap += 1;
      return { p, overlap };
    })
    .filter((x) => x.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap || b.p.rank - a.p.rank)
    .slice(0, limit)
    .map((x) => x.p.item);
}

export function batchItems(catalog, body, opts = {}) {
  const data = queryCatalog(catalog, body, {
    batch: true,
    metadataIncluded: false,
    pulseCounts: opts.pulseCounts,
  });
  return { items: data.items, snapshot: data.snapshot };
}

export function catalogSummary(catalog) {
  return {
    total: catalog.catalogTotal,
    snapshot: catalog.snapshot,
    updated_at: catalog.updatedAt,
    nyaa: catalog.nyaa,
    statusCounts: catalog.globalCounts.statusCounts,
  };
}
