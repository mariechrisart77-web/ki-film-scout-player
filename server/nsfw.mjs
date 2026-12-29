import { Readable } from 'node:stream';

const EPORNER_API_BASE = 'https://www.eporner.com/api/v2/video/search/';
const UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const RESOLVE_CACHE_TTL_MS = 20 * 60 * 1000;

const searchCache = new Map();
const resolveCache = new Map();

export const EPORNER_CATEGORIES = [
  { id: 'all', label: 'Top Woche', query: 'all', order: 'top-weekly' },
  { id: 'hd', label: 'HD 1080p', query: '1080p', order: 'top-weekly' },
  { id: 'milf', label: 'MILF', query: 'milf', order: 'top-weekly' },
  { id: 'fetish', label: 'Fetish & BDSM', query: 'bdsm fetish', order: 'top-weekly' },
  { id: 'latina', label: 'Latina', query: 'latina', order: 'top-weekly' },
  { id: 'lesbian', label: 'Lesbian', query: 'lesbian', order: 'top-weekly' },
  { id: 'threesome', label: 'Threesome', query: 'threesome', order: 'top-weekly' },
  { id: 'pov', label: 'POV', query: 'pov', order: 'top-weekly' },
  { id: 'anal', label: 'Anal', query: 'anal', order: 'top-weekly' },
  { id: 'amateur', label: 'Amateur', query: 'amateur', order: 'top-weekly' },
  { id: 'german', label: 'Deutsch', query: 'german', order: 'top-weekly' },
  { id: 'spanish', label: 'Spanisch', query: 'spanish', order: 'top-weekly' },
];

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
  };
}

export async function searchEpornerVideos({
  query = 'all',
  order = 'top-weekly',
  page = 1,
  perPage = 24,
} = {}) {
  const cleanQuery = String(query || 'all').trim().slice(0, 120) || 'all';
  const cleanOrder = ALLOWED_ORDERS.has(order) ? order : 'top-weekly';
  const cleanPage = Math.max(1, Math.min(50, Number(page) || 1));
  const cleanPerPage = Math.max(6, Math.min(40, Number(perPage) || 24));

  const cacheKey = `${cleanQuery}|${cleanOrder}|${cleanPage}|${cleanPerPage}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < SEARCH_CACHE_TTL_MS) {
    return cached.data;
  }

  const params = new URLSearchParams({
    query: cleanQuery,
    per_page: String(cleanPerPage),
    page: String(cleanPage),
    thumbsize: 'big',
    order: cleanOrder,
    gay: '0',
    lq: '1',
    format: 'json',
  });

  const resp = await fetch(`${EPORNER_API_BASE}?${params.toString()}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!resp.ok) {
    throw new Error(`Eporner API HTTP ${resp.status}`);
  }
  const json = await resp.json();
  const videos = (Array.isArray(json.videos) ? json.videos : [])
    .map(normalizeVideo)
    .filter(Boolean);

  const payload = {
    ok: true,
    query: cleanQuery,
    order: cleanOrder,
    page: cleanPage,
    perPage: cleanPerPage,
    totalCount: Number(json.total_count) || videos.length,
    totalPages: Number(json.total_pages) || 1,
    videos,
  };

  searchCache.set(cacheKey, { fetchedAt: Date.now(), data: payload });
  if (searchCache.size > 80) {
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
