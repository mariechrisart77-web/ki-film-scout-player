import { Readable } from 'node:stream';

const EPORNER_API_BASE = 'https://www.eporner.com/api/v2/video/search/';
const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const RESOLVE_CACHE_TTL_MS = 20 * 60 * 1000;

const searchCache = new Map();
const resolveCache = new Map();

export const EPORNER_CATEGORIES = [
  // Cuckold / Hotwife ganz vorne (Lieblingskanal der User ist AdultIPTV Cuckold)
  { id: 'cuckold', label: 'Cuckold', query: 'cuckold', order: 'top-rated', gay: 0, group: 'cuckold', titleAny: ['cuckold', 'cuck'] },
  { id: 'hotwife', label: 'Hotwife', query: 'hotwife', order: 'top-rated', gay: 0, group: 'cuckold', titleAny: ['hotwife', 'hot wife', 'hot-wife'] },
  { id: 'wifesharing', label: 'Wife Sharing', query: 'wife sharing', order: 'top-rated', gay: 0, group: 'cuckold', titleAny: ['sharing', 'shared', 'shares', 'share'] },
  { id: 'femdom-cuckold', label: 'Femdom Cuckold', query: 'femdom cuckold', order: 'top-rated', gay: 0, group: 'cuckold', titleAny: ['cuckold', 'cuck'], requireAny: ['femdom', 'mistress', 'domina', 'dominat', 'chastity', 'strapon', 'pegging', 'goddess'] },
  { id: 'swinger', label: 'Swinger', query: 'swinger', order: 'top-rated', gay: 0, group: 'cuckold', titleAny: ['swing'] },
  // Harte BDSM- & Fetisch-Kategorien
  { id: 'bdsm', label: 'BDSM', query: 'bdsm', order: 'top-weekly', gay: 0, group: 'bdsm', titleAny: ['bdsm'] },
  { id: 'bondage', label: 'Bondage', query: 'bondage', order: 'top-weekly', gay: 0, group: 'bdsm', titleAny: ['bondage', 'bound', 'tied', 'shibari', 'rope'] },
  { id: 'femdom', label: 'Femdom / Domina', query: 'femdom', order: 'top-weekly', gay: 0, group: 'bdsm', titleAny: ['femdom', 'domina', 'mistress', 'dominat', 'goddess'] },
  { id: 'spanking', label: 'Spanking', query: 'spanking', order: 'top-weekly', gay: 0, group: 'bdsm', titleAny: ['spank'] },
  { id: 'fetish', label: 'Fetisch & BDSM', query: 'bdsm fetish', order: 'top-weekly', gay: 0, group: 'bdsm', titleAny: [] },
  { id: 'latex', label: 'Latex & Leder', query: 'latex', order: 'top-weekly', gay: 0, group: 'bdsm', titleAny: ['latex', 'leather', 'leder'] },
  // Hardcore
  { id: 'hardcore', label: 'Hardcore', query: 'hardcore', order: 'top-weekly', gay: 0, group: 'hardcore', titleAny: [] },
  { id: 'rough', label: 'Rough', query: 'rough sex', order: 'top-weekly', gay: 0, group: 'hardcore', titleAny: ['rough'] },
  { id: 'gangbang', label: 'Gangbang', query: 'gangbang', order: 'top-weekly', gay: 0, group: 'hardcore', titleAny: ['gangbang', 'gang bang', 'gang-bang'] },
  { id: 'deepthroat', label: 'Deepthroat', query: 'deepthroat', order: 'top-weekly', gay: 0, group: 'hardcore', titleAny: ['deepthroat', 'deep throat', 'deep-throat'] },
  // Gay (Maenner)
  { id: 'gay', label: 'Gay', query: 'all', order: 'top-weekly', gay: 2, group: 'gay', titleAny: [] },
  { id: 'gay-bdsm', label: 'Gay BDSM / Fetisch', query: 'bdsm', order: 'top-weekly', gay: 2, group: 'gay', titleAny: ['bdsm', 'bondage', 'bound', 'tied', 'fetish', 'leather', 'latex'] },
  { id: 'gay-hardcore', label: 'Gay Hardcore', query: 'hardcore', order: 'top-weekly', gay: 2, group: 'gay', titleAny: [] },
  { id: 'gay-amateur', label: 'Gay Amateur', query: 'amateur', order: 'top-weekly', gay: 2, group: 'gay', titleAny: [] },
  { id: 'gay-latino', label: 'Gay Latino', query: 'latino', order: 'top-weekly', gay: 2, group: 'gay', titleAny: ['latin'] },
  // Bisherige allgemeine Kategorien
  { id: 'all', label: 'Top Woche', query: 'all', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'hd', label: 'HD 1080p', query: '1080p', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'milf', label: 'MILF', query: 'milf', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'latina', label: 'Latina', query: 'latina', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'threesome', label: 'Threesome', query: 'threesome', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'pov', label: 'POV', query: 'pov', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'anal', label: 'Anal', query: 'anal', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'amateur', label: 'Amateur', query: 'amateur', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'german', label: 'Deutsch', query: 'german', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
  { id: 'spanish', label: 'Spanisch', query: 'spanish', order: 'top-weekly', gay: 0, group: 'all', titleAny: [] },
];

const CATEGORY_BY_ID = new Map(EPORNER_CATEGORIES.map((c) => [c.id, c]));

// Lesbian fliegt komplett raus (Titel, Keywords und Eporner-Kategorie "lesbians").
const LESBIAN_RE = /lesb|lezdom|girl[-\s]?on[-\s]?girl/i;

function categorySlugs(raw) {
  const c = raw?.categories;
  if (!Array.isArray(c)) return [];
  return c
    .map((x) => (typeof x === 'string' ? x : String(x?.slug || x?.name || '')))
    .map((x) => x.toLowerCase());
}

const TRANS_RE = /\b(trans|shemale|sissy|femboy|ladyboy|tranny|tgirl|futa|trap)\b/i;

function isLesbianVideo(raw) {
  const text = String(raw?.title || '') + ' ' + String(raw?.keywords || '');
  if (LESBIAN_RE.test(text)) return true;
  return categorySlugs(raw).includes('lesbians');
}

const ALLOWED_ORDERS = new Set([
  'top-weekly',
  'top-monthly',
  'top-rated',
  'most-popular',
  'latest',
  'longest',
]);

function normalizeVideo(raw) {
  if (!raw || !raw.id) return null;
  const thumbs = Array.isArray(raw.thumbs)
    ? raw.thumbs.map((t) => (typeof t?.src === 'string' ? t.src : '')).filter(Boolean)
    : [];
  const defaultThumb =
    (typeof raw.default_thumb?.src === 'string' && raw.default_thumb.src) ||
    thumbs[0] ||
    '';
  return {
    id: String(raw.id),
    title: String(raw.title || 'Unbenannter Clip').trim(),
    lengthSec: Number(raw.length_sec) || 0,
    lengthMin: String(raw.length_min || '').trim(),
    views: Number(raw.views) || 0,
    rate: String(raw.rate || ''),
    added: String(raw.added || ''),
    thumb: defaultThumb,
    thumbs: thumbs.slice(0, 15),
    embedUrl:
      typeof raw.embed === 'string' && raw.embed
        ? raw.embed
        : `https://www.eporner.com/embed/${encodeURIComponent(raw.id)}/`,
    url: typeof raw.url === 'string' ? raw.url : '',
    keywords: typeof raw.keywords === 'string' ? raw.keywords : '',
    _lesbian: isLesbianVideo(raw),
  };
}

function stripInternal(v) {
  const { _lesbian, ...rest } = v;
  return rest;
}

async function fetchEpornerPage(cleanQuery, cleanOrder, page, perPage, gay) {
  const params = new URLSearchParams({
    query: cleanQuery,
    per_page: String(perPage),
    page: String(page),
    thumbsize: 'big',
    order: cleanOrder,
    gay: String(gay),
    lq: '0',
    format: 'json',
    fields: 'categories',
  });
  const resp = await fetch(EPORNER_API_BASE + '?' + params.toString(), {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!resp.ok) {
    throw new Error('Eporner API HTTP ' + resp.status);
  }
  return resp.json();
}

// Die Eporner-Suche matcht auch Tags, daher sind viele Treffer thematisch unscharf.
// Fuer Nischen-Kategorien holen wir mehrere API-Seiten und ziehen Titel-Treffer nach vorne.
const NICHE_API_PAGES = 3;
const NICHE_FETCH_SIZE = 100;

export async function searchEpornerVideos({
  query = 'all',
  order = '',
  page = 1,
  perPage = 24,
  cat = '',
  gay = undefined,
} = {}) {
  const category = CATEGORY_BY_ID.get(String(cat || '').trim()) || null;
  const cleanQuery = String((category ? category.query : query) || 'all').trim().slice(0, 120) || 'all';
  const wantedOrder = order || (category ? category.order : 'top-weekly');
  const cleanOrder = ALLOWED_ORDERS.has(wantedOrder) ? wantedOrder : 'top-weekly';
  const cleanPage = Math.max(1, Math.min(50, Number(page) || 1));
  const cleanPerPage = Math.max(6, Math.min(40, Number(perPage) || 24));

  let gayFlag = category ? category.gay : 0;
  if (!category) {
    if (['0', '1', '2'].includes(String(gay))) {
      gayFlag = Number(gay);
    } else if (/\bgay\b/i.test(cleanQuery)) {
      gayFlag = 2;
    }
  }

  const titleAny = category?.titleAny || [];
  const requireAny = category?.requireAny || [];
  const niche = titleAny.length > 0 || requireAny.length > 0 || gayFlag === 2;

  const cacheKey = [category?.id || '', cleanQuery, cleanOrder, cleanPage, cleanPerPage, gayFlag].join('|');
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < SEARCH_CACHE_TTL_MS) {
    return cached.data;
  }

  let videos = [];
  let totalPages = 1;
  let totalCount = 0;

  if (!niche) {
    const json = await fetchEpornerPage(cleanQuery, cleanOrder, cleanPage, cleanPerPage, gayFlag);
    videos = (Array.isArray(json.videos) ? json.videos : [])
      .map(normalizeVideo)
      .filter(Boolean)
      .filter((v) => !v._lesbian);
    totalPages = Number(json.total_pages) || 1;
    totalCount = Number(json.total_count) || videos.length;
  } else {
    // Client-Seite N entspricht API-Seiten (N-1)*3+1 .. N*3
    const firstApiPage = (cleanPage - 1) * NICHE_API_PAGES + 1;
    const results = [];
    for (let i = 0; i < NICHE_API_PAGES; i++) {
      const p = firstApiPage + i;
      // Eporner bittet um sequentielle Abrufe
      const json = await fetchEpornerPage(cleanQuery, cleanOrder, p, NICHE_FETCH_SIZE, gayFlag);
      results.push(json);
      if (p >= (Number(json.total_pages) || 1)) break;
    }
    const apiTotalPages = Number(results[0]?.total_pages) || 1;
    totalPages = Math.max(1, Math.ceil(apiTotalPages / NICHE_API_PAGES));
    const seen = new Set();
    const pool = [];
    for (const json of results) {
      for (const raw of Array.isArray(json.videos) ? json.videos : []) {
        const v = normalizeVideo(raw);
        if (!v || seen.has(v.id) || v._lesbian) continue;
        seen.add(v.id);
        pool.push(v);
      }
    }
    const title = (v) => v.title.toLowerCase();
    const isPrimary = (v) => {
      const titleOk = titleAny.length === 0 || titleAny.some((w) => title(v).includes(w));
      if (!titleOk) return false;
      if (requireAny.length === 0) return true;
      const text = (v.title + ' ' + v.keywords).toLowerCase();
      return requireAny.some((w) => text.includes(w));
    };
    let primary = pool.filter(isPrimary);
    let secondary = pool.filter((v) => !isPrimary(v));
    if (gayFlag === 2) {
      // Gay unter Maennern zuerst, Trans/Sissy-Clips dahinter
      const isTrans = (v) => TRANS_RE.test(v.title + ' ' + v.keywords);
      primary = [...primary.filter((v) => !isTrans(v)), ...primary.filter(isTrans)];
      secondary = [...secondary.filter((v) => !isTrans(v)), ...secondary.filter(isTrans)];
    }
    // Titel-Treffer zuerst, danach die uebrigen Treffer der Suche (bereits ohne Lesbian)
    videos = [...primary, ...secondary].slice(0, Math.max(cleanPerPage, 36));
    totalCount = videos.length;
  }

  const payload = {
    ok: true,
    query: cleanQuery,
    order: cleanOrder,
    page: cleanPage,
    perPage: cleanPerPage,
    cat: category?.id || '',
    gay: gayFlag,
    totalCount,
    totalPages,
    videos: videos.map(stripInternal),
  };

  searchCache.set(cacheKey, { fetchedAt: Date.now(), data: payload });
  if (searchCache.size > 120) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey) searchCache.delete(oldestKey);
  }
  return payload;
}

function hexHashToBase36(hex) {
  if (typeof hex !== 'string' || hex.length < 32) return '';
  return [0, 8, 16, 24]
    .map((offset) => parseInt(hex.slice(offset, offset + 8), 16).toString(36))
    .join('');
}

export async function resolveEpornerVideo(videoId, forceRefresh = false) {
  const cleanId = String(videoId || '').trim();
  if (!/^[a-zA-Z0-9_-]{4,32}$/.test(cleanId)) {
    throw new Error('Ungültige Eporner Video-ID');
  }

  const cached = resolveCache.get(cleanId);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < RESOLVE_CACHE_TTL_MS) {
    return cached.data;
  }

  const embedUrl = `https://www.eporner.com/embed/${cleanId}/`;
  const embedResp = await fetch(embedUrl, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    signal: AbortSignal.timeout(10000),
  });
  if (!embedResp.ok) {
    throw new Error(`Eporner Embed HTTP ${embedResp.status}`);
  }
  const html = await embedResp.text();
  const hashMatch = html.match(/EP\.video\.player\.hash\s*=\s*['"]([0-9a-fA-F]{32})['"]/);
  if (!hashMatch) {
    return {
      ok: false,
      id: cleanId,
      directAvailable: false,
      qualities: {},
      availableQualities: [],
      defaultQuality: null,
      embedUrl,
    };
  }

  const b36Hash = hexHashToBase36(hashMatch[1]);
  const xhrUrl = `https://www.eporner.com/xhr/video/${cleanId}?hash=${encodeURIComponent(
    b36Hash
  )}&domain=www.eporner.com&fallback=false&embed=true&supportedFormats=mp4`;

  const xhrResp = await fetch(xhrUrl, {
    headers: {
      'User-Agent': UA,
      Referer: embedUrl,
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!xhrResp.ok) {
    throw new Error(`Eporner XHR HTTP ${xhrResp.status}`);
  }
  const xhrJson = await xhrResp.json();
  const mp4Map = xhrJson?.sources?.mp4 || {};
  const qualities = {};
  for (const [label, entry] of Object.entries(mp4Map)) {
    if (entry && typeof entry.src === 'string' && entry.src.startsWith('http')) {
      const short = String(entry.labelShort || label.split(' ')[0] || label).trim();
      qualities[short] = entry.src;
    }
  }

  const orderPref = ['1080p', '720p', '480p', '360p', '240p'];
  const availableQualities = Object.keys(qualities).sort((a, b) => {
    const ia = orderPref.indexOf(a);
    const ib = orderPref.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const defaultQuality =
    (qualities['720p'] && '720p') ||
    (qualities['1080p'] && '1080p') ||
    (qualities['480p'] && '480p') ||
    availableQualities[0] ||
    null;

  const data = {
    ok: availableQualities.length > 0,
    id: cleanId,
    directAvailable: availableQualities.length > 0,
    qualities,
    availableQualities,
    defaultQuality,
    duration: Number(xhrJson?.duration) || 0,
    embedUrl,
  };

  resolveCache.set(cleanId, { fetchedAt: Date.now(), data });
  if (resolveCache.size > 120) {
    const oldestKey = resolveCache.keys().next().value;
    if (oldestKey) resolveCache.delete(oldestKey);
  }
  return data;
}

export async function proxyEpornerStream(req, res, videoId, requestedQuality) {
  let resolved = await resolveEpornerVideo(videoId, false);
  if (!resolved.directAvailable) {
    return res.status(404).json({ ok: false, error: 'Kein direkter MP4-Stream verfügbar' });
  }

  const pickUrl = (info) => {
    const q = requestedQuality && info.qualities[requestedQuality] ? requestedQuality : info.defaultQuality;
    return q ? info.qualities[q] : null;
  };

  let targetUrl = pickUrl(resolved);
  if (!targetUrl) {
    return res.status(404).json({ ok: false, error: 'Qualität nicht verfügbar' });
  }

  const ac = new AbortController();
  req.on('close', () => ac.abort());

  const makeHeaders = () => {
    const h = {
      'User-Agent': UA,
      Referer: 'https://www.eporner.com/',
    };
    if (req.headers.range) {
      h.Range = req.headers.range;
    }
    return h;
  };

  let upstream = await fetch(targetUrl, { headers: makeHeaders(), signal: ac.signal });
  if (upstream.status === 403 || upstream.status === 410) {
    // Signed URL expired -> refresh once
    resolved = await resolveEpornerVideo(videoId, true);
    targetUrl = pickUrl(resolved);
    if (!targetUrl) {
      return res.status(404).json({ ok: false, error: 'Stream-URL abgelaufen' });
    }
    upstream = await fetch(targetUrl, { headers: makeHeaders(), signal: ac.signal });
  }

  if (!upstream.ok && upstream.status !== 206) {
    return res.status(upstream.status).end();
  }

  res.status(upstream.status);
  const forwardHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];
  for (const name of forwardHeaders) {
    const val = upstream.headers.get(name);
    if (val) res.setHeader(name, val);
  }
  if (!upstream.headers.get('accept-ranges')) {
    res.setHeader('Accept-Ranges', 'bytes');
  }
  res.setHeader('Cache-Control', 'private, max-age=300');

  if (!upstream.body) {
    return res.end();
  }
  const nodeStream = Readable.fromWeb(upstream.body);
  nodeStream.on('error', () => {
    if (!res.headersSent) res.status(502).end();
    else res.end();
  });
  nodeStream.pipe(res);
}

// v23: gemischter Clip-Pool fuer die Kachelwand (Cuckold/Hotwife zuerst gewichtet, BDSM, Hardcore, Top, etwas Gay).
// v24: schlanke Kachel-Felder, Stale-While-Revalidate, Vorwaermen beim Start und Plattencache,
// damit der Mix fuer Nutzer nie kalt ist.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let mixCache = null;
let mixInflight = null;
const MIX_CACHE_TTL_MS = 15 * 60 * 1000;
const MIX_DISK_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'nsfw-mix-cache.json');

// Nur Felder, die Kacheln und der Clip-Player wirklich brauchen (thumbs war ~60 % der Nutzlast).
function slimMixVideo(v) {
  const frames = Array.isArray(v.thumbs) ? v.thumbs.filter(Boolean) : [];
  const pick = [];
  if (frames.length > 0) {
    const want = Math.min(5, frames.length);
    for (let i = 0; i < want; i++) {
      const f = frames[Math.round((i * (frames.length - 1)) / Math.max(1, want - 1))];
      if (f && !pick.includes(f)) pick.push(f);
    }
  }
  return {
    id: v.id,
    title: v.title,
    lengthMin: v.lengthMin || '',
    thumb: v.thumb || pick[0] || '',
    thumbs: pick,
    embedUrl: v.embedUrl || '',
    mixGroup: v.mixGroup || 'all',
  };
}

async function buildEpornerMix() {
  const plan = [
    ['cuckold', 'cuckold'],
    ['hotwife', 'cuckold'],
    ['bdsm', 'bdsm'],
    ['hardcore', 'hardcore'],
    ['all', 'all'],
    ['wifesharing', 'cuckold'],
    ['femdom', 'bdsm'],
    ['milf', 'all'],
    ['gay', 'gay'],
    ['rough', 'hardcore'],
    ['latina', 'all'],
    ['gay-bdsm', 'gay'],
  ];
  const results = await Promise.all(
    plan.map(async ([cat, group]) => {
      try {
        const data = await searchEpornerVideos({ cat, page: 1, perPage: 30 });
        return (data.videos || []).map((v) => ({ ...v, mixGroup: group }));
      } catch {
        return [];
      }
    })
  );
  const seen = new Set();
  const videos = [];
  for (let i = 0; i < 30; i++) {
    for (const list of results) {
      const v = list[i];
      if (!v || seen.has(v.id)) continue;
      if (/lesb/i.test(v.title + ' ' + v.keywords)) continue;
      seen.add(v.id);
      videos.push(slimMixVideo(v));
    }
  }
  return { ok: true, count: videos.length, videos };
}

function refreshEpornerMix() {
  if (mixInflight) return mixInflight;
  mixInflight = buildEpornerMix()
    .then(async (data) => {
      if (data.videos.length > 0) {
        mixCache = { fetchedAt: Date.now(), data };
        try {
          await fs.writeFile(MIX_DISK_FILE, JSON.stringify(mixCache));
        } catch {
          // Plattencache ist optional
        }
      }
      return mixCache ? mixCache.data : data;
    })
    .finally(() => {
      mixInflight = null;
    });
  return mixInflight;
}

async function loadMixFromDisk() {
  try {
    const raw = JSON.parse(await fs.readFile(MIX_DISK_FILE, 'utf8'));
    if (raw && raw.data && Array.isArray(raw.data.videos) && raw.data.videos.length > 0) {
      mixCache = { fetchedAt: Number(raw.fetchedAt) || 0, data: raw.data };
    }
  } catch {
    // kein Plattencache vorhanden
  }
}

export async function getEpornerMix() {
  if (mixCache) {
    if (Date.now() - mixCache.fetchedAt >= MIX_CACHE_TTL_MS) {
      refreshEpornerMix().catch(() => {});
    }
    return mixCache.data;
  }
  return refreshEpornerMix();
}

export async function prewarmEpornerMix() {
  await loadMixFromDisk();
  try {
    await refreshEpornerMix();
  } catch (err) {
    console.error('Mix prewarm failed:', err?.message || err);
  }
  // Regelmaessig im Hintergrund auffrischen
  const timer = setInterval(() => {
    refreshEpornerMix().catch(() => {});
  }, MIX_CACHE_TTL_MS);
  if (typeof timer.unref === 'function') timer.unref();
}
