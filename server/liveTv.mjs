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
    // Short numeric keywords like "061" / "062" require word boundary match
    if (/^\d{2,4}$/.test(kw)) {
      const re = new RegExp(`(?:^|\\s)${kw}(?:\\s|$)`);
      if (re.test(hayTitle) || re.test(hayFull)) {
        return alert;
      }
      continue;
    }
    if (hayTitle.includes(kw)) return alert;
    // Also match without leading numeric code e.g. "091: Alerta Policía" -> "alerta policia"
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

// --- DMAX EPG (15 min cache) ---
const EPG_TTL_MS = 15 * 60 * 1000;
let epgCache = { fetchedAt: 0, events: null, source: 'tdtchannels', channelName: 'DMax.TV' };

async function loadRawDmaxEvents() {
  const now = Date.now();
  if (epgCache.events && now - epgCache.fetchedAt < EPG_TTL_MS) {
    return epgCache;
  }
  const resp = await fetch('https://www.tdtchannels.com/epg/TV.json', {
    headers: { 'User-Agent': 'KI-Film-Scout-Player/1.0' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    throw new Error(`TDTChannels EPG HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if (!Array.isArray(data)) {
    throw new Error('Unexpected EPG JSON format');
  }
  const entry = data.find(
    (c) =>
      c &&
      (String(c.name || '').toLowerCase() === 'dmax.tv' ||
        /\bdmax\b/i.test(String(c.name || '')))
  );
  if (!entry || !Array.isArray(entry.events)) {
    throw new Error('DMAX entry not found in TDTChannels EPG');
  }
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

  epgCache = {
    fetchedAt: now,
    events: sorted,
    source: 'tdtchannels',
    channelName: entry.name || 'DMax.TV',
  };
  return epgCache;
}

export async function getDmaxEpg(alerts) {
  const updatedAt = new Date().toISOString();
  try {
    const cached = await loadRawDmaxEvents();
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

    const currentRaw = cached.events.find((ev) => ev.hi <= nowSec && ev.hf > nowSec) || null;
    const futureRaw = cached.events.filter((ev) => ev.hi > nowSec && ev.hi <= horizonSec);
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
      source: cached.source,
      channelName: cached.channelName,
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
  /^la\s*1/i,
  /^la\s*2/i,
  /^24h/i,
  /^teledeporte/i,
  /^clan/i,
  /^telemadrid/i,
  /^laotra/i,
  /^canal\s*sur/i,
  /^tv3|^3cat|^324|^esport3/i,
  /^arag[oó]n\s*tv/i,
  /^etb/i,
  /^tvg/i,
  /^[àa]\s*punt/i,
  /^cmm/i,
  /^televisi[oó]n\s*canaria/i,
  /^ib3/i,
  /^tpa/i,
  /^rtpa/i,
  /^trece/i,
  /^el\s*toro/i,
  /^bom\s*cine/i,
];

const DE_PRIORITY_NAMES = [
  /^das\s*erste|^ard/i,
  /^zdf$/i,
  /^zdf\s*neo/i,
  /^zdf\s*info/i,
  /^arte/i,
  /^3sat/i,
  /^phoenix/i,
  /^tagesschau/i,
  /^one$/i,
  /^kika/i,
  /^br\s*fernsehen|^br\s/i,
  /^wdr/i,
  /^ndr/i,
  /^swr/i,
  /^mdr/i,
  /^hr[-\s]/i,
  /^rbb/i,
  /^sr\s*fernsehen/i,
  /^ard[-\s]alpha/i,
  /^welt/i,
  /^euronews/i,
  /^dw\s|^deutsche\s*welle/i,
  /^deluxe\s*music/i,
];

function scoreName(name, regexList) {
  for (let i = 0; i < regexList.length; i++) {
    if (regexList[i].test(name)) return 100 - i;
  }
  return 0;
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
        category: groupMatch ? groupMatch[1].trim() : country === 'DE' ? 'Deutschland' : 'Live-TV',
      };
    } else if (!line.startsWith('#') && currentMeta) {
      if (line.startsWith('https://') && /\.m3u8(\?|$)/i.test(line)) {
        items.push({
          id: `${country.toLowerCase()}-${items.length}-${normalizeAlertText(currentMeta.name).replace(/\s+/g, '-').slice(0, 28)}`,
          name: currentMeta.name || 'Unbenannter Sender',
          country,
          category: currentMeta.category || (country === 'DE' ? 'Deutschland' : 'Spanien'),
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
    logo: 'https://images.pluto.tv/channels/61bb2814ac085a00074309a6/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/unidad-de-investigacion',
  },
  {
    id: 'es-pluto-true-crime',
    plutoId: '64a3f200f238ce0008d47247',
    name: 'Pluto TV True Crime',
    logo: 'https://images.pluto.tv/channels/64a3f200f238ce0008d47247/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/pluto-tv-true-crime-es',
  },
  {
    id: 'es-pluto-archivos-forenses',
    plutoId: '5f984f4a09e92d0007d74647',
    name: 'Archivos Forenses',
    logo: 'https://images.pluto.tv/channels/5f984f4a09e92d0007d74647/colorLogoPNG_1763542909820.png',
    webUrl: 'https://pluto.tv/es/live-tv/archivos-forenses',
  },
  {
    id: 'es-pluto-crimen-historia',
    plutoId: '64ddcbb14c5ed80008fad416',
    name: 'Crimen & Historia',
    logo: 'https://images.pluto.tv/channels/64ddcbb14c5ed80008fad416/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/crimen-and-historia',
  },
  {
    id: 'es-pluto-archivos-fbi',
    plutoId: '5f1acbed25948a0007ffbe65',
    name: 'Los archivos del FBI',
    logo: 'https://images.pluto.tv/channels/5f1acbed25948a0007ffbe65/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/los-archivos-del-fbi',
  },
  {
    id: 'es-pluto-nuevos-detectives',
    plutoId: '5f1acba0d1f6340007db8843',
    name: 'Los nuevos detectives',
    logo: 'https://images.pluto.tv/channels/5f1acba0d1f6340007db8843/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/los-nuevos-detectives',
  },
  {
    id: 'es-pluto-cops',
    plutoId: '6554bd45aa9ffb00088e5589',
    name: 'COPS (Pluto ES)',
    logo: 'https://images.pluto.tv/channels/6554bd45aa9ffb00088e5589/colorLogoPNG.png',
    webUrl: 'https://pluto.tv/es/live-tv/cops-es',
  },
  {
    id: 'es-pluto-el-comisario',
    plutoId: '60c343007bcabe0007242aa6',
    name: 'El Comisario',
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
      const normKey = normalizeAlertText(name);
      if (seenNames.has(normKey)) continue;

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
      const geoPenalty = ch.extra_info?.some((x) => /geo/i.test(String(x))) ? -5 : 0;

      candidates.push({
        score: nameScore + ambitBoost + geoPenalty,
        channel: {
          id: `es-${normKey.replace(/\s+/g, '-').slice(0, 36)}`,
          name,
          country: 'ES',
          category: ambitName,
          logo: typeof ch.logo === 'string' && ch.logo.startsWith('https://') ? ch.logo : '',
          streamUrl: m3u8Opts[0].url,
          webUrl: typeof ch.web === 'string' && ch.web.startsWith('http') ? ch.web : '',
          source: 'TDTChannels',
        },
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.channel.name.localeCompare(b.channel.name, 'es'));
  const tdtTop = candidates.slice(0, 36).map((c) => c.channel);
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
        const key = normalizeAlertText(ch.name);
        if (!key || seenNames.has(key)) continue;
        seenNames.add(key);
        ch.source = src.name;
        scored.push({ score: scoreName(ch.name, DE_PRIORITY_NAMES), channel: ch });
      }
      scored.sort((a, b) => b.score - a.score || a.channel.name.localeCompare(b.channel.name, 'de'));
      return scored.slice(0, 25).map((s) => s.channel);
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
