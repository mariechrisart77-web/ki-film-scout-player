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
const FEEDBACK_PATH = path.join(DATA_DIR, 'feedback.json');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const ALLOWED_RATINGS = new Set([
  '🔥 Wie Planet 9',
  '👍 Gefällt mir',
  '👎 Nicht mein Fall',
]);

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

app.get('/healthz', (_req, res) => {
  res.json({
    ok: true,
    service: 'ki-film-scout-player',
    notionConfigured: Boolean(process.env.NOTION_API_KEY && process.env.NOTION_FEEDBACK_DB_ID),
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
