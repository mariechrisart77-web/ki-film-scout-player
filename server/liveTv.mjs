import net from 'node:net';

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
];

const DE_PRIORITY_NAMES = [
  /^das\s*erste|^ard$/i,
  /^zdf$/i,
  /^zdf\s*neo/i,
  /^zdf\s*info/i,
  /^arte$/i,
  /^3sat$/i,
  /^phoenix$/i,
  /^tagesschau/i,
  /^welt$/i,
  /^one$/i,
  /^kika$/i,
  /^br\s*fernsehen|^br\b/i,
  /^wdr\b/i,
  /^ndr\b/i,
  /^swr\b/i,
  /^mdr\b/i,
  /^hr\b/i,
  /^rbb\b/i,
  /^sr\s*fernsehen/i,
  /^radio\s*bremen/i,
  /^ard[-\s]alpha/i,
  /^euronews/i,
  /^dw\b|^deutsche\s*welle/i,
  /^deluxe\s*music$/i,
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

function cleanGermanChannelName(rawName) {
  let name = String(rawName || '')
    .replace(/[\u24B6-\u24E9\u2460-\u2473]/g, '') // strip Ⓖ Ⓨ Ⓡ etc.
    .replace(/\s*\((geo|hd|sd|1080p|720p)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Normalize regional variants to clean single display names
  if (/^br\s+(nord|s[uü]d)/i.test(name)) return 'BR Fernsehen';
  if (/^mdr\s+(sachsen|th[uü]ringen)/i.test(name)) return 'MDR Fernsehen';
  if (/^ndr\s+(hamburg|niedersachsen|schleswig|mecklenburg)/i.test(name)) return 'NDR Fernsehen';
  if (/^rbb\s+(berlin|brandenburg)/i.test(name)) return 'rbb Fernsehen';
  if (/^swr\s+(baden|rheinland|bw|rp)/i.test(name)) return 'SWR Fernsehen';
  if (/^wdr\b/i.test(name)) return 'WDR Fernsehen';
  if (/^hr$/i.test(name)) return 'hr-fernsehen';
  return name;
}

function classifyGermanChannel(name) {
  const n = name.toLowerCase();
  if (/^das\s*erste|^ard$/i.test(n)) {
    return { category: 'Vollprogramm', description: 'Deutsches Hauptprogramm: Tatort, Filme, Shows & Tagesschau' };
  }
  if (/^zdf$/i.test(n)) {
    return { category: 'Vollprogramm', description: 'Deutsches Vollprogramm: Krimis, Filme, Dokus & heute' };
  }
  if (/^zdf\s*neo/i.test(n)) {
    return { category: 'Kino & Serien', description: 'Krimis, Serien, Spielfilme & Comedy (ZDF)' };
  }
  if (/^one$/i.test(n)) {
    return { category: 'Kino & Serien', description: 'Serien, Spielfilme & internationale Highlights (ARD)' };
  }
  if (/^zdf\s*info/i.test(n)) {
    return { category: 'Doku & Wissen', description: 'Dokus zu Geschichte, Crime, Gesellschaft & Wissenschaft' };
  }
  if (/^arte$/i.test(n)) {
    return { category: 'Doku & Wissen', description: 'Hochwertige Dokus, Arthouse-Kino & europäische Serien' };
  }
  if (/^3sat$/i.test(n)) {
    return { category: 'Doku & Wissen', description: 'Kultur, Wissenschaft, Dokus & anspruchsvolle Spielfilme' };
  }
  if (/^phoenix$/i.test(n)) {
    return { category: 'Doku & Wissen', description: 'Dokus, Reportagen, Politik & Live-Debatten' };
  }
  if (/^ard[-\s]alpha/i.test(n)) {
    return { category: 'Doku & Wissen', description: 'Wissen, Bildung, Wissenschaft & Natur-Dokus' };
  }
  if (/tagesschau|welt\b|euronews|n-tv|dw\b|deutsche\s*welle/i.test(n)) {
    return { category: 'Nachrichten', description: 'Deutsche Nachrichten, Eilmeldungen & Reportagen' };
  }
  if (/deluxe|schlager|music|musik|mtv/i.test(n)) {
    return { category: 'Musik & Kultur', description: 'Musikvideos & Musik-Shows rund um die Uhr' };
  }
  if (/^kika$/i.test(n)) {
    return { category: 'Vollprogramm', description: 'Kinder- & Familienprogramm von ARD und ZDF' };
  }
  if (/^(br|wdr|ndr|swr|mdr|hr|rbb|sr|radio\s*bremen)/i.test(n)) {
    return { category: 'Regional', description: 'Deutsches Drittes Programm: Dokus, Krimis & Regionales' };
  }
  return { category: 'Vollprogramm', description: 'Deutscher Free-TV-Livestream' };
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

function buildPlutoEsCrimeChannels() {
  const sid = 'b9e2b4b1-4b2c-4f2d-9c3d-1234567890ab';
  const did = 'a1c2d3e4-5f6a-4b7c-8d9e-0987654321fe';
  return PLUTO_ES_CRIME_CHANNELS.map((c) => ({
    id: c.id,
    name: c.name,
    country: 'ES',
    category: 'Crime & Polizei',
    description: c.description,
    plutoId: c.plutoId,
    logo: c.logo,
    streamUrl: `https://cfd-v4-service-channel-stitcher-use1-1.prd.pluto.tv/stitch/hls/channel/${c.plutoId}/master.m3u8?appName=web&appVersion=unknown&clientTime=0&deviceDNT=0&deviceId=${did}&deviceMake=Chrome&deviceModel=web&deviceType=web&deviceVersion=unknown&includeExtendedEvents=false&serverSideAds=false&sid=${sid}`,
    webUrl: c.webUrl,
    source: 'Pluto TV ES',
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
  return [...buildPlutoEsCrimeChannels(), ...tdtTop];
}

async function fetchGermanChannels() {
  const sources = [
    { url: 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_germany.m3u8', name: 'Free-TV/IPTV' },
    { url: 'https://iptv-org.github.io/iptv/countries/de.m3u', name: 'iptv-org' },
  ];

  for (const src of sources) {
    try {
      const resp = await fetch(src.url, {
        headers: { 'User-Agent': 'KI-Film-Scout-Player/1.0' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!resp.ok) continue;
      const text = await resp.text();
      const parsed = parseM3uPlaylist(text, 'DE');
      if (!parsed.length) continue;

      const seenNames = new Set();
      const scored = [];
      for (const ch of parsed) {
        const cleanName = cleanGermanChannelName(ch.name);
        const key = normalizeAlertText(cleanName);
        if (!key || seenNames.has(key)) continue;
        seenNames.add(key);
        const { category, description } = classifyGermanChannel(cleanName);
        scored.push({
          score: scoreName(cleanName, DE_PRIORITY_NAMES),
          channel: {
            ...ch,
            id: `de-${key.replace(/\s+/g, '-').slice(0, 36)}`,
            name: cleanName,
            category,
            description,
            source: src.name,
          },
        });
      }
      scored.sort((a, b) => b.score - a.score || a.channel.name.localeCompare(b.channel.name, 'de'));
      return scored.slice(0, 24).map((s) => s.channel);
    } catch (err) {
      console.warn(`DE playlist fetch failed (${src.name}):`, err?.message || err);
    }
  }
  return [];
}

export async function getLiveTvChannels() {
  const now = Date.now();
  if (channelsCache.data && now - channelsCache.fetchedAt < CHANNELS_TTL_MS) {
    return channelsCache.data;
  }

  const [esResult, deResult] = await Promise.allSettled([
    fetchSpanishChannels(),
    fetchGermanChannels(),
  ]);

  const esChannels = esResult.status === 'fulfilled' ? esResult.value : [];
  const deChannels = deResult.status === 'fulfilled' ? deResult.value : [];
  const channels = [...esChannels, ...deChannels];

  const payload = {
    ok: channels.length > 0,
    updatedAt: new Date(now).toISOString(),
    counts: {
      total: channels.length,
      ES: esChannels.length,
      DE: deChannels.length,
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

async function probeStreamUrl(url) {
  const startedAt = Date.now();
  try {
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
