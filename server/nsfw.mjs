// Eporner API v2 backend proxy with strict consenting-adults-only filter and TTL cache

const EPORNER_SEARCH_URL = 'https://www.eporner.com/api/v2/video/search/';
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 100;
const PAGE_LIMIT = 24;

const nsfwCache = new Map();

export const ALLOWED_NSFW_CATEGORIES = new Set(['4k', 'ai', '3d', 'popular', 'newest']);

const BLOCKED_TERMS = [
  'teen', 'teens', 'teenager', 'teenagers', '18yo', '19yo', '18 year', '19 year',
  'barely', 'young', 'younger', 'youth', 'youths',
  'school', 'schoolgirl', 'schoolgirls', 'highschool', 'high school',
  'student', 'students', 'college', 'colleges', 'dorm', 'cheerleader', 'cheerleaders', 'babysitter', 'babysitters',
  'step', 'stepmom', 'stepmoms', 'stepdad', 'stepdads', 'stepsis', 'stepbro',
  'stepsister', 'stepsisters', 'stepbrother', 'stepbrothers', 'stepdaughter', 'stepson',
  'incest', 'taboo', 'family', 'families', 'daughter', 'daughters', 'son', 'sons',
  'sister', 'sisters', 'brother', 'brothers', 'mom', 'moms', 'mommy', 'mother', 'mothers',
  'dad', 'dads', 'daddy', 'father', 'fathers', 'aunt', 'aunts', 'uncle', 'uncles', 'cousin', 'cousins',
  'lolita', 'loli', 'shota', 'underage', 'minor', 'minors', 'child', 'children', 'kid', 'kids', 'jailbait',
  'forced', 'rape', 'raped', 'noncon', 'non-con', 'sleep', 'sleeping', 'asleep',
  'drunk', 'drugged', 'drugging', 'unconscious', 'petite teen', 'virgin', 'virgins', 'innocent',
];

const SUBSTRING_BLOCKED = [
  'lolita', 'loli', 'shota', 'underage', 'jailbait', 'highschool', 'schoolgirl',
  'stepmom', 'stepdad', 'stepsis', 'stepbro', 'stepsister', 'stepbrother',
  'stepdaughter', 'stepson', 'incest', 'noncon', 'non-con', '18yo', '19yo',
  'babysitter', 'cheerleader', 'petite teen', '18 year', '19 year', 'high school',
];

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const BLOCKED_REGEX = new RegExp(
  '(?:\\b(?:' +
    BLOCKED_TERMS.map(escapeRegex).join('|') +
    ')\\b|(?:' +
    SUBSTRING_BLOCKED.map(escapeRegex).join('|') +
    '))',
  'i'
);

export function containsBlockedTerm(text) {
  if (!text || typeof text !== 'string') return false;
  return BLOCKED_REGEX.test(text);
}

export function isCleanAdultVideo(video) {
  if (!video || typeof video !== 'object') return false;
  const hay = [
    typeof video.title === 'string' ? video.title : '',
    typeof video.keywords === 'string' ? video.keywords : '',
    ...(Array.isArray(video.categories) ? video.categories : []),
  ].join(' ');
  return !containsBlockedTerm(hay);
}

function getCategoryParams(category, q) {
  if (q) {
    return { query: q, order: 'most-popular', lq: '0' };
  }
  switch (category) {
    case 'ai':
      return { query: 'ai generated', order: 'most-popular', lq: '0' };
    case '3d':
      return { query: '3d hentai', order: 'most-popular', lq: '0' };
    case 'popular':
      return { query: 'all', order: 'top-monthly', lq: '0' };
    case 'newest':
      return { query: 'all', order: 'latest', lq: '0' };
    case '4k':
    default:
      return { query: '4k', order: 'top-weekly', lq: '0' };
  }
}

function normalizeVideo(video, category) {
  const id = String(video.id || '').trim();
  const title = String(video.title || 'Ohne Titel').trim();
  const lengthSec = Number.isFinite(Number(video.length_sec)) ? Math.max(0, Math.round(Number(video.length_sec))) : 0;
  const duration = typeof video.length_min === 'string' && video.length_min.trim()
    ? video.length_min.trim()
    : formatDuration(lengthSec);
  const views = Number.isFinite(Number(video.views)) ? Math.max(0, Math.round(Number(video.views))) : 0;
  const rate = typeof video.rate === 'string' ? video.rate.trim() : String(video.rate ?? '');
  const added = typeof video.added === 'string' ? video.added.trim() : '';

  const thumbs = Array.isArray(video.thumbs)
    ? video.thumbs
        .map((t) => (t && typeof t.src === 'string' ? t.src.trim() : ''))
        .filter((u) => /^https?:\/\//i.test(u))
    : [];
  const defaultThumb =
    video.default_thumb && typeof video.default_thumb.src === 'string' && /^https?:\/\//i.test(video.default_thumb.src)
      ? video.default_thumb.src.trim()
      : thumbs[0] || '';

  const rawKeywords = typeof video.keywords === 'string'
    ? video.keywords.split(',').map((k) => k.trim()).filter(Boolean)
    : [];
  const keywords = rawKeywords.slice(0, 12);

  const is4k =
    category === '4k' ||
    /\b(4k|2160p|uhd)\b/i.test(title) ||
    rawKeywords.some((k) => /\b(4k|2160p|uhd)\b/i.test(k));

  const embedUrl = `https://www.eporner.com/embed/${encodeURIComponent(id)}/`;
  const sourceUrl =
    typeof video.url === 'string' && /^https?:\/\//i.test(video.url)
      ? video.url.trim()
      : `https://www.eporner.com/video-${encodeURIComponent(id)}/`;

  return {
    id,
    title,
    duration,
    lengthSec,
    views,
    rate,
    added,
    thumbnail: defaultThumb,
    thumbnails: thumbs.slice(0, 8),
    embedUrl,
    sourceUrl,
    keywords,
    is4k,
  };
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function getCache(key) {
  const entry = nsfwCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    nsfwCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key, data) {
  if (nsfwCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = nsfwCache.keys().next().value;
    if (oldestKey !== undefined) nsfwCache.delete(oldestKey);
  }
  nsfwCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

export async function fetchNsfwVideos({ category: rawCat = '4k', q: rawQ = '', page: rawPage = 1 } = {}) {
  const category = ALLOWED_NSFW_CATEGORIES.has(String(rawCat).toLowerCase())
    ? String(rawCat).toLowerCase()
    : '4k';
  const q = typeof rawQ === 'string' ? rawQ.trim().slice(0, 100) : '';
  const page = Math.max(1, Math.min(100, Number.parseInt(String(rawPage), 10) || 1));

  // Strict search-query level rejection
  if (q && containsBlockedTerm(q)) {
    return {
      items: [],
      page,
      hasMore: false,
      totalFiltered: 0,
      category,
    };
  }

  const cacheKey = `${category}|${q.toLowerCase()}|${page}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const { query, order, lq } = getCategoryParams(category, q);
  const params = new URLSearchParams({
    format: 'json',
    thumbsize: 'big',
    per_page: '50',
    page: String(page),
    query,
    order,
    lq,
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await fetch(`${EPORNER_SEARCH_URL}?${params.toString()}`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'KinoFlow/15 (https://ki-film-scout-player.onrender.com)',
        Accept: 'application/json',
      },
    });
    if (!resp.ok) {
      throw new Error(`Eporner API HTTP ${resp.status}`);
    }
    const json = await resp.json();
    const rawVideos = Array.isArray(json?.videos) ? json.videos : [];
    const seenIds = new Set();
    const cleanItems = [];

    for (const v of rawVideos) {
      if (!v || !v.id || seenIds.has(v.id)) continue;
      if (!isCleanAdultVideo(v)) continue;
      const item = normalizeVideo(v, category);
      if (!item.id || !item.thumbnail) continue;
      seenIds.add(item.id);
      cleanItems.push(item);
      if (cleanItems.length >= PAGE_LIMIT) break;
    }

    const totalPages = Number(json?.total_pages) || 0;
    const hasMore = totalPages > page && rawVideos.length > 0;

    const result = {
      items: cleanItems,
      page,
      hasMore,
      totalFiltered: cleanItems.length,
      category,
    };

    setCache(cacheKey, result);
    return result;
  } finally {
    clearTimeout(timeout);
  }
}
