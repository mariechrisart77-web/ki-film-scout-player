import crypto from 'node:crypto';
import net from 'node:net';
import { createPlutoBuffer, ingestPlutoPlaylist, parsePlutoPlaylist, renderPlutoBuffer } from './plutoDvr.mjs';

export const DEFAULT_PROGRAM_ALERTS = [
  { id: 'dmax-091-alerta-policia', keyword: '091: Alerta Policía', channel: 'DMAX España', enabled: true },
  { id: 'dmax-seprona', keyword: 'Seprona', channel: 'DMAX España', enabled: true },
  { id: 'dmax-control-fronteras', keyword: 'Control de Fronteras', channel: 'DMAX España', enabled: true },
  { id: 'dmax-control-carreteras', keyword: 'Control de Carreteras', channel: 'DMAX España', enabled: true },
  { id: 'dmax-061', keyword: '061', channel: 'DMAX España', enabled: true },
  { id: 'dmax-062', keyword: '062', channel: 'DMAX España', enabled: true },
  { id: 'dmax-policia-en-accion', keyword: 'Policía en acción', channel: 'DMAX España', enabled: true },
];

export function createDefaultAlerts() {
  const now = new Date().toISOString();
  return DEFAULT_PROGRAM_ALERTS.map((a) => ({
    ...a,
    createdAt: now,
  }));
}

export function normalizeAlertText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeAlerts(rawAlerts) {
  if (!Array.isArray(rawAlerts)) return null;
  const seen = new Set();
  const out = [];
  for (const item of rawAlerts) {
    if (!item || typeof item !== 'object') continue;
    const keyword = typeof item.keyword === 'string' ? item.keyword.trim().slice(0, 80) : '';
    if (!keyword) continue;
    const channel =
      item.channel === 'Alle Sender' ? 'Alle Sender' : 'DMAX España';
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim().slice(0, 80)
        : 'alert-' + normalizeAlertText(keyword).replace(/\s+/g, '-').slice(0, 40) + '-' + out.length;
    const key = normalizeAlertText(keyword) + '|' + channel;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id,
      keyword,
      channel,
      enabled: item.enabled !== false,
      createdAt:
        typeof item.createdAt === 'string' && item.createdAt
          ? item.createdAt
          : new Date().toISOString(),
    });
  }
  return out;
}

export function matchAlertForTitle(title, description, alerts) {
  const hayTitle = normalizeAlertText(title);
  const hayFull = normalizeAlertText(`${title || ''} ${description || ''}`);
  for (const alert of alerts || []) {
    if (!alert.enabled) continue;
    const kw = normalizeAlertText(alert.keyword);
    if (!kw) continue;
    if (/^\d{2,4}$/.test(kw)) {
      const re = new RegExp(`(?:^|\\s)${kw}(?:\\s|$)`);
      if (re.test(hayTitle) || re.test(hayFull)) {
        return alert;
      }
      continue;
    }
    if (hayTitle.includes(kw)) return alert;
    const stripped = kw.replace(/^\d+\s+/, '').trim();
    if (stripped.length >= 6 && hayTitle.includes(stripped)) return alert;
  }
  return null;
}

const madridTimeFmt = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Madrid',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const madridDateTimeFmt = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Madrid',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatMadridTime(ms) {
  return madridTimeFmt.format(new Date(ms));
}

function formatMadridDateTime(ms) {
  return madridDateTimeFmt.format(new Date(ms));
}

// --- Shared TDTChannels EPG cache (5 min TTL) ---
const TDT_EPG_TTL_MS = 5 * 60 * 1000;
let tdtEpgCache = {
  fetchedAt: 0,
  byId: null,       // Map<lowerEpgId, sortedEvents[]>
  byNormName: null, // Map<normalizedName, sortedEvents[]>
  dmaxEvents: null,
  dmaxName: 'DMax.TV',
};
let tdtEpgInFlight = null;

async function loadRawTdtEpgData() {
  const now = Date.now();
  if (tdtEpgCache.byId && now - tdtEpgCache.fetchedAt < TDT_EPG_TTL_MS) {
    return tdtEpgCache;
  }
  if (tdtEpgInFlight) return tdtEpgInFlight;

  const task = (async () => {
    const resp = await fetch('https://www.tdtchannels.com/epg/TV.json', {
      headers: { 'User-Agent': 'KI-Film-Scout-Player/1.0' },
      signal: AbortSignal.timeout(12_000),
    });
    if (!resp.ok) {
      throw new Error(`TDTChannels EPG HTTP ${resp.status}`);
    }
    const data = await resp.json();
    if (!Array.isArray(data)) {
      throw new Error('Unexpected EPG JSON format');
    }

    const byId = new Map();
    const byNormName = new Map();
    let dmaxEvents = null;
    let dmaxName = 'DMax.TV';

    for (const entry of data) {
      if (!entry || !entry.name || !Array.isArray(entry.events)) continue;
      const rawName = String(entry.name).trim();
      const lower = rawName.toLowerCase();
      const sorted = entry.events
        .filter((ev) => ev && typeof ev.hi === 'number' && typeof ev.hf === 'number' && ev.t)
        .map((ev) => ({
          hi: ev.hi,
          hf: ev.hf,
          title: String(ev.t).trim(),
          description: typeof ev.d === 'string' ? ev.d.trim() : '',
          genre: typeof ev.g === 'string' ? ev.g.trim() : '',
          cover: typeof ev.c === 'string' && ev.c.startsWith('https://') ? ev.c : '',
        }))
        .sort((a, b) => a.hi - b.hi);

      if (!sorted.length) continue;
      byId.set(lower, sorted);
      const strippedTv = normalizeAlertText(rawName.replace(/\.tv$/i, ''));
      if (strippedTv && !byNormName.has(strippedTv)) {
        byNormName.set(strippedTv, sorted);
      }

      if (lower === 'dmax.tv' || (/\bdmax\b/i.test(rawName) && !dmaxEvents)) {
        dmaxEvents = sorted;
        dmaxName = rawName;
      }
    }

    tdtEpgCache = {
      fetchedAt: Date.now(),
      byId,
      byNormName,
      dmaxEvents,
      dmaxName,
    };
    return tdtEpgCache;
  })();

  tdtEpgInFlight = task;
  try {
    return await task;
  } finally {
    if (tdtEpgInFlight === task) tdtEpgInFlight = null;
  }
}

export async function getDmaxEpg(alerts) {
  const updatedAt = new Date().toISOString();
  try {
    const cached = await loadRawTdtEpgData();
    if (!cached.dmaxEvents) {
      throw new Error('DMAX entry not found in TDTChannels EPG');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const soonWindowSec = nowSec + 15 * 60;
    const horizonSec = nowSec + 36 * 3600;

    const mapEvent = (ev) => {
      const startMs = ev.hi * 1000;
      const endMs = ev.hf * 1000;
      const matched = matchAlertForTitle(ev.title, ev.description, alerts);
      return {
        id: `dmax-${ev.hi}-${ev.hf}`,
        title: ev.title,
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
        startLocal: formatMadridTime(startMs),
        endLocal: formatMadridTime(endMs),
        startDateLocal: formatMadridDateTime(startMs),
        durationMin: Math.max(1, Math.round((ev.hf - ev.hi) / 60)),
        description: ev.description,
        genre: ev.genre,
        cover: ev.cover,
        isLive: ev.hi <= nowSec && ev.hf > nowSec,
        matchedAlert: matched ? matched.keyword : null,
        matchedAlertId: matched ? matched.id : null,
      };
    };

    const currentRaw = cached.dmaxEvents.find((ev) => ev.hi <= nowSec && ev.hf > nowSec) || null;
    const futureRaw = cached.dmaxEvents.filter((ev) => ev.hi > nowSec && ev.hi <= horizonSec);
    const nextRaw = futureRaw[0] || null;

    const current = currentRaw ? mapEvent(currentRaw) : null;
    const next = nextRaw ? mapEvent(nextRaw) : null;
    const upcoming = futureRaw.slice(0, 24).map(mapEvent);

    const matchedAlertsNow = [];
    if (current && current.matchedAlert) {
      matchedAlertsNow.push({
        status: 'live',
        alertId: current.matchedAlertId,
        keyword: current.matchedAlert,
        title: current.title,
        start: current.start,
        end: current.end,
        startLocal: current.startLocal,
        endLocal: current.endLocal,
      });
    }
    for (const evRaw of futureRaw) {
      if (evRaw.hi <= soonWindowSec) {
        const mapped = mapEvent(evRaw);
        if (mapped.matchedAlert) {
          matchedAlertsNow.push({
            status: 'soon',
            alertId: mapped.matchedAlertId,
            keyword: mapped.matchedAlert,
            title: mapped.title,
            start: mapped.start,
            end: mapped.end,
            startLocal: mapped.startLocal,
            endLocal: mapped.endLocal,
          });
        }
      }
    }

    return {
      ok: true,
      source: 'tdtchannels',
      channelName: cached.dmaxName,
      timezone: 'Europe/Madrid',
      updatedAt: new Date(cached.fetchedAt).toISOString(),
      checkedAt: updatedAt,
      current,
      next,
      upcoming,
      matchedAlertsNow,
      fallbackUrl: 'https://tivify.tv/inicio',
    };
  } catch (err) {
    console.error('DMAX EPG fetch failed:', err?.message || err);
    return {
      ok: false,
      source: 'tdtchannels',
      timezone: 'Europe/Madrid',
      updatedAt,
      current: null,
      next: null,
      upcoming: [],
      matchedAlertsNow: [],
      fallbackUrl: 'https://tivify.tv/inicio',
      error: 'EPG-Quelle momentan nicht erreichbar.',
    };
  }
}

// --- Pluto TV ES EPG cache (5 min TTL) ---
const PLUTO_EPG_TTL_MS = 5 * 60 * 1000;
let plutoEpgCache = { fetchedAt: 0, byPlutoId: null };
let plutoEpgInFlight = null;

async function loadPlutoEsTimelines() {
  const now = Date.now();
  if (plutoEpgCache.byPlutoId && now - plutoEpgCache.fetchedAt < PLUTO_EPG_TTL_MS) {
    return plutoEpgCache;
  }
  if (plutoEpgInFlight) return plutoEpgInFlight;

  const task = (async () => {
    const startIso = new Date(now - 60 * 60 * 1000).toISOString();
    const stopIso = new Date(now + 4 * 60 * 60 * 1000).toISOString();
    const url = `https://api.pluto.tv/v2/channels?start=${encodeURIComponent(startIso)}&stop=${encodeURIComponent(stopIso)}`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'KI-Film-Scout-Player/1.0',
        'Accept-Language': 'es-ES,es;q=0.9',
        'X-Forwarded-For': '88.26.241.10',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      throw new Error(`Pluto TV EPG HTTP ${resp.status}`);
    }
    const list = await resp.json();
    const byPlutoId = new Map();
    if (Array.isArray(list)) {
      for (const ch of list) {
        if (!ch || !ch._id || !Array.isArray(ch.timelines)) continue;
        const events = ch.timelines
          .map((t) => {
            const startMs = Date.parse(t.start);
            const stopMs = Date.parse(t.stop);
            const title = String(t.title || t.episode?.name || '').trim();
            if (!Number.isFinite(startMs) || !Number.isFinite(stopMs) || !title) return null;
            return { startMs, stopMs, title };
          })
          .filter(Boolean)
          .sort((a, b) => a.startMs - b.startMs);
        if (events.length) {
          byPlutoId.set(String(ch._id), events);
        }
      }
    }
    plutoEpgCache = { fetchedAt: Date.now(), byPlutoId };
    return plutoEpgCache;
  })();

  plutoEpgInFlight = task;
  try {
    return await task;
  } finally {
    if (plutoEpgInFlight === task) plutoEpgInFlight = null;
  }
}

// --- Live-TV Channels (60 min cache) ---
const CHANNELS_TTL_MS = 60 * 60 * 1000;
let channelsCache = { fetchedAt: 0, data: null };

const ES_PRIORITY_AMBITS = new Set([
  'Generalistas',
  'Informativos',
  'Deportivos',
  'Infantiles',
]);

const ES_PRIORITY_NAMES = [
  /^la\s*1$/i,
  /^la\s*2$/i,
  /^24h$/i,
  /^bom\s*cine/i,
  /^trece$/i,
  /^teledeporte/i,
  /^el\s*toro/i,
  /^clan$/i,
  /^telemadrid$/i,
  /^canal\s*sur\s*andaluc/i,
  /^tv3$/i,
  /^arag[oó]n\s*tv$/i,
  /^etb\s*2$/i,
  /^etb\s*1$/i,
  /^tvg$/i,
  /^[àa]\s*punt$/i,
  /^laotra$/i,
  /^cmm$/i,
  /^televisi[oó]n\s*canaria/i,
  /^ib3$/i,
  /^tpa\b|^rtpa/i,
  /^canal\s*extremadura$/i,
  /^324$/i,
  /^esport3$/i,
];

// Exclude regional duplicates of national feeds and noisy niche sub-feeds
const ES_EXCLUDE_PATTERNS = [
  /^la\s*1\s+(canarias|catalunya|catalu[nñ]a)/i,
  /^la\s*2\s*(canarias|cat)/i,
  /^24h\s+(canarias|catalunya)/i,
  /accesible/i,
  /^\+tdp/i,
  /pequerrech|cativ@|moci[nñ]|xabarin|universo\s*castelao|mira\s*radio/i,
  /canal\s*sur\s*2/i,
  /canal\s*sur\s*m[aá]s\s*noticias/i,
  /^tvg\s*eventos/i,
  // Non-Castilian regional language channels (Catalan, Valencian, Balearic, Galician, Basque)
  /^tv3\b/i,
  /^3\/?24\b/i,
  /3cat/i,
  /kirolak/i,
  /^esport\s*3\b/i,
  /^(sx3|super\s*3)\b/i,
  /^(c33|el\s*33|canal\s*33)\b/i,
  /betev[eé]|\bbtv\b/i,
  /^ib3\b/i,
  /^[aà]\s*punt\b/i,
  /^tvg\b|^tvg\s*2\b|^g2\b/i,
  /^etb\s*[13]\b/i,
  /^8tv\b/i,
  /televisi[oó]\s+de\s+catalunya/i,
  /catalunya\s*r[aà]dio|rac\s*1/i,
];

function scoreName(name, regexList) {
  for (let i = 0; i < regexList.length; i++) {
    if (regexList[i].test(name)) return 100 - i;
  }
  return 0;
}

function classifySpanishChannel(name, ambitName) {
  const n = name.toLowerCase();
  const a = String(ambitName || '').toLowerCase();
  if (/bom\s*cine|cine|pelicul|sq\s*cine/i.test(n)) {
    return { category: 'Kino & Serien', description: 'Spanischer Spielfilm- & Kinosender' };
  }
  if (/^24h|324|noticias|informativo|negocios|euronews/i.test(n) || a.includes('informativ')) {
    return { category: 'Nachrichten', description: 'Spanische 24h-Nachrichten & Aktuelles' };
  }
  if (/teledeporte|esport3|deport|gol\b|real\s*madrid|betis|sevilla\s*fc/i.test(n) || a.includes('deportiv')) {
    return { category: 'Sport', description: 'Sport live, Zusammenfassungen & Analysen (ES)' };
  }
  if (/^la\s*2$/i.test(n)) {
    return { category: 'Doku & Wissen', description: 'Dokus, Kultur, Arthouse-Kino & Reportagen (RTVE)' };
  }
  if (/^la\s*1$/i.test(n)) {
    return { category: 'Vollprogramm', description: 'Spanisches Hauptprogramm: Serien, Filme & News (RTVE)' };
  }
  if (/^trece$/i.test(n)) {
    return { category: 'Kino & Serien', description: 'Spielfilme, Western-Klassiker & Talkshows (ES)' };
  }
  if (/^el\s*toro/i.test(n)) {
    return { category: 'Nachrichten', description: 'Politik, Debatten & Nachrichten aus Spanien' };
  }
  if (/^clan$/i.test(n) || a.includes('infantil')) {
    return { category: 'Vollprogramm', description: 'Familien- & Kinderprogramm (RTVE)' };
  }
  if (/m[uú]sic|hit\s*tv|sol\s*m[uú]sica|kiss/i.test(n) || a.includes('music')) {
    return { category: 'Musik & Kultur', description: 'Musikvideos, Konzerte & Kultur (ES)' };
  }
  if (a === 'generalistas') {
    return { category: 'Vollprogramm', description: 'Spanisches Vollprogramm mit Shows, Filmen & News' };
  }
  if (a.includes('andaluc') || /canal\s*sur/i.test(n)) {
    return { category: 'Regional', description: 'Regionalprogramm aus Andalusien' };
  }
  if (a.includes('catalu') || /^tv3|^3cat/i.test(n)) {
    return { category: 'Regional', description: 'Regionalprogramm aus Katalonien' };
  }
  if (a.includes('madrid') || /telemadrid|laotra/i.test(n)) {
    return { category: 'Regional', description: 'Regionalprogramm aus Madrid' };
  }
  if (a.includes('vasco') || /^etb/i.test(n)) {
    return { category: 'Regional', description: 'Regionalprogramm aus dem Baskenland' };
  }
  if (a.includes('galicia') || /^tvg/i.test(n)) {
    return { category: 'Regional', description: 'Regionalprogramm aus Galicien' };
  }
  if (a.includes('valenc') || /^[àa]\s*punt/i.test(n)) {
    return { category: 'Regional', description: 'Regionalprogramm aus Valencia' };
  }
  if (a.includes('arag') || /arag[oó]n/i.test(n)) {
    return { category: 'Regional', description: 'Regionalprogramm aus Aragón' };
  }
  if (a.includes('canar')) {
    return { category: 'Regional', description: 'Regionalprogramm von den Kanaren' };
  }
  if (a.includes('balear') || /^ib3/i.test(n)) {
    return { category: 'Regional', description: 'Regionalprogramm von den Balearen' };
  }
  return {
    category: 'Regional',
    description: ambitName ? `Spanisches Regionalprogramm (${ambitName})` : 'Spanischer Free-TV-Sender',
  };
}

function parseM3uPlaylist(text, country) {
  const lines = String(text || '').split(/\r?\n/);
  const items = [];
  let currentMeta = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const nameMatch = line.match(/tvg-name="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const displayName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      currentMeta = {
        name: displayName || (nameMatch ? nameMatch[1].trim() : ''),
        logo: logoMatch && logoMatch[1].startsWith('https://') ? logoMatch[1] : '',
        category: groupMatch ? groupMatch[1].trim() : country === 'DE' ? 'Vollprogramm' : 'Vollprogramm',
      };
    } else if (!line.startsWith('#') && currentMeta) {
      if (line.startsWith('https://') && /\.m3u8(\?|$)/i.test(line)) {
        items.push({
          id: `${country.toLowerCase()}-${items.length}-${normalizeAlertText(currentMeta.name).replace(/\s+/g, '-').slice(0, 28)}`,
          name: currentMeta.name || 'Unbenannter Sender',
          country,
          category: currentMeta.category || 'Vollprogramm',
          logo: currentMeta.logo,
          streamUrl: line,
          webUrl: '',
          source: country === 'DE' ? 'Free-TV/IPTV' : 'TDTChannels',
        });
      }
      currentMeta = null;
    }
  }
  return items;
}

const PLUTO_ES_CRIME_CHANNELS = [
  {
    id: 'es-pluto-unidad-investigacion',
    plutoId: '61bb2814ac085a00074309a6',
    name: 'Unidad de investigación',
    description: 'Krimi- & Polizei-Ermittlungen (ES)',
    logo: 'https://images.pluto.tv/channels/61bb2814ac085a00074309a6/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/unidad-de-investigacion',
  },
  {
    id: 'es-pluto-true-crime',
    plutoId: '64a3f200f238ce0008d47247',
    name: 'Pluto TV True Crime',
    description: 'Echte Kriminalfälle rund um die Uhr (ES)',
    logo: 'https://images.pluto.tv/channels/64a3f200f238ce0008d47247/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/pluto-tv-true-crime-es',
  },
  {
    id: 'es-pluto-archivos-forenses',
    plutoId: '5f984f4a09e92d0007d74647',
    name: 'Archivos Forenses',
    description: 'Forensik- & Spurensicherungs-Dokus (ES)',
    logo: 'https://images.pluto.tv/channels/5f984f4a09e92d0007d74647/colorLogoPNG_1763542909820.png',
    webUrl: 'https://pluto.tv/es/live-tv/archivos-forenses',
  },
  {
    id: 'es-pluto-crimen-historia',
    plutoId: '64ddcbb14c5ed80008fad416',
    name: 'Crimen & Historia',
    description: 'Historische Kriminalfälle & Dokus (ES)',
    logo: 'https://images.pluto.tv/channels/64ddcbb14c5ed80008fad416/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/crimen-and-historia',
  },
  {
    id: 'es-pluto-archivos-fbi',
    plutoId: '5f1acbed25948a0007ffbe65',
    name: 'Los archivos del FBI',
    description: 'Spektakuläre FBI-Ermittlungen (ES)',
    logo: 'https://images.pluto.tv/channels/5f1acbed25948a0007ffbe65/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/los-archivos-del-fbi',
  },
  {
    id: 'es-pluto-nuevos-detectives',
    plutoId: '5f1acba0d1f6340007db8843',
    name: 'Los nuevos detectives',
    description: 'Forensik-Ermittler lösen reale Fälle (ES)',
    logo: 'https://images.pluto.tv/channels/5f1acba0d1f6340007db8843/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/los-nuevos-detectives',
  },
  {
    id: 'es-pluto-cops',
    plutoId: '6554bd45aa9ffb00088e5589',
    name: 'COPS (Pluto ES)',
    description: 'Echte Polizeieinsätze auf Streife (ES)',
    logo: 'https://images.pluto.tv/channels/6554bd45aa9ffb00088e5589/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/cops-es',
  },
  {
    id: 'es-pluto-el-comisario',
    plutoId: '60c343007bcabe0007242aa6',
    name: 'El Comisario',
    description: 'Spanische Kult-Polizeiserie (ES)',
    logo: 'https://images.pluto.tv/channels/60c343007bcabe0007242aa6/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/el-comisario',
  },
];


// --- Pluto TV v4 Boot + v2 Stitcher HLS Manifest Proxy ---
const PLUTO_BOOT_TTL_MS = 20 * 60 * 1000;
const PLUTO_REGION_IPS = {
  es: '83.44.12.5',
  de: '91.64.12.5',
  latam: '181.46.12.5',
};
const plutoBootCache = new Map();
const plutoBootInFlight = new Map();

function normalizePlutoRegion(region) {
  const r = String(region || 'es').toLowerCase();
  return Object.prototype.hasOwnProperty.call(PLUTO_REGION_IPS, r) ? r : 'es';
}

function isAllowedPlutoHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'pluto.tv' || h.endsWith('.pluto.tv');
}

async function getPlutoBootSession(region, channelId = '', { force = false } = {}) {
  const norm = normalizePlutoRegion(region);
  const cacheKey = channelId ? `${norm}:${channelId}` : norm;
  const cached = plutoBootCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.fetchedAt < PLUTO_BOOT_TTL_MS) {
    return cached;
  }
  if (!force && plutoBootInFlight.has(cacheKey)) {
    return plutoBootInFlight.get(cacheKey);
  }

  const task = (async () => {
    const clientId = crypto.randomUUID();
    const bootUrl =
      'https://boot.pluto.tv/v4/start?appName=web' +
      '&appVersion=8.0.0-111b2b9dc00bd0bea9030b30662159ed9e7c8bc6' +
      '&deviceVersion=122.0.0&deviceModel=web&deviceMake=chrome&deviceType=web' +
      `&clientID=${clientId}&clientModelNumber=1.0.0&serverSideAds=false&drmCapabilities=widevine:L3`;

    const resp = await fetch(bootUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'X-Forwarded-For': PLUTO_REGION_IPS[norm],
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!resp.ok) {
      throw new Error(`Pluto boot HTTP ${resp.status}`);
    }

    const data = await resp.json();
    const stitcher = data?.servers?.stitcher;
    const stitcherParams = data?.stitcherParams || '';
    const sessionToken = data?.sessionToken || '';
    if (!stitcher || !sessionToken) {
      throw new Error('Pluto boot missing stitcher or sessionToken');
    }

    const entry = {
      region: norm,
      stitcher: String(stitcher).replace(/\/+$/, ''),
      stitcherParams: String(stitcherParams),
      sessionToken: String(sessionToken),
      fetchedAt: Date.now(),
    };
    plutoBootCache.set(cacheKey, entry);
    return entry;
  })();

  plutoBootInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    if (plutoBootInFlight.get(cacheKey) === task) {
      plutoBootInFlight.delete(cacheKey);
    }
  }
}

export async function resolvePlutoMasterUrl(region, channelId, { force = false } = {}) {
  if (!/^[0-9a-f]{24}$/i.test(String(channelId || ''))) {
    throw new Error('Invalid Pluto channelId');
  }
  const session = await getPlutoBootSession(region, channelId, { force });
  const qs = session.stitcherParams
    ? `${session.stitcherParams}&jwt=${encodeURIComponent(session.sessionToken)}&masterJWTPassthrough=true`
    : `jwt=${encodeURIComponent(session.sessionToken)}&masterJWTPassthrough=true`;
  return `${session.stitcher}/v2/stitch/hls/channel/${channelId}/master.m3u8?${qs}`;
}

function encodePlutoProxyUrl(absUrl, region = '') {
  const b64 = Buffer.from(absUrl, 'utf8').toString('base64url');
  return `/api/live-tv/pluto-playlist?u=${b64}${region ? '&r=' + region : ''}`;
}

function rewritePlutoM3u8(body, baseUrl, mode, region = '') {
  const lines = String(body || '').split(/\r?\n/);
  const out = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith('#')) {
      if (!trimmed.includes('URI="')) return line;
      return line.replace(/URI="([^"]+)"/g, (_m, rawUri) => {
        try {
          const abs = new URL(rawUri, baseUrl).toString();
          if (mode === 'master') {
            const u = new URL(abs);
            if (isAllowedPlutoHost(u.hostname)) {
              return `URI="${encodePlutoProxyUrl(abs, region)}"`;
            }
          }
          return `URI="${abs}"`;
        } catch {
          return `URI="${rawUri}"`;
        }
      });
    }
    try {
      const abs = new URL(trimmed, baseUrl).toString();
      if (mode === 'master') {
        const u = new URL(abs);
        if (isAllowedPlutoHost(u.hostname)) {
          return encodePlutoProxyUrl(abs, region);
        }
      }
      return abs;
    } catch {
      return line;
    }
  });
  return out.join('\n');
}

const plutoMasterCache = new Map();
const plutoMasterInFlight = new Map();

function plutoWallMaster(body) {
  const lines = String(body || '').split(/\r?\n/);
  let best = -1;
  let bestBandwidth = Infinity;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
    const m = lines[i].match(/[:,]BANDWIDTH=(\d+)/);
    const bandwidth = m ? Number(m[1]) : Infinity;
    if (lines[i + 1] && (best < 0 || bandwidth < bestBandwidth)) {
      best = i;
      bestBandwidth = bandwidth;
    }
  }
  if (best < 0) return body;
  const info = lines[best].replace(/,SUBTITLES="[^"]*"/g, '');
  const variant = lines[best + 1].trim();
  const wallVariant = variant.startsWith('/api/live-tv/pluto-playlist?') ? variant + '&wall=1' : variant;
  return ['#EXTM3U', '#EXT-X-VERSION:3', info, wallVariant, ''].join('\n');
}

export async function fetchPlutoMasterPlaylist(region, channelId, { wall = false } = {}) {
  const key = normalizePlutoRegion(region) + ':' + String(channelId || '').toLowerCase();
  const session = plutoBootCache.get(key);
  const cached = plutoMasterCache.get(key);
  let result;
  if (cached && session && cached.session === session && Date.now() - cached.at < 60_000) {
    result = cached.result;
  } else {
    let task = plutoMasterInFlight.get(key);
    if (!task) {
      task = (async () => {
        try {
          const fresh = await fetchPlutoMasterPlaylistFresh(region, channelId);
          const current = plutoBootCache.get(key);
          if (fresh.ok) {
            plutoMasterCache.set(key, { result: fresh, at: Date.now(), session: current });
            while (plutoMasterCache.size > 120) plutoMasterCache.delete(plutoMasterCache.keys().next().value);
            return fresh;
          }
          const old = plutoMasterCache.get(key);
          if (old && Date.now() - old.at < 10 * 60_000) return old.result;
          return fresh;
        } catch (err) {
          const old = plutoMasterCache.get(key);
          if (old && Date.now() - old.at < 10 * 60_000) return old.result;
          throw err;
        } finally {
          plutoMasterInFlight.delete(key);
        }
      })();
      plutoMasterInFlight.set(key, task);
    }
    result = await task;
  }
  if (wall && result.ok) return { ...result, body: plutoWallMaster(result.body) };
  return result;
}

async function fetchPlutoMasterPlaylistFresh(region, channelId) {
  if (!/^[0-9a-f]{24}$/i.test(String(channelId || ''))) {
    return { ok: false, status: 400, error: 'Invalid Pluto channelId' };
  }
  const fetchOnce = async (force) => {
    const targetUrl = await resolvePlutoMasterUrl(region, channelId, { force });
    const resp = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
      },
      signal: AbortSignal.timeout(10_000),
    });
    return { resp, targetUrl };
  };

  let { resp, targetUrl } = await fetchOnce(false);
  if (resp.status === 401 || resp.status === 403) {
    try { await resp.body?.cancel(); } catch {}
    ({ resp, targetUrl } = await fetchOnce(true));
  }
  if (!resp.ok) {
    try { await resp.body?.cancel(); } catch {}
    return { ok: false, status: resp.status, error: `Pluto master HTTP ${resp.status}` };
  }
  const text = await resp.text();
  const norm = normalizePlutoRegion(region);
  const id = channelId.toLowerCase();
  registerPlutoDvrMaster(text, targetUrl, norm, id, isPinnedPluto(norm, id));
  return { ok: true, status: 200, body: rewritePlutoM3u8(text, targetUrl, 'master', norm) };
}


// --- Pluto TV rolling DVR (playlist metadata only) ---
const PLUTO_DVR_POLL_MS = 4500;
const PLUTO_DVR_IDLE_MS = 15 * 60 * 1000;
const PLUTO_DVR_PINNED = [
  { region: 'es', channelId: '5dcb62e63d4d8f0009f36881' },
  { region: 'es', channelId: '5b4fc274694c027be6ed3eea' },
];
const plutoDvrEntries = new Map();
const plutoDvrRefreshing = new Map();
let plutoDvrTimer = null;

function plutoVariantInfo(targetUrl, regionHint = '') {
  const u = new URL(targetUrl);
  const m = u.pathname.match(/\/hls\/channel\/([0-9a-f]{24})\/([^/]+)\/playlist\.m3u8$/i);
  if (!m || m[2] === 'subtitle') return null;
  let region = regionHint;
  if (!region) {
    try {
      const payload = u.searchParams.get('jwt')?.split('.')[1];
      const jwt = JSON.parse(Buffer.from(payload || '', 'base64url').toString('utf8'));
      const country = String(jwt.activeRegion || jwt.country || '').toLowerCase();
      region = country === 'es' || country === 'de' ? country : 'latam';
    } catch {
      region = 'es';
    }
  }
  region = normalizePlutoRegion(region);
  const channelId = m[1].toLowerCase();
  return {
    region,
    channelId,
    rendition: m[2],
    key: region + ':' + channelId + ':' + m[2],
    session: u.searchParams.get('sid') || '',
  };
}

function isPinnedPluto(region, channelId) {
  return PLUTO_DVR_PINNED.some((p) => p.region === region && p.channelId === channelId);
}

function plutoTokenTime(targetUrl) {
  try {
    const payload = new URL(targetUrl).searchParams.get('jwt')?.split('.')[1];
    return Number(JSON.parse(Buffer.from(payload || '', 'base64url').toString('utf8')).iat) || 0;
  } catch {
    return 0;
  }
}

function getPlutoDvrEntry(targetUrl, regionHint = '', touch = true) {
  const info = plutoVariantInfo(targetUrl, regionHint);
  if (!info) return null;
  let entry = plutoDvrEntries.get(info.key);
  if (!entry) {
    if (plutoDvrEntries.size >= 120) {
      const candidates = [...plutoDvrEntries.values()]
        .filter((e) => !isPinnedPluto(e.region, e.channelId))
        .sort((a, b) => a.lastAccess - b.lastAccess);
      if (!candidates.length) return null;
      plutoDvrEntries.delete(candidates[0].key);
    }
    entry = {
      ...info,
      targetUrl,
      buffer: createPlutoBuffer(),
      lastAccess: Date.now(),
      lastPoll: 0,
      inFlight: null,
    };
    plutoDvrEntries.set(info.key, entry);
  } else if (targetUrl !== entry.targetUrl && plutoTokenTime(targetUrl) > plutoTokenTime(entry.targetUrl)) {
    entry.targetUrl = targetUrl;
    entry.session = info.session;
  }
  if (touch) {
    const now = Date.now();
    // Keep all renditions of a watched channel active together.
    for (const e of plutoDvrEntries.values()) {
      if (e.region === entry.region && e.channelId === entry.channelId) e.lastAccess = now;
    }
  }
  ensurePlutoDvrTimer();
  return entry;
}

async function refreshPlutoDvrChannel(region, channelId, force = false) {
  const key = region + ':' + channelId;
  if (plutoDvrRefreshing.has(key)) return plutoDvrRefreshing.get(key);
  const task = (async () => {
    let target = await resolvePlutoMasterUrl(region, channelId, { force });
    const request = (url) => fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
      },
      signal: AbortSignal.timeout(10_000),
    });
    let resp = await request(target);
    if (!force && (resp.status === 401 || resp.status === 403)) {
      try { await resp.body?.cancel(); } catch {}
      target = await resolvePlutoMasterUrl(region, channelId, { force: true });
      resp = await request(target);
    }
    if (!resp.ok) {
      try { await resp.body?.cancel(); } catch {}
      throw new Error('Pluto master HTTP ' + resp.status);
    }
    const text = await resp.text();
    registerPlutoDvrMaster(text, target, region, channelId, isPinnedPluto(region, channelId), force);
  })();
  plutoDvrRefreshing.set(key, task);
  try {
    await task;
  } finally {
    plutoDvrRefreshing.delete(key);
  }
}

function registerPlutoDvrMaster(text, baseUrl, region, channelId, createMissing, force = false) {
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const next = lines[i + 1]?.trim();
    if (!next || next.startsWith('#')) continue;
    try {
      const abs = new URL(next, baseUrl);
      if (abs.protocol !== 'https:' || !isAllowedPlutoHost(abs.hostname)) continue;
      const info = plutoVariantInfo(abs.toString(), region);
      if (!info || info.channelId !== channelId) continue;
      if (createMissing || plutoDvrEntries.has(info.key)) {
        const entry = getPlutoDvrEntry(abs.toString(), region, false);
        if (entry && force) {
          entry.targetUrl = abs.toString();
          entry.session = info.session;
        }
      }
    } catch {
      // Ignore malformed variants; the original master is still returned.
    }
  }
}

async function pollPlutoDvr(entry, maxAge = 0) {
  if (entry.inFlight) return entry.inFlight;
  if (maxAge > 0 && entry.buffer.initialized && Date.now() - entry.lastPoll < maxAge) {
    return { ok: true, status: 200, body: renderPlutoBuffer(entry.buffer) };
  }
  entry.pollStartedAt = Date.now();
  entry.inFlight = (async () => {
    try {
      const session = plutoBootCache.get(entry.region + ':' + entry.channelId);
      if (!session || Date.now() - session.fetchedAt >= PLUTO_BOOT_TTL_MS) {
        try {
          await refreshPlutoDvrChannel(entry.region, entry.channelId);
        } catch {
          // Continue with the existing URL if refreshing the master fails.
        }
      }

      let url = entry.targetUrl;
      let result = await fetchPlutoVariantRaw(url);
      if (!result.ok && [401, 403, 404, 410].includes(result.status)) {
        try {
          await refreshPlutoDvrChannel(entry.region, entry.channelId, true);
          url = entry.targetUrl;
          result = await fetchPlutoVariantRaw(url);
        } catch {
          // Fall back to the buffered playlist below.
        }
      }
      entry.lastPoll = Date.now();
      if (!result.ok) {
        if (entry.buffer.segments.length && Date.now() - entry.buffer.updatedAt < 60_000) {
          return { ok: true, status: 200, body: renderPlutoBuffer(entry.buffer) };
        }
        return result;
      }

      const parsed = parsePlutoPlaylist(result.body, url);
      entry.unsupported = Boolean(parsed.unsupported || !result.body.includes('#EXTM3U'));
      if (entry.unsupported) {
        return { ok: true, status: 200, body: rewritePlutoM3u8(result.body, url, 'variant') };
      }
      const peer = [...plutoDvrEntries.values()].find((e) =>
        e !== entry && e.region === entry.region && e.channelId === entry.channelId && e.buffer.segments.length
      );
      ingestPlutoPlaylist(entry.buffer, parsed, {
        session: new URL(url).searchParams.get('sid') || '',
        peer: peer?.buffer || null,
      });
      if (!entry.buffer.segments.length) {
        return { ok: true, status: 200, body: rewritePlutoM3u8(result.body, url, 'variant') };
      }
      return { ok: true, status: 200, body: renderPlutoBuffer(entry.buffer) };
    } catch (err) {
      entry.lastPoll = Date.now();
      if (entry.buffer.segments.length && Date.now() - entry.buffer.updatedAt < 60_000) {
        return { ok: true, status: 200, body: renderPlutoBuffer(entry.buffer) };
      }
      throw err;
    } finally {
      entry.inFlight = null;
    }
  })();
  return entry.inFlight;
}

function ensurePlutoDvrTimer() {
  if (plutoDvrTimer) return;
  plutoDvrTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of plutoDvrEntries) {
      if (!isPinnedPluto(entry.region, entry.channelId) && now - entry.lastAccess > PLUTO_DVR_IDLE_MS) {
        plutoDvrEntries.delete(key);
        continue;
      }
      if (!entry.inFlight && now - (entry.pollStartedAt || entry.lastPoll) >= PLUTO_DVR_POLL_MS) {
        pollPlutoDvr(entry).catch(() => {});
      }
    }
    for (const p of PLUTO_DVR_PINNED) {
      const exists = [...plutoDvrEntries.values()].some((e) => e.region === p.region && e.channelId === p.channelId);
      if (!exists && plutoDvrStarted) {
        refreshPlutoDvrChannel(p.region, p.channelId).catch(() => {});
      }
    }
  }, 1000);
  plutoDvrTimer.unref?.();
}

let plutoDvrStarted = false;
export function startPlutoDvr() {
  if (plutoDvrStarted) return;
  plutoDvrStarted = true;
  ensurePlutoDvrTimer();
  for (const p of PLUTO_DVR_PINNED) {
    refreshPlutoDvrChannel(p.region, p.channelId)
      .then(() => Promise.all([...plutoDvrEntries.values()]
        .filter((e) => e.region === p.region && e.channelId === p.channelId)
        .map((e) => pollPlutoDvr(e))))
      .catch((err) => console.warn('Pluto DVR prewarm failed:', err?.message || err));
  }
}

async function fetchPlutoVariantRaw(targetUrl) {
  const doFetch = () =>
    fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
      },
      signal: AbortSignal.timeout(10_000),
    });
  let resp = await doFetch();
  if (resp.status === 502 || resp.status === 503) {
    try { await resp.body?.cancel(); } catch {}
    await new Promise((r) => setTimeout(r, 250));
    resp = await doFetch();
  }
  if (!resp.ok) {
    try { await resp.body?.cancel(); } catch {}
    return { ok: false, status: resp.status, error: `Pluto variant HTTP ${resp.status}` };
  }
  const text = await resp.text();
  return { ok: true, status: 200, body: text };
}

export async function fetchPlutoVariantPlaylist(encodedUrl, regionHint = '', { wall = false } = {}) {
  if (!encodedUrl || typeof encodedUrl !== 'string' || encodedUrl.length > 4096) {
    return { ok: false, status: 400, error: 'Missing playlist parameter' };
  }
  let targetUrl;
  try {
    targetUrl = Buffer.from(encodedUrl, 'base64url').toString('utf8');
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'https:' || !isAllowedPlutoHost(parsed.hostname)) {
      return { ok: false, status: 403, error: 'Disallowed host' };
    }
  } catch {
    return { ok: false, status: 400, error: 'Invalid playlist parameter' };
  }

  const region = ['es', 'de', 'latam'].includes(regionHint) ? regionHint : '';
  const entry = getPlutoDvrEntry(targetUrl, region, true);
  if (entry) {
    const age = Date.now() - entry.buffer.updatedAt;
    if (entry.buffer.initialized && entry.buffer.segments.length && !entry.unsupported && age < 5 * 60_000) {
      if (!entry.inFlight && Date.now() - (entry.pollStartedAt || entry.lastPoll) >= PLUTO_DVR_POLL_MS) {
        pollPlutoDvr(entry).catch(() => {});
      }
      return { ok: true, status: 200, body: renderPlutoBuffer(entry.buffer, { wall }) };
    }
    const result = await pollPlutoDvr(entry, 2000);
    if (wall && result.ok && entry.buffer.segments.length && !entry.unsupported) {
      return { ...result, body: renderPlutoBuffer(entry.buffer, { wall: true }) };
    }
    return result;
  }
  const result = await fetchPlutoVariantRaw(targetUrl);
  if (!result.ok) return result;
  return { ok: true, status: 200, body: rewritePlutoM3u8(result.body, targetUrl, 'variant') };
}

function buildPlutoEsCrimeChannels() {
  return PLUTO_ES_CRIME_CHANNELS.map((c) => ({
    id: c.id,
    name: c.name,
    country: 'ES',
    category: 'Crime & Polizei',
    description: c.description,
    plutoId: c.plutoId,
    logo: c.logo,
    streamUrl: `/api/live-tv/pluto/es/${c.plutoId}/master.m3u8`,
    webUrl: c.webUrl,
    source: 'Pluto TV ES',
  }));
}


const DMAX_STYLE_FAST_CHANNELS = [
  {
    id: 'es-fast-alerta-cobra',
    name: 'Alerta Cobra',
    category: 'Crime & Polizei',
    description: 'Autobahnpolizei-Action & Verfolgungsjagden auf Spanisch (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES45000012U',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-crimenes-reales',
    name: 'Crímenes Reales',
    category: 'Crime & Polizei',
    description: 'Echte Kriminalfälle & Ermittlungs-Dokus (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES3300001MC',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-todo-crimen',
    name: 'Todo Crimen',
    category: 'Crime & Polizei',
    description: '24/7 True Crime, Polizei & Krimi-Dokus (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES1600004JV',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-forensic-files-es',
    name: 'Forensic Files ES',
    category: 'Crime & Polizei',
    description: 'Forensik-Klassiker: Spurensicherung löst echte Fälle (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES2600001MC',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-crimen-rakuten',
    name: 'Crimen - Rakuten TV',
    category: 'Crime & Polizei',
    description: 'Krimi-Serien, True Crime & spannende Ermittlungen (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES2600005G9',
    source: 'Rakuten TV ES',
  },
  {
    id: 'es-fast-mayday',
    name: 'Mayday: Catástrofe Aérea',
    category: 'Doku & Wissen',
    description: 'Flugzeug-Unglücke & Ermittlungen im DMAX-Stil (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES2800002MM',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-ice-pilots',
    name: 'Ice Pilots',
    category: 'Doku & Wissen',
    description: 'Extrem-Piloten & Abenteuer im ewigen Eis (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES24000028L',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-top-gear-es',
    name: 'Top Gear ES',
    category: 'Action & Motor',
    description: 'Kult-Autoshow, Tests & spektakuläre Challenges (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES2700002YP',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-curiosity-now',
    name: 'CURIOSITY Now ES',
    category: 'Doku & Wissen',
    description: 'Wissenschaft, Technik, Natur & spannende Dokus (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES1400002CJ',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-bbc-historia',
    name: 'BBC Historia ES',
    category: 'Doku & Wissen',
    description: 'Hochwertige BBC-Geschichts- & Wissensdokus (ES)',
    streamUrl: 'https://jmp2.uk/stvp-ES1800005H2',
    source: 'Samsung TV Plus ES',
  },
  {
    id: 'es-fast-pluto-motor',
    name: 'Pluto TV Motor ES',
    category: 'Action & Motor',
    description: 'Autos, Werkstätten, Tuning & Motorsport wie bei DMAX (ES)',
    streamUrl: '/api/live-tv/pluto/es/6080345ebb49b90007ce0baf/master.m3u8',
    source: 'Pluto TV ES',
  },
  {
    id: 'es-fast-c4-en-alerta',
    name: 'C4 en Alerta (LATAM)',
    category: 'Crime & Polizei',
    description: 'Aktuelle Polizei-Einsätze & Sicherheits-Reportagen (LATAM)',
    streamUrl: '/api/live-tv/pluto/latam/673f7446030a2c0008231bc3/master.m3u8',
    source: 'Pluto TV LATAM',
  },
  {
    id: 'es-fast-pluto-investiga',
    name: 'Pluto TV Investiga (LATAM)',
    category: 'Crime & Polizei',
    description: 'True Crime, Verbrechen & Ermittlungs-Dokus (LATAM)',
    streamUrl: '/api/live-tv/pluto/latam/5dcde27ffae9520009c0c75a/master.m3u8',
    source: 'Pluto TV LATAM',
  },
  {
    id: 'es-fast-dr-g',
    name: 'Dr. G (LATAM)',
    category: 'Crime & Polizei',
    description: 'Rechtsmedizin-Doku: Dr. G klärt mysteriöse Todesfälle (LATAM)',
    streamUrl: '/api/live-tv/pluto/latam/697c9bc2a7ce9d5a3d83504a/master.m3u8',
    source: 'Pluto TV LATAM',
  },
  {
    id: 'es-fast-misterios-sin-resolver',
    name: 'Misterios sin Resolver (LATAM)',
    category: 'Crime & Polizei',
    description: 'Kult-Mystery- & Krimi-Reihe rund um ungelöste Fälle (LATAM)',
    streamUrl: '/api/live-tv/pluto/latam/5f610042272f68000867685b/master.m3u8',
    source: 'Pluto TV LATAM',
  },
  {
    id: 'es-fast-pluto-aventura',
    name: 'Pluto TV Aventura (LATAM)',
    category: 'Doku & Wissen',
    description: 'Survival, Expeditionen & Abenteuer im DMAX-Stil (LATAM)',
    streamUrl: '/api/live-tv/pluto/latam/5ddc266f80e3550009136843/master.m3u8',
    source: 'Pluto TV LATAM',
  },
  {
    id: 'es-fast-pluto-series-crimen',
    name: 'Pluto TV Series de Crimen (LATAM)',
    category: 'Crime & Polizei',
    description: 'Spannende Krimi- & Polizei-Serien rund um die Uhr (LATAM)',
    streamUrl: '/api/live-tv/pluto/latam/655f62ff954b020008c91ec6/master.m3u8',
    source: 'Pluto TV LATAM',
  },
  {
    id: 'es-fast-cops-latam',
    name: 'COPS LATAM',
    category: 'Crime & Polizei',
    description: 'Echte Polizeistreifen & Einsätze live begleitet (LATAM)',
    streamUrl: '/api/live-tv/pluto/latam/6419ab7c9189ce000865a469/master.m3u8',
    source: 'Pluto TV LATAM',
  },
];

function buildDmaxStyleFastChannels() {
  return DMAX_STYLE_FAST_CHANNELS.map((c) => ({
    id: c.id,
    name: c.name,
    country: 'ES',
    category: c.category,
    description: c.description,
    logo: '',
    streamUrl: c.streamUrl,
    webUrl: '',
    source: c.source,
  }));
}

async function fetchSpanishChannels() {
  const resp = await fetch('https://www.tdtchannels.com/lists/tv.json', {
    headers: { 'User-Agent': 'KI-Film-Scout-Player/1.0' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) throw new Error(`TDTChannels TV HTTP ${resp.status}`);
  const data = await resp.json();
  const spain = (data.countries || []).find((c) => /spain|espa/i.test(String(c.name || '')));
  if (!spain) return [];

  const candidates = [];
  const seenNames = new Set();

  for (const ambit of spain.ambits || []) {
    const ambitName = String(ambit.name || 'Spanien').trim();
    for (const ch of ambit.channels || []) {
      const name = String(ch.name || '').trim();
      if (!name) continue;
      if (ES_EXCLUDE_PATTERNS.some((re) => re.test(name))) continue;

      const normKey = normalizeAlertText(name);
      if (!normKey || seenNames.has(normKey)) continue;

      const m3u8Opts = (ch.options || []).filter(
        (o) =>
          o &&
          o.format === 'm3u8' &&
          typeof o.url === 'string' &&
          o.url.startsWith('https://')
      );
      if (!m3u8Opts.length) continue;

      seenNames.add(normKey);
      const nameScore = scoreName(name, ES_PRIORITY_NAMES);
      const ambitBoost = ES_PRIORITY_AMBITS.has(ambitName) ? 40 : 0;
      const epgBoost = typeof ch.epg_id === 'string' && ch.epg_id.trim() ? 8 : 0;
      const geoPenalty = ch.extra_info?.some((x) => /geo/i.test(String(x))) ? -5 : 0;
      const { category, description } = classifySpanishChannel(name, ambitName);

      candidates.push({
        score: nameScore + ambitBoost + epgBoost + geoPenalty,
        channel: {
          id: `es-${normKey.replace(/\s+/g, '-').slice(0, 36)}`,
          name,
          country: 'ES',
          category,
          description,
          epgId: typeof ch.epg_id === 'string' ? ch.epg_id.trim() : '',
          logo: typeof ch.logo === 'string' && ch.logo.startsWith('https://') ? ch.logo : '',
          streamUrl: m3u8Opts[0].url,
          webUrl: typeof ch.web === 'string' && ch.web.startsWith('http') ? ch.web : '',
          source: 'TDTChannels',
        },
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.channel.name.localeCompare(b.channel.name, 'es'));
  const tdtTop = candidates.slice(0, 28).map((c) => c.channel);
  const merged = [...buildPlutoEsCrimeChannels(), ...buildDmaxStyleFastChannels(), ...tdtTop];
  const seenIds = new Set();
  const seenNorm = new Set();
  return merged.filter((ch) => {
    const n = normalizeAlertText(ch.name);
    if (seenIds.has(ch.id) || (n && seenNorm.has(n))) return false;
    seenIds.add(ch.id);
    if (n) seenNorm.add(n);
    return true;
  });
}

// Verified working HTTPS 18+ live HLS channels (replaces DE section in v21).
// v22: Lesbian entfernt; Gruppen fuer den Schnellfilter Cuckold / BDSM / Hardcore / Gay.
const ADULT_GROUP_BY_SLUG = {
  cuckold: 'cuckold',
  fetish: 'bdsm',
  hardcore: 'hardcore',
  rough: 'hardcore',
  gangbang: 'hardcore',
  anal: 'hardcore',
  blowjob: 'hardcore',
  threesome: 'hardcore',
  bigdick: 'hardcore',
  gay: 'gay',
};
// v26: gemessene Werbe-Layouts je AdultIPTV-Slug
const ADULT_AD_LAYOUT = {
  cuckold: 'cuckold',
  gay: 'banner',
  asian: 'banner',
  livecams: 'livecams',
};

const ADULT_LIVE_CHANNELS = [
  {
    id: 'adult-sunbeach-tv',
    name: 'SunBeach TV HD',
    country: 'ADULT',
    category: '18+ Live',
    adultGroup: 'all',
    description: '720p HD · Laufendes Late-Night-Erotik- & Beach-Programm (unabhängiger Stream)',
    logo: '',
    streamUrl: 'https://59ec5453559f0.streamlock.net/mexicotv/smil:miamitvmexico/playlist.m3u8',
    webUrl: '',
    source: 'SunBeach TV',
    adLayout: 'sunbeach',
  },
  {
    id: 'adult-miami-tv-hd',
    name: 'Miami TV HD',
    country: 'ADULT',
    category: '18+ Live',
    adultGroup: 'all',
    description: '1080p HD · Laufendes Late-Night- & Glamour-Programm (AWS MediaTailor)',
    logo: '',
    streamUrl: '/api/live-tv/hls-proxy?url=' + encodeURIComponent('https://9cb0b5022c1c499ebe9e915fb85e9193.mediatailor.us-east-2.amazonaws.com/v1/master/c3d3fd1c31fa281b88eab2cd253e2ca576b6628b/fast-MiamiTV/playlist.m3u8'),
    webUrl: '',
    source: 'Miami TV HD',
  },
  ...[
    ['cuckold', 'Cuckold Live', 'Durchgehender Cuckold-Stream'],
    ['hardcore', 'Hardcore Live', 'Durchgehender Hardcore-Clip-Stream'],
    ['fetish', 'Fetish & BDSM Live', 'Durchgehender Fetish- & BDSM-Stream'],
    ['milf', 'MILF Live', 'Durchgehender MILF-Stream'],
    ['latina', 'Latina Live', 'Durchgehender Latina-Stream'],
    ['pov', 'POV Live', 'Durchgehender POV-Stream'],
    ['threesome', 'Threesome Live', 'Durchgehender Threesome-Stream'],
    ['pornstar', 'Pornstar Live', 'Durchgehender Pornstar-Stream'],
    ['bigtits', 'Big Tits Live', 'Durchgehender Big-Tits-Stream'],
    ['bigass', 'Big Ass Live', 'Durchgehender Big-Ass-Stream'],
    ['anal', 'Anal Live', 'Durchgehender Anal-Stream'],
    ['blowjob', 'Blowjob Live', 'Durchgehender Blowjob-Stream'],
    ['rough', 'Rough Live', 'Durchgehender Rough-Stream'],
    ['interracial', 'Interracial Live', 'Durchgehender Interracial-Stream'],
    ['asian', 'Asian Live', 'Durchgehender Asian-Stream'],
    ['blonde', 'Blonde Live', 'Durchgehender Blonde-Stream'],
    ['brunette', 'Brunette Live', 'Durchgehender Brunette-Stream'],
    ['gangbang', 'Gangbang Live', 'Durchgehender Gangbang-Stream'],
    ['russian', 'Russian Live', 'Durchgehender Russian-Stream'],
    ['compilation', 'Compilation Live', 'Durchgehender Compilation-Stream'],
    ['livecams', 'Live Cams', 'Durchgehender Live-Cams-Stream'],
    ['bigdick', 'Big Dick Live', 'Durchgehender Big-Dick-Stream'],
    ['gay', 'Gay Live', 'Durchgehender Gay-Stream'],
  ].map(([slug, name, desc]) => ({
    id: `adult-${slug}-live`,
    name,
    country: 'ADULT',
    category: '18+ Live',
    adultGroup: ADULT_GROUP_BY_SLUG[slug] || 'all',
    description: `HLS Live · ${desc}`,
    logo: '',
    streamUrl: `https://live.adultiptv.net/${slug}.m3u8`,
    webUrl: '',
    source: 'AdultIPTV',
    adLayout: ADULT_AD_LAYOUT[slug] || 'mycam',
  })),
  // v26: weitere internationale 18+ Livesender mit deutlich weniger eingebrannter Werbung
  {
    id: 'adult-passionxxx-hd',
    name: 'PassionXXX HD',
    country: 'ADULT',
    category: '18+ Live',
    adultGroup: 'all',
    description: '1080p HD · Italienischer Erotik-Sender, nur kleine Logos oben',
    logo: '',
    streamUrl: 'https://5f22d76e220e1.streamlock.net/canale9/canale9/playlist.m3u8',
    webUrl: '',
    source: 'PassionXXX',
    adLayout: 'passion',
  },
  {
    id: 'adult-porn-classic',
    name: 'Porn Classic',
    country: 'ADULT',
    category: '18+ Live',
    adultGroup: 'all',
    description: '720p · Klassiker-Programm, nur kleines Logo oben rechts (ueber Server-Proxy)',
    logo: '',
    streamUrl: '/api/live-tv/hls-proxy?url=' + encodeURIComponent('http://200.194.238.229:8383/live/pornclassic/playlist.m3u8'),
    webUrl: '',
    source: 'Porn Classic',
    adLayout: 'pornclassic',
  },
];

async function fetchAdultChannels() {
  return ADULT_LIVE_CHANNELS;
}

const CURATED_MOVIE_CHANNELS = [
  { id: 'es-fast-pluto-cine-accion', name: 'Pluto TV Cine Acción', country: 'ES', category: 'Kino & Serien', description: 'Actionfilme rund um die Uhr auf Spanisch – viel Tempo, Verfolgungsjagden und bekannte Stars.', streamUrl: '/api/live-tv/pluto/es/5dcb62e63d4d8f0009f36881/master.m3u8', source: 'Pluto TV ES' },
  { id: 'es-fast-pluto-scifi', name: 'Pluto TV Sci-Fi', country: 'ES', category: 'Kino & Serien', description: 'Science-Fiction-Filme und -Serien auf Spanisch.', streamUrl: '/api/live-tv/pluto/es/5b4fc274694c027be6ed3eea/master.m3u8', source: 'Pluto TV ES' },
  { id: 'es-fast-runtime-espanol', name: 'Runtime Español', country: 'ES', category: 'Kino & Serien', description: 'Spanischer 720p-Spielfilmsender mit Action, Thrillern und Hollywood-Titeln.', streamUrl: 'https://run-rt-uh-roku.otteravision.com/run/rt_uh/rt_uh.m3u8', source: 'Runtime' },
].map((c) => ({ ...c, logo: '', webUrl: '' }));

function withCurated(list, country) {
  const extra = CURATED_MOVIE_CHANNELS.filter((c) => c.country === country);
  const ids = new Set(extra.map((c) => c.id));
  const names = new Set(extra.map((c) => normalizeAlertText(c.name)));
  return [...extra, ...list.filter((c) => !ids.has(c.id) && !names.has(normalizeAlertText(c.name)))];
}

export async function getLiveTvChannels() {
  const now = Date.now();
  if (channelsCache.data && now - channelsCache.fetchedAt < CHANNELS_TTL_MS) {
    return channelsCache.data;
  }

  const [esResult, adultResult] = await Promise.allSettled([
    fetchSpanishChannels(),
    fetchAdultChannels(),
  ]);

  const esChannels = withCurated(esResult.status === 'fulfilled' ? esResult.value : [], 'ES');
  const adultChannels = adultResult.status === 'fulfilled' ? adultResult.value : [];
  const channels = [...esChannels, ...adultChannels];

  const payload = {
    ok: channels.length > 0,
    updatedAt: new Date(now).toISOString(),
    counts: {
      total: channels.length,
      ES: esChannels.length,
      DE: 0,
      ADULT: adultChannels.length,
    },
    channels,
  };

  if (channels.length > 0) {
    channelsCache = { fetchedAt: now, data: payload };
  }
  return payload;
}

// --- Live EPG for all channels (/api/live-tv/epg) ---
function buildEpgEntry(nowMs, currentTitle, startMs, stopMs, nextItem) {
  const durationMs = Math.max(60_000, stopMs - startMs);
  const elapsedMs = Math.max(0, nowMs - startMs);
  const remainingMin = Math.max(1, Math.ceil((stopMs - nowMs) / 60_000));
  const progressPct = Math.min(100, Math.max(0, Math.round((elapsedMs / durationMs) * 100)));

  return {
    now: {
      title: currentTitle,
      start: new Date(startMs).toISOString(),
      stop: new Date(stopMs).toISOString(),
      remainingMin,
      progressPct,
      timeLabel: `${formatMadridTime(startMs)}–${formatMadridTime(stopMs)}`,
    },
    next: nextItem
      ? {
          title: nextItem.title,
          start: new Date(nextItem.startMs).toISOString(),
          timeLabel: formatMadridTime(nextItem.startMs),
        }
      : null,
  };
}

export async function getLiveTvEpg() {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  const [channelsRes, tdtRes, plutoRes] = await Promise.allSettled([
    getLiveTvChannels(),
    loadRawTdtEpgData(),
    loadPlutoEsTimelines(),
  ]);

  const channels =
    channelsRes.status === 'fulfilled' && Array.isArray(channelsRes.value?.channels)
      ? channelsRes.value.channels
      : [];
  const tdtData = tdtRes.status === 'fulfilled' ? tdtRes.value : null;
  const plutoData = plutoRes.status === 'fulfilled' ? plutoRes.value : null;

  const epg = {};

  for (const ch of channels) {
    // 1. Pluto TV ES channels
    if (ch.plutoId && plutoData?.byPlutoId) {
      const events = plutoData.byPlutoId.get(ch.plutoId);
      if (events && events.length) {
        const cur = events.find((e) => e.startMs <= nowMs && e.stopMs > nowMs);
        if (cur) {
          const nxt = events.find((e) => e.startMs >= cur.stopMs - 30_000 && e.startMs > cur.startMs) || null;
          epg[ch.id] = buildEpgEntry(nowMs, cur.title, cur.startMs, cur.stopMs, nxt);
          continue;
        }
      }
    }

    // 2. Spanish TDTChannels EPG
    if (ch.country === 'ES' && tdtData?.byId) {
      let events = null;
      if (ch.epgId) {
        events = tdtData.byId.get(String(ch.epgId).toLowerCase()) || null;
      }
      if (!events) {
        const norm = normalizeAlertText(ch.name);
        events = tdtData.byNormName?.get(norm) || null;
      }
      if (events && events.length) {
        const cur = events.find((e) => e.hi <= nowSec && e.hf > nowSec);
        if (cur) {
          const nxtRaw = events.find((e) => e.hi >= cur.hf - 30 && e.hi > cur.hi) || null;
          epg[ch.id] = buildEpgEntry(
            nowMs,
            cur.title,
            cur.hi * 1000,
            cur.hf * 1000,
            nxtRaw ? { title: nxtRaw.title, startMs: nxtRaw.hi * 1000 } : null
          );
        }
      }
    }
  }

  return {
    ok: true,
    updatedAt: new Date(nowMs).toISOString(),
    count: Object.keys(epg).length,
    epg,
  };
}

const SCAN_TTL_MS = 30 * 60 * 1000; // 30 minutes
let scanCache = { fetchedAt: 0, data: null };
let scanInFlight = null;

async function probeStreamUrl(rawUrl) {
  const startedAt = Date.now();
  try {
    let url = rawUrl;
    const plutoMatch = String(rawUrl || '').match(/^\/api\/live-tv\/pluto\/(es|de|latam)\/([0-9a-f]{24})\/master\.m3u8$/i);
    if (plutoMatch) {
      url = await resolvePlutoMasterUrl(plutoMatch[1], plutoMatch[2]);
    }
    const resp = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'KI-Film-Scout-Player/1.0',
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
      },
      signal: AbortSignal.timeout(3_000),
    });

    if (!resp.ok) {
      try { await resp.body?.cancel(); } catch {}
      return { ok: false, status: resp.status, latencyMs: Date.now() - startedAt };
    }

    const ct = String(resp.headers.get('content-type') || '').toLowerCase();
    let looksValid =
      ct.includes('mpegurl') ||
      ct.includes('m3u') ||
      ct.includes('video/') ||
      ct.includes('octet-stream') ||
      ct.includes('text/plain');

    if (!looksValid || ct.includes('text/') || ct.includes('html')) {
      const reader = resp.body?.getReader();
      if (reader) {
        try {
          const { value } = await reader.read();
          const head = value ? Buffer.from(value.subarray(0, 256)).toString('utf8') : '';
          await reader.cancel();
          if (head.includes('#EXTM3U')) {
            looksValid = true;
          } else if (/<html|<!doctype/i.test(head)) {
            looksValid = false;
          }
        } catch {
          try { await reader.cancel(); } catch {}
        }
      }
    } else {
      try { await resp.body?.cancel(); } catch {}
    }

    return {
      ok: looksValid,
      status: resp.status,
      latencyMs: Date.now() - startedAt,
    };
  } catch {
    return { ok: false, status: 0, latencyMs: Date.now() - startedAt };
  }
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

export async function scanLiveTvChannels({ force = false } = {}) {
  const now = Date.now();
  if (!force && scanCache.data && now - scanCache.fetchedAt < SCAN_TTL_MS) {
    return { ...scanCache.data, cached: true };
  }

  if (scanInFlight && !force) {
    return scanInFlight;
  }

  const task = (async () => {
    if (force) {
      channelsCache = { fetchedAt: 0, data: null };
    }
    const listData = await getLiveTvChannels();
    const allChannels = Array.isArray(listData.channels) ? listData.channels : [];
    const esPool = allChannels.filter((c) => c.country === 'ES').slice(0, 26);
    const dePool = allChannels.filter((c) => c.country === 'DE').slice(0, 20);
    const toScan = [...esPool, ...dePool];

    const probed = await runWithConcurrency(toScan, 10, async (ch) => {
      const res = await probeStreamUrl(ch.streamUrl);
      return { ch, res };
    });

    const reachable = [];
    for (const item of probed) {
      if (item && item.res.ok) {
        reachable.push({
          ...item.ch,
          reachable: true,
          latencyMs: item.res.latencyMs,
        });
      }
    }

    const finishedAt = Date.now();
    const payload = {
      ok: true,
      scanned: toScan.length,
      reachableCount: reachable.length,
      totalAvailable: allChannels.length,
      counts: {
        ES: reachable.filter((c) => c.country === 'ES').length,
        DE: reachable.filter((c) => c.country === 'DE').length,
      },
      cached: false,
      scannedAt: new Date(finishedAt).toISOString(),
      channels: reachable,
    };

    if (reachable.length > 0) {
      scanCache = { fetchedAt: finishedAt, data: payload };
    }
    return payload;
  })();

  scanInFlight = task;
  try {
    return await task;
  } finally {
    if (scanInFlight === task) scanInFlight = null;
  }
}

// --- Safe M3U URL Fetch Proxy ---
function isBlockedHost(hostname) {
  const lower = String(hostname || '').toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === '0.0.0.0' ||
    lower === '::1'
  ) {
    return true;
  }
  if (net.isIP(lower)) {
    if (
      lower.startsWith('127.') ||
      lower.startsWith('10.') ||
      lower.startsWith('192.168.') ||
      lower.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(lower) ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80')
    ) {
      return true;
    }
  }
  return false;
}

export async function fetchExternalM3u(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, status: 400, error: 'Ungültige URL.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, status: 400, error: 'Nur http:// oder https:// URLs sind erlaubt.' };
  }
  if (isBlockedHost(parsed.hostname)) {
    return { ok: false, status: 400, error: 'Lokale oder interne Adressen sind nicht erlaubt.' };
  }

  try {
    const resp = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'KI-Film-Scout-Player/1.0' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) {
      return { ok: false, status: 502, error: `Playlist konnte nicht geladen werden (HTTP ${resp.status}).` };
    }
    const reader = resp.body?.getReader();
    if (!reader) {
      const text = await resp.text();
      return { ok: true, content: text.slice(0, 1_000_000) };
    }
    const chunks = [];
    let total = 0;
    const MAX_BYTES = 1_000_000;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        chunks.push(value.subarray(0, value.byteLength - (total - MAX_BYTES)));
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
    const content = Buffer.concat(chunks).toString('utf8');
    return { ok: true, content };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: `Fehler beim Laden der Playlist: ${err?.message || 'Timeout'}`,
    };
  }
}


// --- Clean show base title for 🔔 Erinnern alerts ---
function extractCleanShowTitle(rawTitle) {
  if (!rawTitle || typeof rawTitle !== 'string') return '';
  let t = rawTitle.trim();
  // Strip common episode/season suffixes: ": T3 Ep. 4", " - Temporada 2", "(T1)", "Ep. 12", "Capítulo 5"
  t = t
    .replace(/\s*[:\-–—]\s*(?:T\d+|Temp(?:orada)?\.?\s*\d+|Ep(?:isodio)?\.?\s*\d+|Cap(?:[ií]tulo)?\.?\s*\d+|S\d+E\d+).*$/i, '')
    .replace(/\s*\((?:T\d+|Temp\.?\s*\d+|Ep\.?\s*\d+|S\d+E\d+|\d{4})\)\s*$/i, '')
    .replace(/\s+(?:T\d+\s*E\d+|S\d+E\d+|Ep\.?\s*\d+|Cap\.?\s*\d+)\s*$/i, '')
    .trim();
  // If colon separates series name from episode subtitle and series name is >= 5 chars, keep series name
  const colonIdx = t.indexOf(':');
  if (colonIdx >= 5 && colonIdx < t.length - 2) {
    const left = t.slice(0, colonIdx).trim();
    if (left.length >= 5) t = left;
  }
  return t.slice(0, 72) || rawTitle.trim().slice(0, 72);
}

// --- Tonight / Next 6h EPG across DMAX, Pluto ES Crime & Spanish TDT channels ---
export async function getLiveTvTonight({ hours = 6 } = {}) {
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const clampedHours = Math.min(12, Math.max(2, Number(hours) || 6));
  const horizonMs = nowMs + clampedHours * 3600_000;
  const horizonSec = Math.floor(horizonMs / 1000);

  const [channelsRes, tdtRes, plutoRes] = await Promise.allSettled([
    getLiveTvChannels(),
    loadRawTdtEpgData(),
    loadPlutoEsTimelines(),
  ]);

  const channels =
    channelsRes.status === 'fulfilled' && Array.isArray(channelsRes.value?.channels)
      ? channelsRes.value.channels
      : [];
  const tdtData = tdtRes.status === 'fulfilled' ? tdtRes.value : null;
  const plutoData = plutoRes.status === 'fulfilled' ? plutoRes.value : null;

  const items = [];
  const seenKeys = new Set();

  const pushProgram = ({
    channelId,
    channelName,
    channelLogo,
    category,
    country,
    playable,
    externalUrl,
    title,
    startMs,
    stopMs,
    priority,
  }) => {
    if (!title || !Number.isFinite(startMs) || !Number.isFinite(stopMs)) return;
    if (stopMs <= nowMs || startMs > horizonMs) return;
    const dedupKey = `${channelId}-${Math.round(startMs / 60000)}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);

    const isLive = startMs <= nowMs && stopMs > nowMs;
    const durationMin = Math.max(1, Math.round((stopMs - startMs) / 60_000));
    const remainingMin = isLive ? Math.max(1, Math.ceil((stopMs - nowMs) / 60_000)) : durationMin;
    const progressPct = isLive
      ? Math.min(100, Math.max(0, Math.round(((nowMs - startMs) / Math.max(60_000, stopMs - startMs)) * 100)))
      : 0;

    items.push({
      id: `tonight-${channelId}-${Math.round(startMs / 1000)}`,
      channelId,
      channelName,
      channelLogo: channelLogo || '',
      category,
      country: country || 'ES',
      playable: Boolean(playable),
      externalUrl: externalUrl || '',
      title,
      cleanTitle: extractCleanShowTitle(title),
      start: new Date(startMs).toISOString(),
      stop: new Date(stopMs).toISOString(),
      startMs,
      stopMs,
      timeLabel: `${formatMadridTime(startMs)}–${formatMadridTime(stopMs)}`,
      startLocal: formatMadridTime(startMs),
      isLive,
      durationMin,
      remainingMin,
      progressPct,
      _priority: priority ?? 50,
    });
  };

  // 1. DMAX España from TDTChannels EPG
  if (Array.isArray(tdtData?.dmaxEvents)) {
    for (const ev of tdtData.dmaxEvents) {
      if (ev.hf <= nowSec || ev.hi > horizonSec) continue;
      pushProgram({
        channelId: 'dmax-es',
        channelName: 'DMAX España',
        channelLogo: '',
        category: 'DMAX',
        country: 'ES',
        playable: false,
        externalUrl: 'https://tivify.tv/inicio',
        title: ev.title,
        startMs: ev.hi * 1000,
        stopMs: ev.hf * 1000,
        priority: 1,
      });
    }
  }

  // 2. All 8 Spanish Pluto TV Crime channels + Spanish TDTChannels EPG channels
  for (const ch of channels) {
    if (ch.plutoId && plutoData?.byPlutoId) {
      const events = plutoData.byPlutoId.get(ch.plutoId);
      if (events && events.length) {
        for (const ev of events) {
          if (ev.stopMs <= nowMs || ev.startMs > horizonMs) continue;
          pushProgram({
            channelId: ch.id,
            channelName: ch.name,
            channelLogo: ch.logo || '',
            category: 'Crime & Polizei',
            country: 'ES',
            playable: true,
            title: ev.title,
            startMs: ev.startMs,
            stopMs: ev.stopMs,
            priority: 10,
          });
        }
      }
      continue;
    }

    if (ch.country === 'ES' && tdtData?.byId) {
      let events = null;
      if (ch.epgId) {
        events = tdtData.byId.get(String(ch.epgId).toLowerCase()) || null;
      }
      if (!events) {
        const norm = normalizeAlertText(ch.name);
        events = tdtData.byNormName?.get(norm) || null;
      }
      if (events && events.length) {
        for (const ev of events) {
          if (ev.hf <= nowSec || ev.hi > horizonSec) continue;
          pushProgram({
            channelId: ch.id,
            channelName: ch.name,
            channelLogo: ch.logo || '',
            category: ch.category || 'Vollprogramm',
            country: 'ES',
            playable: true,
            title: ev.title,
            startMs: ev.hi * 1000,
            stopMs: ev.hf * 1000,
            priority: ch.category === 'Kino & Serien' ? 20 : ch.category === 'Vollprogramm' ? 25 : 35,
          });
        }
      }
    }
  }

  // Sort: live items first (by priority then startMs), then upcoming chronologically (startMs asc, then priority)
  items.sort((a, b) => {
    if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
    if (a.isLive && b.isLive) {
      if (a._priority !== b._priority) return a._priority - b._priority;
      return a.startMs - b.startMs;
    }
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    return a._priority - b._priority;
  });

  const cleaned = items.slice(0, 180).map(({ _priority, startMs, stopMs, ...rest }) => rest);

  return {
    ok: true,
    updatedAt: new Date(nowMs).toISOString(),
    hours: clampedHours,
    count: cleaned.length,
    items: cleaned,
  };
}

// --- Live-verified Spanish learning radio stations (HTTPS from TDTChannels radio.json) ---
const SPANISH_LEARNING_RADIO_STATIONS = [
  {
    id: 'radio-rne-nacional',
    name: 'RNE Radio Nacional',
    category: 'Nachrichten & Talk',
    description: 'Klar gesprochenes Hochspanisch, Nachrichten, Interviews & Reportagen.',
    learningTip: 'Ideal für deutliches Standard-Spanisch',
    streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r1_main.m3u8',
    format: 'm3u8',
    logo: 'https://graph.facebook.com/radionacionalrne/picture?width=200&height=200',
  },
  {
    id: 'radio-rne-5',
    name: 'RNE Radio 5 Todo Noticias',
    category: '24h Nachrichten',
    description: 'Nachrichten rund um die Uhr – kurz, prägnant und sehr deutlich artikuliert.',
    learningTip: 'Perfekt bei 0.85× zum Hörverstehen',
    streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r5_madrid_main.m3u8',
    format: 'm3u8',
    logo: 'https://pbs.twimg.com/profile_images/2116820353640964096/JDGVKMUL_200x200.jpg',
  },
  {
    id: 'radio-cadena-ser',
    name: 'Cadena SER',
    category: 'Talk & Aktuelles',
    description: 'Spaniens größtes Talk- & Nachrichtenradio mit lebhaften Gesprächen.',
    learningTip: 'Natürliches Alltagsspanisch & Diskussionen',
    streamUrl: 'https://playerservices.streamtheworld.com/api/livestream-redirect/CADENASERAAC.aac',
    format: 'aac',
    logo: 'https://graph.facebook.com/cadenaser/picture?width=200&height=200',
  },
  {
    id: 'radio-onda-cero',
    name: 'Onda Cero',
    category: 'Talk & Magazin',
    description: 'Aktuelle Themen, Interviews, Kultur & Unterhaltung aus ganz Spanien.',
    learningTip: 'Abwechslungsreicher Wortschatz',
    streamUrl: 'https://radio-atres-live.ondacero.es/api/livestream-redirect/OCAAC.aac',
    format: 'aac',
    logo: 'https://graph.facebook.com/ondacero/picture?width=200&height=200',
  },
  {
    id: 'radio-cope',
    name: 'COPE',
    category: 'Nachrichten & Debatte',
    description: 'Nachrichten, Meinungen, Talkshows & spanische Sportberichterstattung.',
    learningTip: 'Schnelles, authentisches Gesprächstempo',
    streamUrl: 'https://flucast09-h-cloud.flumotion.com/cope/net1.aac',
    format: 'aac',
    logo: 'https://graph.facebook.com/COPE/picture?width=200&height=200',
  },
  {
    id: 'radio-esradio',
    name: 'esRadio',
    category: 'Politik & Kultur',
    description: 'Debatten, Zeitgeschehen, Geschichte & ausführliche Studiogespräche.',
    learningTip: 'Gut verständliche Diskussionen',
    streamUrl: 'https://libertaddigital-radio-live1.flumotion.com/libertaddigital/ld-live1-high.aac',
    format: 'aac',
    logo: 'https://graph.facebook.com/esradio/picture?width=200&height=200',
  },
  {
    id: 'radio-rne-3',
    name: 'RNE Radio 3',
    category: 'Kultur, Film & Musik',
    description: 'Kino, Serien, Popkultur & Indie-Musik – modernes, lockeres Spanisch.',
    learningTip: 'Lockeres Spanisch rund um Film & Kultur',
    streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r3_main.m3u8',
    format: 'm3u8',
    logo: 'https://graph.facebook.com/radio3/picture?width=200&height=200',
  },
  {
    id: 'radio-rne-clasica',
    name: 'RNE Radio Clásica',
    category: 'Klassik & Moderation',
    description: 'Ruhige, gepflegte Moderationen zwischen klassischer Musik.',
    learningTip: 'Entspanntes Zuhören ohne Hektik',
    streamUrl: 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r2_main.m3u8',
    format: 'm3u8',
    logo: 'https://graph.facebook.com/radioclasicartve/picture?width=200&height=200',
  },
];

export function getSpanishRadioStations() {
  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    count: SPANISH_LEARNING_RADIO_STATIONS.length,
    stations: SPANISH_LEARNING_RADIO_STATIONS,
  };
}
