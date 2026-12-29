import express from 'express';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDefaultAlerts,
  sanitizeAlerts,
  normalizeAlertText,
  getDmaxEpg,
  getLiveTvChannels,
  getLiveTvEpg,
  getLiveTvTonight,
  getSpanishRadioStations,
  scanLiveTvChannels,
  fetchExternalM3u,
  fetchPlutoMasterPlaylist,
  fetchPlutoVariantPlaylist,
  startPlutoDvr,
} from './liveTv.mjs';
import {
  EPORNER_CATEGORIES,
  searchEpornerVideos,
  resolveEpornerVideo,
  proxyEpornerStream,
  getEpornerMix,
  prewarmEpornerMix,
} from './nsfw.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const FILMS_PATH = path.join(DATA_DIR, 'films.json');
const QUEUE_PATH = path.join(DATA_DIR, 'queue.json');
const SEEN_PATH = path.join(DATA_DIR, 'seen.json');
const FEEDBACK_PATH = path.join(DATA_DIR, 'feedback.json');
const USER_STATE_PATH = path.join(DATA_DIR, 'user-state.json');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const ALLOWED_RATINGS = new Set([
  '🔥 Wie Planet 9',
  '👍 Gefällt mir',
  '👎 Nicht mein Fall',
]);

const ALLOWED_PIN_SCOPES = new Set(['off', 'adult', 'all']);
const PIN_REGEX = /^\d{4,8}$/;
const PIN_SESSION_SECRET =
  process.env.PIN_SESSION_SECRET?.trim() ||
  process.env.REFRESH_WEBHOOK_SECRET?.trim() ||
  crypto.randomBytes(32).toString('hex');

const WEBHOOK_COOLDOWN_MS = 60_000;
let lastWebhookTriggerAt = 0;
let userStateCache = null;

const app = express();
app.use(express.json({ limit: '128kb' }));

async function readJsonFile(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err && err.code === 'ENOENT') return fallback;
    throw err;
  }
}

async function writeJsonFile(filePath, data) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function uniqueStrings(arr) {
  if (!Array.isArray(arr)) return [];
  return Array.from(
    new Set(arr.filter((x) => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()))
  );
}


function sanitizeSources(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 80) : '';
    const url = typeof item.url === 'string' ? item.url.trim().slice(0, 500) : '';
    if (!name || !url) continue;
    if (!/^(https?:\/\/|tg:\/\/)/i.test(url)) continue;
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 64)
        : 'src-' + crypto.createHash('sha1').update(url).digest('hex').slice(0, 10);
    if (seen.has(id)) continue;
    seen.add(id);
    const note = typeof item.note === 'string' ? item.note.trim().slice(0, 160) : '';
    out.push({ id, name, url, ...(note ? { note } : {}) });
    if (out.length >= 60) break;
  }
  return out;
}


function sanitizePlaybackProgress(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const entries = [];
  for (const [key, val] of Object.entries(obj)) {
    const id = typeof key === 'string' ? key.trim().slice(0, 100) : '';
    if (!id || !val || typeof val !== 'object') continue;
    const positionSec = Number(val.positionSec);
    const durationSec = Number(val.durationSec);
    if (!Number.isFinite(positionSec) || positionSec < 0) continue;
    const cleanDur = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : 0;
    const cleanPos = Math.round(positionSec);
    const updatedAt =
      typeof val.updatedAt === 'string' && val.updatedAt.trim()
        ? val.updatedAt.trim().slice(0, 40)
        : new Date().toISOString();
    entries.push([id, { positionSec: cleanPos, durationSec: cleanDur, updatedAt }]);
  }
  entries.sort((a, b) => (b[1].updatedAt || '').localeCompare(a[1].updatedAt || ''));
  const out = {};
  for (const [id, rec] of entries.slice(0, 300)) {
    out[id] = rec;
  }
  return out;
}


function sanitizeAdultRatings(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 1000) break;
    if (typeof k === 'string' && k.trim() && (v === 'up' || v === 'down')) {
      out[k.trim().slice(0, 120)] = v;
      count++;
    }
  }
  return out;
}

function defaultUserState() {
  return {
    watchedIds: [],
    watchlistIds: [],
    skippedIds: [],
    sources: [],
    favoriteChannels: [],
    adultRatings: {},
    playbackProgress: {},
    alerts: createDefaultAlerts(),
    pinScope: 'off',
    pinSalt: '',
    pinHash: '',
    updatedAt: new Date().toISOString(),
  };
}

async function loadUserState() {
  if (userStateCache) return userStateCache;
  const raw = await readJsonFile(USER_STATE_PATH, null);
  const base = defaultUserState();
  if (raw && typeof raw === 'object') {
    base.watchedIds = uniqueStrings(raw.watchedIds);
    base.watchlistIds = uniqueStrings(raw.watchlistIds);
    base.skippedIds = uniqueStrings(raw.skippedIds);
    base.sources = sanitizeSources(raw.sources);
    base.favoriteChannels = uniqueStrings(raw.favoriteChannels);
    base.adultRatings = sanitizeAdultRatings(raw.adultRatings);
    base.playbackProgress = sanitizePlaybackProgress(raw.playbackProgress);
    base.pinScope = ALLOWED_PIN_SCOPES.has(raw.pinScope) ? raw.pinScope : 'off';
    base.pinSalt = typeof raw.pinSalt === 'string' ? raw.pinSalt : '';
    base.pinHash = typeof raw.pinHash === 'string' ? raw.pinHash : '';
    if (Array.isArray(raw.alerts)) {
      base.alerts = sanitizeAlerts(raw.alerts) ?? [];
    }
    base.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt;
  }
  userStateCache = base;
  return userStateCache;
}

async function saveUserState(state) {
  state.updatedAt = new Date().toISOString();
  userStateCache = state;
  await writeJsonFile(USER_STATE_PATH, state);
  return state;
}

function getEnvFallbackPin() {
  const envPin = process.env.PLAYER_PIN?.trim() || '';
  return PIN_REGEX.test(envPin) ? envPin : '';
}

function getEffectivePinConfig(state) {
  const hasStoredPin = Boolean(state.pinHash && state.pinSalt && state.pinScope !== 'off');
  if (hasStoredPin) {
    return {
      configured: true,
      scope: state.pinScope,
      source: 'state',
    };
  }
  const envPin = getEnvFallbackPin();
  if (envPin) {
    const envScope = ALLOWED_PIN_SCOPES.has(process.env.PLAYER_PIN_SCOPE)
      ? process.env.PLAYER_PIN_SCOPE
      : 'adult';
    return {
      configured: envScope !== 'off',
      scope: envScope,
      source: 'env',
    };
  }
  return {
    configured: false,
    scope: 'off',
    source: 'none',
  };
}

function hashPin(pin, salt) {
  return crypto.scryptSync(pin, salt, 32).toString('hex');
}

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPinAgainstState(pin, state) {
  if (typeof pin !== 'string' || !PIN_REGEX.test(pin.trim())) return false;
  const cleanPin = pin.trim();
  if (state.pinHash && state.pinSalt && state.pinScope !== 'off') {
    const candidate = hashPin(cleanPin, state.pinSalt);
    return timingSafeStringEqual(candidate, state.pinHash);
  }
  const envPin = getEnvFallbackPin();
  if (envPin) {
    return timingSafeStringEqual(cleanPin, envPin);
  }
  return false;
}

function createPinSessionToken() {
  const issuedAt = Date.now();
  const expiresAt = issuedAt + 12 * 60 * 60 * 1000; // 12 hours
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${issuedAt}.${expiresAt}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', PIN_SESSION_SECRET)
    .update(payload)
    .digest('hex');
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

function serializePublicState(state) {
  const pinCfg = getEffectivePinConfig(state);
  return {
    watchedIds: state.watchedIds,
    watchlistIds: state.watchlistIds,
    skippedIds: state.skippedIds || [],
    sources: Array.isArray(state.sources) ? state.sources : [],
    favoriteChannels: uniqueStrings(state.favoriteChannels),
    adultRatings: sanitizeAdultRatings(state.adultRatings),
    playbackProgress: sanitizePlaybackProgress(state.playbackProgress),
    pinConfigured: pinCfg.configured,
    pinScope: pinCfg.scope,
    updatedAt: state.updatedAt,
  };
}

async function syncToNotion(entry) {
  const apiKey = process.env.NOTION_API_KEY?.trim();
  const dbId = process.env.NOTION_FEEDBACK_DB_ID?.trim();
  if (!apiKey || !dbId) {
    return { synced: false, reason: 'missing_env' };
  }

  const payload = {
    parent: { database_id: dbId },
    properties: {
      Titel: {
        title: [{ text: { content: entry.title.slice(0, 200) } }],
      },
      URL: {
        url: entry.url,
      },
      Bewertung: {
        select: { name: entry.rating },
      },
      Notiz: {
        rich_text: entry.note
          ? [{ text: { content: entry.note.slice(0, 1900) } }]
          : [],
      },
      Genre: {
        select: { name: entry.genre || 'Sonstiges' },
      },
      Sprache: {
        rich_text: entry.language
          ? [{ text: { content: entry.language.slice(0, 200) } }]
          : [],
      },
      Datum: {
        date: { start: entry.date },
      },
    },
  };

  try {
    const res = await fetch('https://api.notion.com/v1/pages', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Notion-Version': '2022-06-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('Notion sync failed:', res.status, errText.slice(0, 300));
      return { synced: false, reason: `http_${res.status}` };
    }
    return { synced: true };
  } catch (err) {
    console.error('Notion sync error:', err instanceof Error ? err.message : err);
    return { synced: false, reason: 'network_error' };
  }
}

async function triggerRefreshWebhook(payloadObj) {
  const url = process.env.REFRESH_WEBHOOK_URL?.trim();
  const secret = process.env.REFRESH_WEBHOOK_SECRET?.trim();
  if (!url || !secret) {
    return { triggered: false, reason: 'missing_env' };
  }

  const now = Date.now();
  if (now - lastWebhookTriggerAt < WEBHOOK_COOLDOWN_MS) {
    return { triggered: false, reason: 'cooldown' };
  }

  const rawBody = JSON.stringify(payloadObj);
  const t = Math.floor(now / 1000);
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${t}.${rawBody}`)
    .digest('hex');

  try {
    lastWebhookTriggerAt = now;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Player-Signature': `t=${t},v1=${sig}`,
      },
      body: rawBody,
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      console.error('Refresh webhook failed:', res.status, txt.slice(0, 300));
      return { triggered: false, reason: `http_${res.status}` };
    }
    return { triggered: true };
  } catch (err) {
    console.error('Refresh webhook error:', err instanceof Error ? err.message : err);
    return { triggered: false, reason: 'network_error' };
  }
}

app.get('/healthz', async (_req, res) => {
  const state = await loadUserState().catch(() => defaultUserState());
  const pinCfg = getEffectivePinConfig(state);
  res.json({
    ok: true,
    service: 'ki-film-scout-player',
    notionConfigured: Boolean(process.env.NOTION_API_KEY && process.env.NOTION_FEEDBACK_DB_ID),
    notionDbConfigured: Boolean(process.env.NOTION_FEEDBACK_DB_ID),
    refreshWebhookConfigured: Boolean(
      process.env.REFRESH_WEBHOOK_URL && process.env.REFRESH_WEBHOOK_SECRET
    ),
    pinConfigured: pinCfg.configured,
    pinScope: pinCfg.scope,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/films', async (_req, res) => {
  try {
    const films = await readJsonFile(FILMS_PATH, []);
    res.setHeader('Cache-Control', 'no-cache');
    res.json(films);
  } catch (err) {
    console.error('Failed to read films.json:', err);
    res.status(500).json({ ok: false, error: 'Filme konnten nicht geladen werden.' });
  }
});

app.get('/api/state', async (_req, res) => {
  try {
    const state = await loadUserState();
    res.setHeader('Cache-Control', 'no-store');
    res.json(serializePublicState(state));
  } catch (err) {
    console.error('Failed to load user state:', err);
    res.status(500).json({ ok: false, error: 'Status konnte nicht geladen werden.' });
  }
});

app.post('/api/state/watched', async (req, res) => {
  try {
    const body = req.body ?? {};
    const state = await loadUserState();
    const set = new Set(state.watchedIds);

    if (Array.isArray(body.addIds)) {
      for (const id of uniqueStrings(body.addIds)) set.add(id);
    }
    if (Array.isArray(body.removeIds)) {
      for (const id of uniqueStrings(body.removeIds)) set.delete(id);
    }
    if (typeof body.filmId === 'string' && body.filmId.trim()) {
      const filmId = body.filmId.trim();
      if (body.watched === true) {
        set.add(filmId);
      } else if (body.watched === false) {
        set.delete(filmId);
      } else {
        return res.status(400).json({ ok: false, error: 'watched (boolean) erforderlich.' });
      }
    } else if (!Array.isArray(body.addIds) && !Array.isArray(body.removeIds)) {
      return res.status(400).json({ ok: false, error: 'filmId erforderlich.' });
    }

    state.watchedIds = Array.from(set);
    await saveUserState(state);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, watchedIds: state.watchedIds, updatedAt: state.updatedAt });
  } catch (err) {
    console.error('Failed to update watched state:', err);
    return res.status(500).json({ ok: false, error: 'Gesehen-Status konnte nicht gespeichert werden.' });
  }
});

app.post('/api/state/watchlist', async (req, res) => {
  try {
    const body = req.body ?? {};
    const state = await loadUserState();
    const set = new Set(state.watchlistIds);

    if (Array.isArray(body.addIds)) {
      for (const id of uniqueStrings(body.addIds)) set.add(id);
    }
    if (Array.isArray(body.removeIds)) {
      for (const id of uniqueStrings(body.removeIds)) set.delete(id);
    }
    if (typeof body.filmId === 'string' && body.filmId.trim()) {
      const filmId = body.filmId.trim();
      if (body.saved === true) {
        set.add(filmId);
      } else if (body.saved === false) {
        set.delete(filmId);
      } else {
        return res.status(400).json({ ok: false, error: 'saved (boolean) erforderlich.' });
      }
    } else if (!Array.isArray(body.addIds) && !Array.isArray(body.removeIds)) {
      return res.status(400).json({ ok: false, error: 'filmId erforderlich.' });
    }

    state.watchlistIds = Array.from(set);
    await saveUserState(state);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, watchlistIds: state.watchlistIds, updatedAt: state.updatedAt });
  } catch (err) {
    console.error('Failed to update watchlist state:', err);
    return res.status(500).json({ ok: false, error: 'Merkliste konnte nicht gespeichert werden.' });
  }
});


app.post('/api/state/skipped', async (req, res) => {
  try {
    const body = req.body ?? {};
    const state = await loadUserState();
    const set = new Set(state.skippedIds || []);

    if (body.reset === true) {
      set.clear();
    } else {
      if (Array.isArray(body.addIds)) {
        for (const id of uniqueStrings(body.addIds)) set.add(id);
      }
      if (Array.isArray(body.removeIds)) {
        for (const id of uniqueStrings(body.removeIds)) set.delete(id);
      }
      if (typeof body.itemId === 'string' && body.itemId.trim()) {
        const itemId = body.itemId.trim();
        if (body.skipped === true) {
          set.add(itemId);
        } else if (body.skipped === false) {
          set.delete(itemId);
        } else {
          return res.status(400).json({ ok: false, error: 'skipped (boolean) erforderlich.' });
        }
      } else if (!Array.isArray(body.addIds) && !Array.isArray(body.removeIds)) {
        return res.status(400).json({ ok: false, error: 'itemId oder reset erforderlich.' });
      }
    }

    state.skippedIds = Array.from(set).slice(0, 500);
    await saveUserState(state);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, skippedIds: state.skippedIds, updatedAt: state.updatedAt });
  } catch (err) {
    console.error('Failed to update skipped state:', err);
    return res.status(500).json({ ok: false, error: 'Übersprungene Liste konnte nicht gespeichert werden.' });
  }
});

app.post('/api/pin/configure', async (req, res) => {
  try {
    const body = req.body ?? {};
    const scope = typeof body.scope === 'string' ? body.scope.trim() : '';
    const currentPin = typeof body.currentPin === 'string' ? body.currentPin.trim() : '';
    const newPin = typeof body.newPin === 'string' ? body.newPin.trim() : '';

    if (!ALLOWED_PIN_SCOPES.has(scope)) {
      return res.status(400).json({ ok: false, error: 'Ungültiger Schutz-Modus.' });
    }

    const state = await loadUserState();
    const currentCfg = getEffectivePinConfig(state);

    if (currentCfg.configured) {
      if (!verifyPinAgainstState(currentPin, state)) {
        return res.status(403).json({ ok: false, error: 'Aktuelle PIN ist nicht korrekt.' });
      }
    }

    if (scope === 'off') {
      state.pinScope = 'off';
      state.pinSalt = '';
      state.pinHash = '';
      await saveUserState(state);
      return res.json({
        ok: true,
        ...serializePublicState(state),
      });
    }

    if (newPin) {
      if (!PIN_REGEX.test(newPin)) {
        return res.status(400).json({
          ok: false,
          error: 'Die PIN muss aus 4 bis 8 Ziffern bestehen.',
        });
      }
      const salt = crypto.randomBytes(16).toString('hex');
      state.pinSalt = salt;
      state.pinHash = hashPin(newPin, salt);
      state.pinScope = scope;
    } else if (state.pinHash && state.pinSalt) {
      state.pinScope = scope;
    } else if (getEnvFallbackPin()) {
      const salt = crypto.randomBytes(16).toString('hex');
      state.pinSalt = salt;
      state.pinHash = hashPin(getEnvFallbackPin(), salt);
      state.pinScope = scope;
    } else {
      return res.status(400).json({
        ok: false,
        error: 'Bitte eine neue PIN (4 bis 8 Ziffern) eingeben.',
      });
    }

    await saveUserState(state);
    const session = createPinSessionToken();
    return res.json({
      ok: true,
      ...serializePublicState(state),
      token: session.token,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    console.error('Failed to configure PIN:', err);
    return res.status(500).json({ ok: false, error: 'PIN konnte nicht gespeichert werden.' });
  }
});

app.post('/api/pin/verify', async (req, res) => {
  try {
    const body = req.body ?? {};
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
    const state = await loadUserState();
    const cfg = getEffectivePinConfig(state);

    if (!cfg.configured) {
      const session = createPinSessionToken();
      return res.json({ ok: true, valid: true, token: session.token, expiresAt: session.expiresAt });
    }

    if (!verifyPinAgainstState(pin, state)) {
      return res.status(401).json({ ok: false, valid: false, error: 'Falsche PIN.' });
    }

    const session = createPinSessionToken();
    return res.json({
      ok: true,
      valid: true,
      token: session.token,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    console.error('Failed to verify PIN:', err);
    return res.status(500).json({ ok: false, valid: false, error: 'PIN-Prüfung fehlgeschlagen.' });
  }
});

app.post('/api/refresh', async (req, res) => {
  try {
    const body = req.body ?? {};
    const userState = await loadUserState();
    const bodyWatchedIds = uniqueStrings(body.watchedIds);
    const watchedSet = new Set([...userState.watchedIds, ...bodyWatchedIds]);
    const watchedIds = Array.from(watchedSet);

    const [films, queue, seen] = await Promise.all([
      readJsonFile(FILMS_PATH, []),
      readJsonFile(QUEUE_PATH, []),
      readJsonFile(SEEN_PATH, []),
    ]);

    const currentFilms = Array.isArray(films) ? films : [];
    const currentQueue = Array.isArray(queue) ? queue : [];
    const currentSeen = Array.isArray(seen) ? seen : [];

    // 1. Determine which films to remove: watched ones in catalog, or oldest 3-4 films
    let toRemove = currentFilms.filter((f) => watchedSet.has(f.id));
    if (toRemove.length === 0 && currentFilms.length > 0) {
      const dropCount = currentFilms.length > 6 ? 4 : Math.min(3, currentFilms.length);
      toRemove = currentFilms.slice(0, dropCount);
    }

    const removedIdSet = new Set(toRemove.map((f) => f.id));
    const remainingFilms = currentFilms.filter((f) => !removedIdSet.has(f.id));

    // 2. Append removed films to seen.json (deduplicated)
    const nowIso = new Date().toISOString();
    const seenKeys = new Set(
      currentSeen.flatMap((s) => [s.id, s.videoId, s.url].filter(Boolean))
    );
    const nextSeen = [...currentSeen];
    for (const f of toRemove) {
      const keys = [f.id, f.videoId, f.url].filter(Boolean);
      if (keys.some((k) => seenKeys.has(k))) continue;
      nextSeen.push({
        id: f.id,
        videoId: f.videoId || '',
        url: f.url,
        title: f.title,
        seenAt: nowIso,
      });
      for (const k of keys) seenKeys.add(k);
    }

    // 3. Pull up to max(toRemove.length, 4) fresh films from queue.json
    const activeKeys = new Set(
      remainingFilms.flatMap((f) => [f.id, f.videoId, f.url].filter(Boolean))
    );
    const pullTarget = Math.max(toRemove.length, 4);
    const pulled = [];
    const nextQueue = [];

    for (const qf of currentQueue) {
      const keys = [qf.id, qf.videoId, qf.url].filter(Boolean);
      const alreadyPresent = keys.some((k) => activeKeys.has(k) || seenKeys.has(k));
      if (alreadyPresent) continue;
      if (pulled.length < pullTarget) {
        pulled.push(qf);
        for (const k of keys) activeKeys.add(k);
      } else {
        nextQueue.push(qf);
      }
    }

    const nextFilms = [...pulled, ...remainingFilms];

    // Clean removed films from server watchedIds as well
    userState.watchedIds = userState.watchedIds.filter((id) => !removedIdSet.has(id));

    await Promise.all([
      writeJsonFile(FILMS_PATH, nextFilms),
      writeJsonFile(QUEUE_PATH, nextQueue),
      writeJsonFile(SEEN_PATH, nextSeen),
      saveUserState(userState),
    ]);

    // 4. Trigger signed Grok Bot webhook (with 60s cooldown)
    const webhookRes = await triggerRefreshWebhook({
      event: 'player_refresh',
      watchedIds,
      removedIds: [...removedIdSet],
      remainingQueue: nextQueue.length,
      timestamp: nowIso,
    });

    res.setHeader('Cache-Control', 'no-cache');
    return res.status(200).json({
      ok: true,
      removedCount: toRemove.length,
      removedIds: [...removedIdSet],
      addedFromQueueCount: pulled.length,
      remainingQueue: nextQueue.length,
      webhookTriggered: webhookRes.triggered,
      webhookReason: webhookRes.reason ?? null,
      films: nextFilms,
    });
  } catch (err) {
    console.error('Failed to refresh films:', err);
    return res.status(500).json({ ok: false, error: 'Aktualisierung fehlgeschlagen.' });
  }
});

app.get('/api/feedback', async (_req, res) => {
  try {
    const feedback = await readJsonFile(FEEDBACK_PATH, []);
    res.setHeader('Cache-Control', 'no-cache');
    res.json(Array.isArray(feedback) ? feedback : []);
  } catch (err) {
    console.error('Failed to read feedback.json:', err);
    res.status(500).json({ ok: false, error: 'Feedback konnte nicht geladen werden.' });
  }
});

app.post('/api/feedback', async (req, res) => {
  try {
    const body = req.body ?? {};
    const filmId = typeof body.filmId === 'string' ? body.filmId.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    const rating = typeof body.rating === 'string' ? body.rating.trim() : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';
    const genre = typeof body.genre === 'string' && body.genre.trim() ? body.genre.trim() : 'Sonstiges';
    const language = typeof body.language === 'string' ? body.language.trim() : '';

    if (!filmId || !title || !url || !ALLOWED_RATINGS.has(rating)) {
      return res.status(400).json({
        ok: false,
        error: 'Ungültige Feedback-Daten (filmId, title, url und gültige Bewertung erforderlich).',
      });
    }

    const now = new Date();
    const entry = {
      id: crypto.randomUUID(),
      filmId,
      title,
      url,
      rating,
      note,
      genre,
      language,
      date: now.toISOString().slice(0, 10),
      createdAt: now.toISOString(),
      notionSynced: false,
    };

    const notionResult = await syncToNotion(entry);
    entry.notionSynced = notionResult.synced;

    await fs.mkdir(DATA_DIR, { recursive: true });
    const existing = await readJsonFile(FEEDBACK_PATH, []);
    const list = Array.isArray(existing) ? existing : [];
    list.unshift(entry);
    await fs.writeFile(FEEDBACK_PATH, JSON.stringify(list, null, 2) + '\n', 'utf8');

    return res.status(200).json({
      ok: true,
      notionSynced: notionResult.synced,
      notionReason: notionResult.reason ?? null,
      entry,
    });
  } catch (err) {
    console.error('Failed to save feedback:', err);
    return res.status(500).json({ ok: false, error: 'Feedback konnte nicht gespeichert werden.' });
  }
});

function formatAlertsPayload(state) {
  const alerts = Array.isArray(state.alerts) ? state.alerts : [];
  return {
    alerts,
    activeKeywords: alerts.filter((a) => a.enabled).map((a) => a.keyword),
    updatedAt: state.updatedAt,
  };
}

app.get('/api/alerts', async (_req, res) => {
  try {
    const state = await loadUserState();
    res.setHeader('Cache-Control', 'no-cache');
    res.json(formatAlertsPayload(state));
  } catch (err) {
    console.error('Failed to read alerts:', err);
    res.status(500).json({ ok: false, error: 'Benachrichtigungen konnten nicht geladen werden.' });
  }
});

app.post('/api/alerts', async (req, res) => {
  try {
    const body = req.body ?? {};
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    const state = await loadUserState();
    if (!Array.isArray(state.alerts)) {
      state.alerts = createDefaultAlerts();
    }

    if (action === 'add') {
      const keyword = typeof body.keyword === 'string' ? body.keyword.trim().slice(0, 80) : '';
      if (!keyword) {
        return res.status(400).json({ ok: false, error: 'Bitte einen Sendungsnamen oder Suchbegriff angeben.' });
      }
      const channel = body.channel === 'Alle Sender' ? 'Alle Sender' : 'DMAX España';
      const norm = normalizeAlertText(keyword);
      const existing = state.alerts.find(
        (a) => normalizeAlertText(a.keyword) === norm && a.channel === channel
      );
      if (existing) {
        existing.enabled = true;
      } else {
        const slug = norm.replace(/\s+/g, '-').slice(0, 36) || 'sendung';
        state.alerts.push({
          id: `alert-${slug}-${crypto.randomBytes(3).toString('hex')}`,
          keyword,
          channel,
          enabled: true,
          createdAt: new Date().toISOString(),
        });
      }
      await saveUserState(state);
      return res.json({ ok: true, ...formatAlertsPayload(state) });
    }

    if (action === 'toggle') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      const target = state.alerts.find((a) => a.id === id);
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Benachrichtigung nicht gefunden.' });
      }
      target.enabled = typeof body.enabled === 'boolean' ? body.enabled : !target.enabled;
      await saveUserState(state);
      return res.json({ ok: true, ...formatAlertsPayload(state) });
    }

    if (action === 'remove') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      const before = state.alerts.length;
      state.alerts = state.alerts.filter((a) => a.id !== id);
      if (state.alerts.length === before) {
        return res.status(404).json({ ok: false, error: 'Benachrichtigung nicht gefunden.' });
      }
      await saveUserState(state);
      return res.json({ ok: true, ...formatAlertsPayload(state) });
    }

    if (action === 'reset-defaults') {
      state.alerts = createDefaultAlerts();
      await saveUserState(state);
      return res.json({ ok: true, ...formatAlertsPayload(state) });
    }

    if (action === 'sync' && Array.isArray(body.alerts)) {
      const sanitized = sanitizeAlerts(body.alerts);
      if (sanitized !== null) {
        state.alerts = sanitized;
        await saveUserState(state);
      }
      return res.json({ ok: true, ...formatAlertsPayload(state) });
    }

    return res.status(400).json({
      ok: false,
      error: 'Unbekannte Aktion (add, toggle, remove, reset-defaults oder sync erwartet).',
    });
  } catch (err) {
    console.error('Failed to update alerts:', err);
    return res.status(500).json({ ok: false, error: 'Benachrichtigungen konnten nicht gespeichert werden.' });
  }
});

app.get('/api/live-tv/dmax-epg', async (_req, res) => {
  try {
    const state = await loadUserState();
    const alerts = Array.isArray(state.alerts) ? state.alerts : [];
    const epg = await getDmaxEpg(alerts);
    res.setHeader('Cache-Control', 'no-cache');
    res.json(epg);
  } catch (err) {
    console.error('Failed to load DMAX EPG:', err);
    res.json({
      ok: false,
      source: 'tdtchannels',
      timezone: 'Europe/Madrid',
      updatedAt: new Date().toISOString(),
      current: null,
      next: null,
      upcoming: [],
      matchedAlertsNow: [],
      fallbackUrl: 'https://tivify.tv/inicio',
      error: 'EPG konnte nicht geladen werden.',
    });
  }
});

app.get('/api/live-tv/epg', async (_req, res) => {
  try {
    const data = await getLiveTvEpg();
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(data);
  } catch (err) {
    console.error('Failed to load Live-TV EPG:', err);
    res.status(500).json({
      ok: false,
      updatedAt: new Date().toISOString(),
      count: 0,
      epg: {},
      error: 'Live-Programm konnte nicht geladen werden.',
    });
  }
});


app.get('/api/live-tv/tonight', async (req, res) => {
  try {
    const hours = Number(req.query?.hours) || 6;
    const payload = await getLiveTvTonight({ hours });
    res.setHeader('Cache-Control', 'no-cache');
    res.json(payload);
  } catch (err) {
    console.error('Failed to build tonight EPG:', err);
    res.status(500).json({
      ok: false,
      updatedAt: new Date().toISOString(),
      hours: 6,
      count: 0,
      items: [],
      error: 'Programmübersicht konnte nicht geladen werden.',
    });
  }
});

app.get('/api/live-tv/radio', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.json(getSpanishRadioStations());
});


const compressedPlaylists = new Map();

function sendPlutoPlaylist(req, res, body) {
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Accept-Encoding');
  const acceptsGzip = /(?:^|,)\s*gzip\s*(?:,|$)/i.test(String(req.headers['accept-encoding'] || ''));
  if (!acceptsGzip || Buffer.byteLength(body) < 1024) return res.send(body);
  let compressed = compressedPlaylists.get(body);
  if (!compressed) {
    compressed = zlib.gzipSync(body, { level: 3 });
    compressedPlaylists.set(body, compressed);
    while (compressedPlaylists.size > 80) {
      compressedPlaylists.delete(compressedPlaylists.keys().next().value);
    }
  }
  res.setHeader('Content-Encoding', 'gzip');
  return res.send(compressed);
}

app.get('/api/live-tv/pluto/:region/:channelId/master.m3u8', async (req, res) => {
  try {
    const { region, channelId } = req.params;
    const result = await fetchPlutoMasterPlaylist(region, channelId, { wall: req.query.wall === '1' });
    if (!result.ok) {
      return res.status(result.status || 502).type('text/plain').send(result.error || 'Pluto stream error');
    }
    return sendPlutoPlaylist(req, res, result.body);
  } catch (err) {
    console.error('Failed to proxy Pluto master playlist:', err);
    return res.status(502).type('text/plain').send('Pluto proxy error');
  }
});

app.get('/api/live-tv/pluto-playlist', async (req, res) => {
  try {
    const u = typeof req.query.u === 'string' ? req.query.u : '';
    const result = await fetchPlutoVariantPlaylist(u, typeof req.query.r === 'string' ? req.query.r : '', { wall: req.query.wall === '1' });
    if (!result.ok) {
      return res.status(result.status || 502).type('text/plain').send(result.error || 'Pluto variant error');
    }
    return sendPlutoPlaylist(req, res, result.body);
  } catch (err) {
    console.error('Failed to proxy Pluto variant playlist:', err);
    return res.status(502).type('text/plain').send('Pluto variant proxy error');
  }
});


const ALLOWED_HLS_PROXY_HOSTS = [
  '.amazonaws.com',
  '.cloudfront.net',
  '.streamlock.net',
  'live.adultiptv.net',
  'media.fastcdnnet.com',
  'cdn.adultiptv.net',
  '5f22d76e220e1.streamlock.net',
  '200.194.238.229',
  '.fastcdn.com',
  '.otteravision.com',
];

const HTTP_HLS_PROXY_HOSTS = new Set(['200.194.238.229']);

function isAllowedHlsProxyHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return ALLOWED_HLS_PROXY_HOSTS.some((rule) =>
    rule.startsWith('.') ? h.endsWith(rule) || h === rule.slice(1) : h === rule
  );
}

app.get('/api/live-tv/hls-proxy', async (req, res) => {
  try {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) return res.status(400).type('text/plain').send('Missing url');
    const parsed = new URL(rawUrl);
    // v26: Plain-HTTP nur fuer ausdruecklich freigegebene Hosts (z. B. Porn Classic)
    const httpAllowed = parsed.protocol === 'http:' && HTTP_HLS_PROXY_HOSTS.has(parsed.hostname.toLowerCase());
    if ((parsed.protocol !== 'https:' && !httpAllowed) || !isAllowedHlsProxyHost(parsed.hostname)) {
      return res.status(403).type('text/plain').send('Host not allowed');
    }
    const upstream = await fetch(parsed.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok) {
      return res.status(upstream.status).type('text/plain').send('Upstream HLS error');
    }
    const finalUrl = upstream.url || parsed.toString();
    const ct = upstream.headers.get('content-type') || '';
    const isPlaylist =
      finalUrl.includes('.m3u8') ||
      ct.includes('mpegurl') ||
      ct.includes('text/plain');

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');

    if (isPlaylist) {
      const text = await upstream.text();
      const rewritten = text
        .split('\n')
        .map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/g, (_m, uri) => {
              try {
                const abs = new URL(uri, finalUrl).toString();
                if (abs.includes('.m3u8') && isAllowedHlsProxyHost(new URL(abs).hostname)) {
                  return `URI="/api/live-tv/hls-proxy?url=${encodeURIComponent(abs)}"`;
                }
                return `URI="${abs}"`;
              } catch {
                return _m;
              }
            });
          }
          try {
            const abs = new URL(trimmed, finalUrl).toString();
            const absHost = new URL(abs).hostname;
            if (isAllowedHlsProxyHost(absHost)) {
              return `/api/live-tv/hls-proxy?url=${encodeURIComponent(abs)}`;
            }
            return abs;
          } catch {
            return line;
          }
        })
        .join('\n');
      return res.type('application/vnd.apple.mpegurl').send(rewritten);
    }

    // Binary segment passthrough
    res.setHeader('Content-Type', ct || 'video/mp2t');
    const buf = Buffer.from(await upstream.arrayBuffer());
    return res.send(buf);
  } catch (err) {
    console.error('HLS proxy error:', err?.message || err);
    return res.status(502).type('text/plain').send('HLS proxy error');
  }
});

let mixJsonCache = { data: null, json: '', gz: null };
app.get('/api/nsfw/mix', async (req, res) => {
  try {
    const data = await getEpornerMix();
    if (mixJsonCache.data !== data) {
      const json = JSON.stringify(data);
      mixJsonCache = { data, json, gz: zlib.gzipSync(json, { level: 6 }) };
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Vary', 'Accept-Encoding');
    const acceptsGzip = /(?:^|,)\s*gzip\s*(?:,|$)/i.test(String(req.headers['accept-encoding'] || ''));
    if (acceptsGzip && mixJsonCache.gz) {
      res.setHeader('Content-Encoding', 'gzip');
      return res.send(mixJsonCache.gz);
    }
    return res.send(mixJsonCache.json);
  } catch (err) {
    return res.status(502).json({ ok: false, error: err?.message || 'Mix fehlgeschlagen', videos: [] });
  }
});

app.get('/api/nsfw/categories', (_req, res) => {
  res.json({ ok: true, categories: EPORNER_CATEGORIES });
});

app.get('/api/nsfw/videos', async (req, res) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q : 'all';
    const order = typeof req.query.order === 'string' ? req.query.order : 'top-weekly';
    const page = Number(req.query.page) || 1;
    const perPage = Number(req.query.per_page) || 24;
    const cat = typeof req.query.cat === 'string' ? req.query.cat : '';
    const gay = typeof req.query.gay === 'string' ? req.query.gay : undefined;
    const data = await searchEpornerVideos({
      query,
      order: typeof req.query.order === 'string' ? req.query.order : '',
      page,
      perPage,
      cat,
      gay,
    });
    return res.json(data);
  } catch (err) {
    console.error('NSFW search error:', err?.message || err);
    return res.status(502).json({ ok: false, error: err?.message || 'Eporner Suche fehlgeschlagen', videos: [] });
  }
});

app.get('/api/nsfw/resolve/:id', async (req, res) => {
  try {
    const info = await resolveEpornerVideo(req.params.id, req.query.refresh === '1');
    return res.json({
      ok: true,
      id: info.id,
      directAvailable: info.directAvailable,
      availableQualities: info.availableQualities,
      defaultQuality: info.defaultQuality,
      duration: info.duration || 0,
      streamUrl: info.directAvailable
        ? `/api/nsfw/stream/${encodeURIComponent(info.id)}?q=${encodeURIComponent(info.defaultQuality || '720p')}`
        : null,
      embedUrl: info.embedUrl,
    });
  } catch (err) {
    console.error('NSFW resolve error:', err?.message || err);
    return res.status(502).json({
      ok: false,
      directAvailable: false,
      embedUrl: `https://www.eporner.com/embed/${encodeURIComponent(req.params.id)}/`,
      error: err?.message || 'Video-Auflösung fehlgeschlagen',
    });
  }
});

app.get('/api/nsfw/stream/:id', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    await proxyEpornerStream(req, res, req.params.id, q);
  } catch (err) {
    if (!res.headersSent) {
      console.error('NSFW stream error:', err?.message || err);
      res.status(502).end();
    }
  }
});

app.post('/api/state/adult-ratings', async (req, res) => {
  try {
    const body = req.body || {};
    const state = await loadUserState();
    const next = sanitizeAdultRatings(state.adultRatings);

    if (body.adultRatings && typeof body.adultRatings === 'object') {
      state.adultRatings = sanitizeAdultRatings(body.adultRatings);
    } else if (typeof body.itemId === 'string' && body.itemId.trim()) {
      const id = body.itemId.trim().slice(0, 120);
      if (body.rating === 'up' || body.rating === 'down') {
        next[id] = body.rating;
      } else {
        delete next[id];
      }
      state.adultRatings = sanitizeAdultRatings(next);
    } else {
      return res.status(400).json({ ok: false, error: 'itemId oder adultRatings erforderlich.' });
    }

    await saveUserState(state);
    return res.json({ ok: true, adultRatings: state.adultRatings, updatedAt: state.updatedAt });
  } catch (err) {
    console.error('Adult ratings update error:', err);
    return res.status(500).json({ ok: false, error: 'Bewertung konnte nicht gespeichert werden.' });
  }
});

app.get('/api/live-tv/channels', async (_req, res) => {
  try {
    const data = await getLiveTvChannels();
    res.setHeader('Cache-Control', 'no-cache');
    res.json(data);
  } catch (err) {
    console.error('Failed to load Live-TV channels:', err);
    res.status(500).json({
      ok: false,
      updatedAt: new Date().toISOString(),
      counts: { total: 0, ES: 0, DE: 0 },
      channels: [],
      error: 'Senderliste konnte nicht geladen werden.',
    });
  }
});


app.get('/api/live-tv/scan', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const data = await scanLiveTvChannels({ force });
    res.setHeader('Cache-Control', force ? 'no-store' : 'public, max-age=300');
    res.json(data);
  } catch (err) {
    console.error('Failed to scan Live-TV channels:', err);
    res.status(500).json({
      ok: false,
      scanned: 0,
      reachableCount: 0,
      totalAvailable: 0,
      counts: { ES: 0, DE: 0 },
      cached: false,
      scannedAt: new Date().toISOString(),
      channels: [],
      error: 'Sendersuchlauf fehlgeschlagen.',
    });
  }
});

app.post('/api/live-tv/fetch-m3u', async (req, res) => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const result = await fetchExternalM3u(url);
    if (!result.ok) {
      return res.status(result.status || 400).json({ ok: false, error: result.error });
    }
    return res.json({ ok: true, content: result.content });
  } catch (err) {
    console.error('M3U proxy error:', err);
    return res.status(500).json({ ok: false, error: 'Playlist konnte nicht abgerufen werden.' });
  }
});


app.post('/api/state/sources', async (req, res) => {
  try {
    const body = req.body ?? {};
    const state = await loadUserState();
    let nextSources = Array.isArray(state.sources) ? [...state.sources] : [];

    if (Array.isArray(body.sources)) {
      nextSources = sanitizeSources(body.sources);
    } else if (body.add && typeof body.add === 'object') {
      const added = sanitizeSources([body.add]);
      if (added.length === 0) {
        return res.status(400).json({ ok: false, error: 'Name und gültige URL (http/https/tg) erforderlich.' });
      }
      nextSources = sanitizeSources([added[0], ...nextSources.filter((s) => s.id !== added[0].id)]);
    } else if (typeof body.removeId === 'string' && body.removeId.trim()) {
      const rid = body.removeId.trim();
      nextSources = nextSources.filter((s) => s.id !== rid);
    } else {
      return res.status(400).json({ ok: false, error: 'sources, add oder removeId erforderlich.' });
    }

    state.sources = nextSources;
    await saveUserState(state);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, sources: state.sources, updatedAt: state.updatedAt });
  } catch (err) {
    console.error('Failed to update sources:', err);
    return res.status(500).json({ ok: false, error: 'Quellen konnten nicht gespeichert werden.' });
  }
});

// Lightweight YouTube captions proxy with 30-min in-memory cache
const CAPTIONS_CACHE = new Map();
const CAPTIONS_TTL_MS = 30 * 60 * 1000;
const YT_ID_REGEX = /^[a-zA-Z0-9_-]{6,20}$/;

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseJson3Captions(data) {
  if (!data || !Array.isArray(data.events)) return [];
  const cues = [];
  for (const ev of data.events) {
    if (!ev || !Array.isArray(ev.segs)) continue;
    const text = decodeXmlEntities(ev.segs.map((s) => s?.utf8 || '').join(''));
    if (!text) continue;
    const start = Math.max(0, Number(ev.tStartMs || 0) / 1000);
    const dur = Math.max(0.4, Number(ev.dDurationMs || 2500) / 1000);
    cues.push({ start: Number(start.toFixed(2)), end: Number((start + dur).toFixed(2)), text });
  }
  return cues;
}

async function fetchYoutubeCaptions(videoId, lang) {
  const cacheKey = `${videoId}:${lang}`;
  const cached = CAPTIONS_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < CAPTIONS_TTL_MS) {
    return cached.result;
  }

  const headers = {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    'Accept-Language': lang === 'es' ? 'es-ES,es;q=0.9,en;q=0.5' : 'de-DE,de;q=0.9,en;q=0.5',
  };

  let cues = [];
  const directUrls = [
    `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(videoId)}&lang=${encodeURIComponent(lang)}&fmt=json3`,
    `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(videoId)}&lang=${encodeURIComponent(lang)}&kind=asr&fmt=json3`,
  ];

  for (const url of directUrls) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(4000) });
      if (r.ok) {
        const text = await r.text();
        if (text && text.trim().startsWith('{')) {
          const parsed = parseJson3Captions(JSON.parse(text));
          if (parsed.length > 0) {
            cues = parsed;
            break;
          }
        }
      }
    } catch {
      // try next source
    }
  }

  // Fallback: inspect watch page captionTracks for signed timedtext baseUrl
  if (cues.length === 0) {
    try {
      const watchRes = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
        headers,
        signal: AbortSignal.timeout(4500),
      });
      if (watchRes.ok) {
        const html = await watchRes.text();
        const match = html.match(/"captionTracks":(\[.*?\])/);
        if (match) {
          const tracks = JSON.parse(match[1]);
          if (Array.isArray(tracks) && tracks.length > 0) {
            const exact = tracks.find((t) => typeof t?.languageCode === 'string' && t.languageCode.toLowerCase().startsWith(lang));
            const chosen = exact || tracks[0];
            if (chosen?.baseUrl) {
              let trackUrl = chosen.baseUrl.replace(/\\u0026/g, '&');
              if (!exact && chosen.isTranslatable) {
                trackUrl += `&tlang=${encodeURIComponent(lang)}`;
              }
              trackUrl += '&fmt=json3';
              const trRes = await fetch(trackUrl, { headers, signal: AbortSignal.timeout(4000) });
              if (trRes.ok) {
                const trText = await trRes.text();
                if (trText && trText.trim().startsWith('{')) {
                  cues = parseJson3Captions(JSON.parse(trText));
                }
              }
            }
          }
        }
      }
    } catch {
      // graceful fallback
    }
  }

  const result = { ok: true, videoId, lang, available: cues.length > 0, cues };
  if (CAPTIONS_CACHE.size >= 200) {
    const firstKey = CAPTIONS_CACHE.keys().next().value;
    if (firstKey) CAPTIONS_CACHE.delete(firstKey);
  }
  CAPTIONS_CACHE.set(cacheKey, { at: Date.now(), result });
  return result;
}


app.post('/api/state/favorites', async (req, res) => {
  try {
    const body = req.body ?? {};
    const state = await loadUserState();
    const set = new Set(uniqueStrings(state.favoriteChannels));

    if (Array.isArray(body.favoriteChannels)) {
      state.favoriteChannels = uniqueStrings(body.favoriteChannels).slice(0, 100);
    } else if (typeof body.channelId === 'string' && body.channelId.trim()) {
      const id = body.channelId.trim().slice(0, 100);
      const shouldFav = typeof body.favorite === 'boolean' ? body.favorite : !set.has(id);
      if (shouldFav) {
        set.add(id);
      } else {
        set.delete(id);
      }
      state.favoriteChannels = Array.from(set).slice(0, 100);
    } else {
      return res.status(400).json({ ok: false, error: 'channelId oder favoriteChannels erforderlich.' });
    }

    await saveUserState(state);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, favoriteChannels: state.favoriteChannels, updatedAt: state.updatedAt });
  } catch (err) {
    console.error('Failed to update favorite channels:', err);
    return res.status(500).json({ ok: false, error: 'Favoriten konnten nicht gespeichert werden.' });
  }
});

app.post('/api/state/progress', async (req, res) => {
  try {
    const body = req.body ?? {};
    const state = await loadUserState();
    const next = sanitizePlaybackProgress(state.playbackProgress);

    if (body.playbackProgress && typeof body.playbackProgress === 'object' && !Array.isArray(body.playbackProgress)) {
      const incoming = sanitizePlaybackProgress(body.playbackProgress);
      for (const [id, rec] of Object.entries(incoming)) {
        const prev = next[id];
        if (!prev || (rec.updatedAt || '') >= (prev.updatedAt || '')) {
          next[id] = rec;
        }
      }
    } else if (typeof body.removeId === 'string' && body.removeId.trim()) {
      delete next[body.removeId.trim()];
    } else if (typeof body.mediaId === 'string' && body.mediaId.trim()) {
      const id = body.mediaId.trim().slice(0, 100);
      const positionSec = Number(body.positionSec);
      const durationSec = Number(body.durationSec);
      if (!Number.isFinite(positionSec) || positionSec < 0) {
        return res.status(400).json({ ok: false, error: 'Ungültige positionSec.' });
      }
      const cleanDur = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : 0;
      const cleanPos = Math.round(positionSec);
      if (cleanPos < 5 || (cleanDur > 0 && cleanPos / cleanDur >= 0.94)) {
        delete next[id];
      } else {
        next[id] = {
          positionSec: cleanPos,
          durationSec: cleanDur,
          updatedAt: new Date().toISOString(),
        };
      }
    } else {
      return res.status(400).json({ ok: false, error: 'mediaId, removeId oder playbackProgress erforderlich.' });
    }

    state.playbackProgress = sanitizePlaybackProgress(next);
    await saveUserState(state);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, playbackProgress: state.playbackProgress, updatedAt: state.updatedAt });
  } catch (err) {
    console.error('Failed to update playback progress:', err);
    return res.status(500).json({ ok: false, error: 'Fortschritt konnte nicht gespeichert werden.' });
  }
});

app.get('/api/captions', async (req, res) => {
  const v = typeof req.query.v === 'string' ? req.query.v.trim() : '';
  const langRaw = typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : 'es';
  const lang = langRaw === 'de' ? 'de' : 'es';

  if (!YT_ID_REGEX.test(v)) {
    return res.status(400).json({ ok: false, available: false, cues: [], error: 'Ungültige YouTube-Video-ID.' });
  }
  try {
    const data = await fetchYoutubeCaptions(v, lang);
    res.setHeader('Cache-Control', 'public, max-age=1800');
    return res.json(data);
  } catch {
    return res.json({ ok: true, videoId: v, lang, available: false, cues: [] });
  }
});

const NO_CACHE_HEADER = 'no-cache, no-store, must-revalidate';

app.get('/sw.js', (_req, res) => {
  res.setHeader('Cache-Control', NO_CACHE_HEADER);
  res.setHeader('Pragma', 'no-cache');
  res.sendFile(path.join(DIST_DIR, 'sw.js'));
});

app.get('/manifest.webmanifest', (_req, res) => {
  res.setHeader('Cache-Control', NO_CACHE_HEADER);
  res.type('application/manifest+json');
  res.sendFile(path.join(DIST_DIR, 'manifest.webmanifest'));
});

app.get(['/', '/index.html'], (_req, res) => {
  res.setHeader('Cache-Control', NO_CACHE_HEADER);
  res.setHeader('Pragma', 'no-cache');
  res.sendFile(path.join(DIST_DIR, 'index.html'));
});

app.use('/assets', express.static(path.join(DIST_DIR, 'assets'), { maxAge: '1y', immutable: true }));
app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }));

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', NO_CACHE_HEADER);
  res.setHeader('Pragma', 'no-cache');
  res.sendFile(path.join(DIST_DIR, 'index.html'));
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`KinoFlow running on http://0.0.0.0:${port}`);
  startPlutoDvr();
  prewarmEpornerMix();
});
