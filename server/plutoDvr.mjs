const MAX_BUFFER_SEC = 6 * 60;
const MAX_AGE_MS = 11 * 60 * 1000;

export function decodePlutoPath(url) {
  let value = String(url || '');
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(value);
      if (next === value) break;
      value = next;
    } catch {
      break;
    }
  }
  return value;
}

// MP4-to-TS packaging is generic. Only remove it when the embedded path
// identifies an ad or a known Pluto filler clip.
export function isPlutoBreakSegment(url) {
  let pathname = String(url || '');
  try { pathname = new URL(pathname).pathname; } catch { /* keep raw value */ }
  const p = decodePlutoPath(pathname);
  return /plutotv_error_30|plutotv_ad_bumper/i.test(p)
    || /(?:^|\/|\()\d+_ad\/creative\//i.test(p);
}

function absolute(uri, base) {
  return new URL(uri, base).toString();
}

export function parsePlutoPlaylist(body, baseUrl) {
  const lines = String(body || '').split(/\r?\n/);
  let sequence = 0;
  let version = 3;
  let target = 5;
  let key = null;
  let map = null;
  let pdt = null;
  let discontinuity = false;
  let extinf = null;
  let extra = [];
  let unsupported = false;
  const segments = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      sequence = Number(line.slice(line.indexOf(':') + 1)) || 0;
    } else if (line.startsWith('#EXT-X-VERSION:')) {
      version = Number(line.split(':')[1]) || 3;
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      target = Number(line.split(':')[1]) || 5;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      key = line.replace(/URI="([^"]+)"/g, (_m, uri) => 'URI="' + absolute(uri, baseUrl) + '"');
      if (/METHOD=NONE/.test(key)) key = null;
    } else if (line.startsWith('#EXT-X-MAP:')) {
      map = line.replace(/URI="([^"]+)"/g, (_m, uri) => 'URI="' + absolute(uri, baseUrl) + '"');
    } else if (line === '#EXT-X-DISCONTINUITY') {
      discontinuity = true;
    } else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) {
      const parsed = Date.parse(line.slice('#EXT-X-PROGRAM-DATE-TIME:'.length));
      pdt = Number.isFinite(parsed) ? parsed : null;
    } else if (line.startsWith('#EXTINF:')) {
      extinf = line;
    } else if (line.startsWith('#EXT-X-BYTERANGE') || line.startsWith('#EXT-X-PART')) {
      unsupported = true;
    } else if (line === '#EXT-X-GAP') {
      extra.push(line);
    } else if (!line.startsWith('#')) {
      const duration = extinf ? parseFloat(extinf.slice(8)) : target;
      const upstreamSeq = sequence + segments.length;
      let segmentKey = key;
      // An implicit AES-128 IV is derived from the upstream media sequence.
      // Make it explicit because the DVR playlist uses its own sequence.
      if (segmentKey && /METHOD=AES-128(?:,|$)/.test(segmentKey) && !/[,:]IV=/.test(segmentKey)) {
        segmentKey += ',IV=0x' + upstreamSeq.toString(16).padStart(32, '0');
      }
      segments.push({
        url: absolute(line, baseUrl),
        extinf: extinf || '#EXTINF:' + duration + ',',
        duration: Number.isFinite(duration) ? duration : target,
        key: segmentKey,
        map,
        pdt,
        discontinuity,
        extra,
        upstreamSeq,
      });
      if (pdt !== null) pdt += (Number.isFinite(duration) ? duration : target) * 1000;
      discontinuity = false;
      extinf = null;
      extra = [];
    }
  }
  return { version, target, segments, unsupported };
}

export function createPlutoBuffer() {
  return {
    segments: [],
    mediaSequence: 0,
    discontinuitySequence: 0,
    version: 3,
    target: 5,
    seen: new Map(),
    lastPdtEnd: null,
    lastUpstream: null,
    pendingDiscontinuity: false,
    initialized: false,
    updatedAt: 0,
    breakSince: null,
  };
}

function remember(buffer, id) {
  buffer.seen.set(id, true);
  while (buffer.seen.size > 600) {
    buffer.seen.delete(buffer.seen.keys().next().value);
  }
}

function segmentIds(seg, session) {
  const ids = [];
  const isBreak = isPlutoBreakSegment(seg.url);
  if (!isBreak) ids.push('url:' + seg.url);
  if (seg.pdt !== null) ids.push('pdt:' + seg.url + '|' + Math.round(seg.pdt));
  if (session) ids.push('seq:' + session + '|' + seg.upstreamSeq + '|' + seg.url);
  return ids;
}

export function ingestPlutoPlaylist(buffer, parsed, { session = '', now = Date.now(), peer = null } = {}) {
  const incoming = parsed.segments;
  if (!incoming.length) return 0;

  buffer.version = Math.max(buffer.version, parsed.version);
  buffer.target = Math.max(buffer.target, parsed.target);

  let start = 0;
  let matched = -1;
  for (let i = 0; i < incoming.length; i++) {
    if (segmentIds(incoming[i], session).some((id) => buffer.seen.has(id))) matched = i;
  }

  let gap = false;
  if (matched >= 0) {
    start = matched + 1;
  } else if (buffer.initialized) {
    gap = true;
    // Ignore an older overlapping playlist from a different Pluto session.
    if (buffer.lastPdtEnd !== null) {
      start = incoming.findIndex((s) => s.pdt === null || s.pdt + s.duration * 1000 > buffer.lastPdtEnd + 1000);
      if (start < 0) start = incoming.length;
    }
  }

  if (!buffer.initialized && peer && peer.segments.length) {
    const first = incoming.find((s) => !isPlutoBreakSegment(s.url)) || incoming[0];
    if (first.pdt !== null) {
      let best = -1;
      let distance = Infinity;
      peer.segments.forEach((s, i) => {
        if (s.pdt === null) return;
        const d = Math.abs(s.pdt - first.pdt);
        if (d < distance) { distance = d; best = i; }
      });
      if (best >= 0 && distance <= 10000) {
        buffer.mediaSequence = peer.mediaSequence + best;
        buffer.discontinuitySequence = peer.discontinuitySequence
          + peer.segments.slice(1, best + 1).filter((s) => s.discontinuity).length;
      } else {
        buffer.mediaSequence = peer.mediaSequence + peer.segments.length;
        buffer.discontinuitySequence = peer.discontinuitySequence
          + peer.segments.slice(1).filter((s) => s.discontinuity).length;
      }
    }
  }

  if (gap) buffer.pendingDiscontinuity = true;
  let added = 0;

  for (let i = 0; i < start; i++) {
    for (const id of segmentIds(incoming[i], session)) remember(buffer, id);
  }

  for (let i = start; i < incoming.length; i++) {
    const seg = incoming[i];
    for (const id of segmentIds(seg, session)) remember(buffer, id);
    if (seg.pdt !== null) buffer.lastPdtEnd = seg.pdt + seg.duration * 1000;

    const isBreak = isPlutoBreakSegment(seg.url);
    const hasMovie = buffer.segments.some((s) => !s.isBreak);
    if (isBreak) {
      if (buffer.breakSince === null) buffer.breakSince = now;
    } else {
      buffer.breakSince = null;
    }

    // Keep the stream moving if Pluto broadcasts an unusually long break.
    const longBreak = isBreak && buffer.breakSince !== null && now - buffer.breakSince > 4 * 60 * 1000;
    if (isBreak && hasMovie && !longBreak) {
      buffer.pendingDiscontinuity = true;
      continue;
    }

    const previous = buffer.segments.at(-1);
    const disc = Boolean(seg.discontinuity || buffer.pendingDiscontinuity
      || (previous && previous.map !== seg.map));
    buffer.pendingDiscontinuity = false;
    let timelinePdt = seg.pdt;
    if (previous && !disc && previous.timelinePdt != null) {
      timelinePdt = previous.timelinePdt + previous.duration * 1000;
    }
    buffer.segments.push({
      url: seg.url,
      timelinePdt,
      extinf: seg.extinf,
      duration: seg.duration,
      key: seg.key,
      map: seg.map,
      pdt: seg.pdt,
      discontinuity: buffer.segments.length === 0 ? false : disc,
      extra: seg.extra,
      isBreak,
      addedAt: now,
    });
    buffer.target = Math.max(buffer.target, Math.round(seg.duration));
    added++;
  }

  buffer.initialized = true;
  buffer.updatedAt = now;
  // Filler passed through before any movie arrived is no longer needed
  // once the movie starts. Remove it from the head, keeping sequences monotonic.
  if (buffer.segments.some((s) => !s.isBreak)) {
    while (buffer.segments.length > 1 && buffer.segments[0].isBreak) {
      removeFirstSegment(buffer);
    }
  }
  trimPlutoBuffer(buffer, now);
  return added;
}

function removeFirstSegment(buffer) {
  const first = buffer.segments.shift();
  buffer.mediaSequence++;
  if (buffer.segments[0]?.discontinuity) {
    buffer.discontinuitySequence++;
    buffer.segments[0].discontinuity = false;
  }
  return first;
}

export function trimPlutoBuffer(buffer, now = Date.now()) {
  let total = buffer.segments.reduce((sum, s) => sum + s.duration, 0);
  while (buffer.segments.length > 3) {
    const first = buffer.segments[0];
    if (total <= MAX_BUFFER_SEC && now - first.addedAt <= MAX_AGE_MS) break;
    removeFirstSegment(buffer);
    total -= first.duration;
  }
}

export function renderPlutoBuffer(buffer, { wall = false } = {}) {
  let segments = buffer.segments;
  let mediaSequence = buffer.mediaSequence;
  let discontinuitySequence = buffer.discontinuitySequence;
  if (wall && segments.length > 6) {
    // Preview tiles only need a short window close to the live edge.
    let first = segments.length - 6;
    mediaSequence += first;
    discontinuitySequence += segments.slice(1, first + 1).filter((s) => s.discontinuity).length;
    segments = segments.slice(first);
  }
  const out = [
    '#EXTM3U',
    '#EXT-X-VERSION:' + buffer.version,
    '#EXT-X-TARGETDURATION:' + Math.ceil(buffer.target),
    '#EXT-X-DISCONTINUITY-SEQUENCE:' + discontinuitySequence,
    '#EXT-X-MEDIA-SEQUENCE:' + mediaSequence,
  ];
  const total = segments.reduce((sum, s) => sum + s.duration, 0);
  if (wall) {
    if (total >= 20) out.push('#EXT-X-START:TIME-OFFSET=-15,PRECISE=NO');
  } else if (total >= 60) {
    const offset = Math.round(Math.max(5, total * 0.15));
    out.push('#EXT-X-START:TIME-OFFSET=-' + offset + ',PRECISE=YES');
  }
  let lastKey;
  let lastMap;
  segments.forEach((seg, i) => {
    if (i > 0 && seg.discontinuity) out.push('#EXT-X-DISCONTINUITY');
    if (seg.key !== lastKey) {
      if (seg.key) out.push(seg.key);
      else if (lastKey) out.push('#EXT-X-KEY:METHOD=NONE');
      lastKey = seg.key;
    }
    if (seg.map && seg.map !== lastMap) out.push(seg.map);
    lastMap = seg.map;
    // Pluto timestamps can jitter between polls. Give the player one stable
    // anchor at the beginning and after each discontinuity.
    if (i === 0 || seg.discontinuity) {
      const pdt = seg.timelinePdt != null ? seg.timelinePdt : seg.pdt;
      if (pdt !== null && pdt !== undefined) {
        out.push('#EXT-X-PROGRAM-DATE-TIME:' + new Date(pdt).toISOString());
      }
    }
    out.push(...seg.extra);
    out.push(seg.extinf);
    out.push(seg.url);
  });
  return out.join('\n') + '\n';
}
