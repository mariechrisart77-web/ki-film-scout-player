import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const FILMS_PATH = path.join(DATA_DIR, 'films.json');
const QUEUE_PATH = path.join(DATA_DIR, 'queue.json');
const SEEN_PATH = path.join(DATA_DIR, 'seen.json');
const FEEDBACK_PATH = path.join(DATA_DIR, 'feedback.json');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const ALLOWED_RATINGS = new Set([
  '🔥 Wie Planet 9',
  '👍 Gefällt mir',
  '👎 Nicht mein Fall',
]);

const WEBHOOK_COOLDOWN_MS = 60_000;
let lastWebhookTriggerAt = 0;

const app = express();
app.use(express.json({ limit: '64kb' }));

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

app.get('/healthz', (_req, res) => {
  res.json({
    ok: true,
    service: 'ki-film-scout-player',
    notionConfigured: Boolean(process.env.NOTION_API_KEY && process.env.NOTION_FEEDBACK_DB_ID),
    refreshWebhookConfigured: Boolean(
      process.env.REFRESH_WEBHOOK_URL && process.env.REFRESH_WEBHOOK_SECRET
    ),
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

app.post('/api/refresh', async (req, res) => {
  try {
    const body = req.body ?? {};
    const watchedIds = Array.isArray(body.watchedIds)
      ? body.watchedIds.filter((x) => typeof x === 'string' && x.trim())
      : [];
    const watchedSet = new Set(watchedIds);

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

    await Promise.all([
      writeJsonFile(FILMS_PATH, nextFilms),
      writeJsonFile(QUEUE_PATH, nextQueue),
      writeJsonFile(SEEN_PATH, nextSeen),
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
    res.json(feedback);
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
    };

    await fs.mkdir(DATA_DIR, { recursive: true });
    const existing = await readJsonFile(FEEDBACK_PATH, []);
    existing.unshift(entry);
    await fs.writeFile(FEEDBACK_PATH, JSON.stringify(existing, null, 2) + '\n', 'utf8');

    const notionResult = await syncToNotion(entry);

    return res.status(200).json({
      ok: true,
      notionSynced: notionResult.synced,
      entry,
    });
  } catch (err) {
    console.error('Failed to save feedback:', err);
    return res.status(500).json({ ok: false, error: 'Feedback konnte nicht gespeichert werden.' });
  }
});

app.use(express.static(DIST_DIR, { maxAge: '1h' }));

app.get('*', (_req, res) => {
  res.sendFile(path.join(DIST_DIR, 'index.html'));
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`KI-Film-Scout Player running on http://0.0.0.0:${port}`);
});
