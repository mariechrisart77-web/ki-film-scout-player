import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DMAX_YOUTUBE_EPISODES,
  type AdultRating,
  type AdultQuickFilter,
  type AlertChannel,
  type ChannelCountry,
  type EpornerCategory,
  type EpornerVideo,
  type DmaxEpgResponse,
  type DmaxYoutubeEpisode,
  type LiveChannel,
  type LiveChannelEpgEntry,
  type LiveChannelsResponse,
  type LiveTvEpgResponse,
  type LiveScanResponse,
  type ProgramAlert,
  type RadioStation,
  type RadioStationsResponse,
  type TonightEpgResponse,
  type TonightProgramItem,
} from '../model/liveTv';
import type { PlaybackProgressEntry } from '../model/film';
import { formatProgressTime, isResumableProgress, progressPercent } from '../lib/userStateStore';
import {
  fetchLiveTvScan,
  fetchServerAlerts,
  hasBeenNotified,
  hasLocalAlertsTouched,
  loadBrowserNotifyPref,
  loadCachedScanResult,
  loadCustomM3uChannels,
  loadLocalAlerts,
  markAsNotified,
  parseM3uText,
  postAlertAction,
  saveBrowserNotifyPref,
  saveCustomM3uChannels,
  saveLocalAlerts,
} from '../lib/liveTvStore';
import SmartPlayer from './SmartPlayer';
import LivePreviewCard from './LivePreviewCard';
import RadioPlayerPanel from './RadioPlayerPanel';
import LiveWallOverlay from './LiveWallOverlay';
import EpornerPlayer from './EpornerPlayer';
import EpornerSection, { DEFAULT_CATEGORIES, epornerRatingKey } from './EpornerSection';

const ADULT_QUICK_FILTERS: { id: AdultQuickFilter; label: string; cat: string }[] = [
  { id: 'all', label: 'Alle', cat: 'all' },
  { id: 'cuckold', label: 'Cuckold & Hotwife', cat: 'cuckold' },
  { id: 'bdsm', label: 'BDSM & Fetisch', cat: 'bdsm' },
  { id: 'hardcore', label: 'Hardcore', cat: 'hardcore' },
  { id: 'gay', label: 'Gay', cat: 'gay' },
];

function isRemovedAdultChannel(ch: LiveChannel): boolean {
  return ch.id === 'adult-lesbian-live' || /lesbian/i.test(ch.name || '');
}

type CountryFilter = 'ALL' | ChannelCountry | 'ADULT';

function isAdultChannel(ch: LiveChannel): boolean {
  if (ch.country === 'ADULT') return true;
  const cat = (ch.category || '').toLowerCase();
  const name = (ch.name || '').toLowerCase();
  return cat.includes('18+') || name.includes('18+');
}
type SortMode = 'category' | 'recommended' | 'favorites' | 'live-epg' | 'az';
type RemoteSubTab = 'channels' | 'tonight' | 'dmax' | 'radio' | 'alerts' | 'm3u';
type TonightFilter = 'ALL' | 'DMAX' | 'Crime & Polizei' | 'Kino & Serien' | 'Vollprogramm';

const CATEGORY_ORDER = [
  'Kino & Serien',
  'Crime & Polizei',
  'Action & Motor',
  'Nachrichten',
  'Doku & Wissen',
  'Vollprogramm',
  'Sport',
  'Regional',
  'Musik & Kultur',
  '18+ Live',
  '18+ (Test)',
  'Eigene',
];

const CATEGORY_ICON: Record<string, string> = {
  'Kino & Serien': '🎬',
  'Crime & Polizei': '🚔',
  'Action & Motor': '🔥',
  'Nachrichten': '📰',
  'Doku & Wissen': '🌍',
  'Vollprogramm': '📺',
  'Sport': '⚽',
  'Regional': '🗺️',
  'Musik & Kultur': '🎵',
  '18+ Live': '🔞',
  '18+ (Test)': '🔞',
  'Eigene': '📁',
};

const CATEGORY_SHORT: Record<string, string> = {
  'Kino & Serien': 'Kino',
  'Crime & Polizei': 'Crime',
  'Action & Motor': 'Action',
  'Nachrichten': 'News',
  'Doku & Wissen': 'Doku',
  'Vollprogramm': 'TV',
  'Sport': 'Sport',
  'Regional': 'Regional',
  'Musik & Kultur': 'Musik',
  '18+ Live': '18+',
  '18+ (Test)': '18+',
  'Eigene': 'Eigene',
};

function getCategoryIcon(cat: string): string {
  return CATEGORY_ICON[cat] || '📺';
}

function getCategoryShortLabel(cat: string): string {
  return CATEGORY_SHORT[cat] || cat;
}

function getCategoryRank(cat: string): number {
  const idx = CATEGORY_ORDER.indexOf(cat);
  return idx >= 0 ? idx : 99;
}
type NowPlaying =
  | { kind: 'channel'; channel: LiveChannel }
  | { kind: 'episode'; episode: DmaxYoutubeEpisode }
  | { kind: 'eporner'; video: EpornerVideo };

const LAST_CHANNEL_KEY = 'kfs_last_live_channel_id_v1';
const CACHED_CHANNELS_KEY = 'kfs_cached_live_channels_v1';

function loadCachedChannels(): LiveChannel[] {
  try {
    const raw = localStorage.getItem(CACHED_CHANNELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((ch: LiveChannel) => ch.country !== 'DE' && !isRemovedAdultChannel(ch));
  } catch {
    return [];
  }
}

function saveCachedChannels(list: LiveChannel[]): void {
  try {
    if (list.length > 0) {
      localStorage.setItem(CACHED_CHANNELS_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore storage quota errors
  }
}

interface LiveTvViewProps {
  onStartZapping?: (mix?: 'all' | 'live-tv') => void;
  hiddenForMini?: boolean;
  onMiniChange?: (active: boolean) => void;
  onExpandFromMini?: () => void;
  forceInlineSignal?: number;
  favoriteChannels?: string[];
  onToggleFavoriteChannel?: (channelId: string) => void;
  adultRatings?: Record<string, AdultRating>;
  onRateAdultItem?: (itemId: string, rating: AdultRating | null) => void;
  playbackProgress?: Record<string, PlaybackProgressEntry>;
  onSaveProgress?: (mediaId: string, positionSec: number, durationSec: number) => void;
  onClearProgress?: (mediaId: string) => void;
  /** Increment from top header's single ▦ 8er button to open Live-TV 8er-Wall. */
  openWallSignal?: number;
}

function loadLastChannelId(): string | null {
  try {
    return localStorage.getItem(LAST_CHANNEL_KEY);
  } catch {
    return null;
  }
}

function saveLastChannelId(id: string): void {
  try {
    localStorage.setItem(LAST_CHANNEL_KEY, id);
  } catch {
    // ignore
  }
}

function pickInitialChannel(
  allChannels: LiveChannel[],
  scanned: LiveScanResponse | null
): LiveChannel | null {
  if (!allChannels.length) return null;
  const lastId = loadLastChannelId();
  if (lastId) {
    const found = allChannels.find((c) => c.id === lastId);
    if (found) return found;
  }
  const reachableIds = new Set(
    (scanned?.channels || []).filter((c) => c.reachable !== false).map((c) => c.id)
  );
  const pool =
    reachableIds.size > 0
      ? allChannels.filter((c) => reachableIds.has(c.id))
      : allChannels;
  const esPool = pool.filter((c) => c.country === 'ES');
  const preferredNames = ['la 1', '24h', 'la 2', 'teledeporte', 'antena 3'];
  for (const pref of preferredNames) {
    const match = esPool.find((c) => c.name.toLowerCase().includes(pref));
    if (match) return match;
  }
  return esPool[0] ?? pool[0] ?? allChannels[0];
}

export default function LiveTvView({
  onStartZapping,
  hiddenForMini = false,
  onMiniChange,
  onExpandFromMini,
  forceInlineSignal = 0,
  favoriteChannels = [],
  onToggleFavoriteChannel,
  adultRatings = {},
  onRateAdultItem,
  playbackProgress = {},
  onSaveProgress,
  onClearProgress,
  openWallSignal = 0,
}: LiveTvViewProps) {
  // Active sub-tab (ONLY ONE panel open at a time!)
  const [subTab, setSubTab] = useState<RemoteSubTab>('channels');
  const [tonightItems, setTonightItems] = useState<TonightProgramItem[]>([]);
  const [tonightLoading, setTonightLoading] = useState(false);
  const [tonightError, setTonightError] = useState<string | null>(null);
  const [tonightFilter, setTonightFilter] = useState<TonightFilter>('ALL');
  const [remindBusyId, setRemindBusyId] = useState<string | null>(null);
  const [radioStations, setRadioStations] = useState<RadioStation[]>([]);
  const [radioLoading, setRadioLoading] = useState(false);

  // Top unified inline player state
  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>(null);
  const [previewChannel, setPreviewChannel] = useState<LiveChannel | null>(null);
  const [failedChannelIds, setFailedChannelIds] = useState<string[]>([]);
  const [remoteToast, setRemoteToast] = useState<string | null>(null);
  const autoSkipStreakRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const didAutoSelectRef = useRef(false);

  // EPG state
  const [epg, setEpg] = useState<DmaxEpgResponse | null>(null);
  const [epgLoading, setEpgLoading] = useState(true);
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);

  // Alerts state
  const [alerts, setAlerts] = useState<ProgramAlert[]>(() => loadLocalAlerts() ?? []);
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [newKeyword, setNewKeyword] = useState('');
  const [newChannel, setNewChannel] = useState<AlertChannel>('DMAX España');
  const [alertBusy, setAlertBusy] = useState(false);
  const [alertStatusMsg, setAlertStatusMsg] = useState<string | null>(null);

  // Browser notification state
  const [browserNotify, setBrowserNotify] = useState<boolean>(() => loadBrowserNotifyPref());
  const [notifyPermission, setNotifyPermission] = useState<NotificationPermission | 'unsupported'>(
    () =>
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported'
  );

  // Live Channel Scan state
  const [scanResult, setScanResult] = useState<LiveScanResponse | null>(() =>
    loadCachedScanResult()
  );
  const [scanBusy, setScanBusy] = useState(false);
  const [reachableOnly, setReachableOnly] = useState(false);

  // Live-TV channels state (hydrate immediately from localStorage cache for zero-delay startup)
  const [channels, setChannels] = useState<LiveChannel[]>(() => loadCachedChannels());
  const [channelsLoading, setChannelsLoading] = useState(() => loadCachedChannels().length === 0);
  const [channelsError, setChannelsError] = useState<string | null>(null);
  const [countryFilter, setCountryFilter] = useState<CountryFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [adultSubView, setAdultSubView] = useState<'both' | 'live' | 'eporner'>('both');
  const [adultTopOnly, setAdultTopOnly] = useState(false);
  const [adultShowHidden, setAdultShowHidden] = useState(false);
  const [adultQuickFilter, setAdultQuickFilter] = useState<AdultQuickFilter>('all');
  const [wallInitialMode, setWallInitialMode] = useState<'live' | 'eporner'>('live');

  // Eporner API v2 state
  const [epornerVideos, setEpornerVideos] = useState<EpornerVideo[]>([]);
  const [epornerLoading, setEpornerLoading] = useState(false);
  const [epornerError, setEpornerError] = useState<string | null>(null);
  const [epornerPage, setEpornerPage] = useState(1);
  const [epornerHasMore, setEpornerHasMore] = useState(false);
  const [epornerQuery, setEpornerQuery] = useState('all');
  const [epornerOrder, setEpornerOrder] = useState('top-weekly');
  const [epornerCatId, setEpornerCatId] = useState('all');
  const epornerFetchedOnceRef = useRef(false);

  const loadEpornerVideos = useCallback(
    async (opts: { q: string; order: string; page: number; append?: boolean; cat?: string }) => {
      setEpornerLoading(true);
      setEpornerError(null);
      try {
        const params = new URLSearchParams({
          q: opts.q || 'all',
          order: opts.order || 'top-weekly',
          page: String(opts.page),
          cat: opts.cat || '',
          per_page: '24',
        });
        const res = await fetch(`/api/nsfw/videos?${params.toString()}`);
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        const incoming: EpornerVideo[] = Array.isArray(data.videos) ? data.videos : [];
        setEpornerVideos((prev) => {
          if (!opts.append) return incoming;
          const seen = new Set(prev.map((v) => v.id));
          return [...prev, ...incoming.filter((v) => !seen.has(v.id))];
        });
        setEpornerPage(opts.page);
        setEpornerHasMore(opts.page < (Number(data.totalPages) || 1) && incoming.length > 0);
      } catch (err) {
        setEpornerError(err instanceof Error ? err.message : 'Eporner konnte nicht geladen werden.');
      } finally {
        setEpornerLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (countryFilter === 'ADULT' && !epornerFetchedOnceRef.current) {
      epornerFetchedOnceRef.current = true;
      loadEpornerVideos({ q: epornerQuery, order: epornerOrder, page: 1, append: false, cat: epornerCatId });
    }
  }, [countryFilter, epornerQuery, epornerOrder, epornerCatId, loadEpornerVideos]);

  const handleSelectEpornerVideo = useCallback((video: EpornerVideo) => {
    setNowPlaying({ kind: 'eporner', video });
    setPreviewChannel(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);
  const [sortMode] = useState<SortMode>('category');
  const [controlsOpen, setControlsOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [wallOpen, setWallOpen] = useState(false);

  useEffect(() => {
    if (openWallSignal > 0) {
      setWallOpen(true);
    }
  }, [openWallSignal]);
  const stickySearchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => stickySearchRef.current?.focus(), 40);
    }
  }, [searchOpen]);
  const [channelSearch, setChannelSearch] = useState('');
  const [liveEpg, setLiveEpg] = useState<Record<string, LiveChannelEpgEntry>>({});

  // Custom M3U import state
  const [customChannels, setCustomChannels] = useState<LiveChannel[]>(() =>
    loadCustomM3uChannels()
  );
  const [m3uUrl, setM3uUrl] = useState('');
  const [m3uRaw, setM3uRaw] = useState('');
  const [m3uBusy, setM3uBusy] = useState(false);
  const [m3uFeedback, setM3uFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [singleName, setSingleName] = useState('');
  const [singleUrl, setSingleUrl] = useState('');
  const [playlistOpen, setPlaylistOpen] = useState(false);

  // DMAX series filter state
  const [dmaxSeriesFilter, setDmaxSeriesFilter] = useState<string>('ALL');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setRemoteToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setRemoteToast(null);
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const scrollToTopSmooth = () => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const fireBrowserNotifications = useCallback((data: DmaxEpgResponse) => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    ) {
      return;
    }
    for (const match of data.matchedAlertsNow || []) {
      const dedupKey = `${match.alertId || match.keyword}-${match.start}`;
      if (hasBeenNotified(dedupKey)) continue;
      markAsNotified(dedupKey);
      const prefix = match.status === 'live' ? '🔴 JETZT LIVE auf DMAX' : '⏰ Gleich auf DMAX';
      try {
        new Notification(`${prefix}: ${match.title}`, {
          body: `${match.startLocal}–${match.endLocal} Uhr (Europe/Madrid) · Treffer: ${match.keyword}`,
          tag: dedupKey,
        });
      } catch {
        // ignore notification errors on mobile browsers
      }
    }
  }, []);

  const fetchEpg = useCallback(
    async (triggerNotifications = false) => {
      setEpgLoading(true);
      try {
        const res = await fetch('/api/live-tv/dmax-epg', { cache: 'no-store' });
        const data = (await res.json()) as DmaxEpgResponse;
        setEpg(data);
        if (triggerNotifications && browserNotify && data.ok) {
          fireBrowserNotifications(data);
        }
      } catch {
        setEpg({
          ok: false,
          source: 'tdtchannels',
          updatedAt: new Date().toISOString(),
          current: null,
          next: null,
          upcoming: [],
          matchedAlertsNow: [],
          fallbackUrl: 'https://tivify.tv/inicio',
          error: 'EPG konnte nicht geladen werden.',
        });
      } finally {
        setEpgLoading(false);
      }
    },
    [browserNotify, fireBrowserNotifications]
  );

  // Load alerts & sync with server (deferred briefly so initial HLS stream gets 5G priority)
  useEffect(() => {
    let cancelled = false;
    const deferTimer = window.setTimeout(() => {
      (async () => {
      setAlertsLoading(true);
      const serverData = await fetchServerAlerts();
      if (cancelled) return;
      const local = loadLocalAlerts();
      if (serverData && Array.isArray(serverData.alerts)) {
        if (local && hasLocalAlertsTouched() && serverData.alerts.length === 7) {
          const sameIds =
            local.length === serverData.alerts.length &&
            local.every(
              (a, idx) =>
                a.id === serverData.alerts[idx]?.id && a.enabled === serverData.alerts[idx]?.enabled
            );
          if (!sameIds) {
            const synced = await postAlertAction({ action: 'sync', alerts: local });
            if (!cancelled && synced) {
              setAlerts(synced.alerts);
              saveLocalAlerts(synced.alerts, true);
              setAlertsLoading(false);
              return;
            }
          }
        }
        setAlerts(serverData.alerts);
        saveLocalAlerts(serverData.alerts, false);
      }
      setAlertsLoading(false);
      })();
    }, 600);
    return () => {
      cancelled = true;
      window.clearTimeout(deferTimer);
    };
  }, []);

  // Load EPG on mount (deferred briefly so initial HLS stream starts first) & every 5 minutes
  useEffect(() => {
    const startTimer = window.setTimeout(() => {
      fetchEpg(browserNotify);
    }, 700);
    const interval = window.setInterval(() => {
      fetchEpg(browserNotify);
    }, 5 * 60 * 1000);
    return () => {
      window.clearTimeout(startTimer);
      window.clearInterval(interval);
    };
  }, [fetchEpg, browserNotify]);

  // Load Live-TV channels in background (cached list already hydrated for instant playback)
  useEffect(() => {
    let cancelled = false;
    const hadCache = loadCachedChannels().length > 0;
    (async () => {
      if (!hadCache) setChannelsLoading(true);
      setChannelsError(null);
      try {
        const res = await fetch('/api/live-tv/channels', { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as LiveChannelsResponse;
        if (!cancelled) {
          const fresh = Array.isArray(data.channels) ? data.channels : [];
          if (fresh.length > 0) {
            setChannels(fresh);
            saveCachedChannels(fresh);
          }
          if (!data.ok && data.error) setChannelsError(data.error);
        }
      } catch (err) {
        if (!cancelled && !hadCache) {
          setChannelsError(
            err instanceof Error ? err.message : 'Senderliste konnte nicht geladen werden.'
          );
        }
      } finally {
        if (!cancelled) setChannelsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load live EPG ("Was gerade läuft") for all channels & refresh every 3 minutes
  useEffect(() => {
    let cancelled = false;
    const loadLiveEpg = async () => {
      try {
        const res = await fetch('/api/live-tv/epg', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as LiveTvEpgResponse;
        if (!cancelled && data?.ok && data.epg) {
          setLiveEpg(data.epg);
        }
      } catch {
        // non-blocking
      }
    };
    const startTimer = window.setTimeout(loadLiveEpg, 800);
    const timer = window.setInterval(loadLiveEpg, 3 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      window.clearInterval(timer);
    };
  }, []);

  const allChannels = useMemo(
    () => [
      ...channels,
      ...customChannels.map((c) => ({
        ...c,
        category: c.category && c.category !== 'Live-TV' ? c.category : 'Eigene',
        description: c.description || 'Eigener hinzugefügter Livestream',
      })),
    ],
    [channels, customChannels]
  );

  // Auto-select initial working channel right away so the TV screen is immediately visible
  useEffect(() => {
    if (didAutoSelectRef.current || nowPlaying || allChannels.length === 0) return;
    const initial = pickInitialChannel(allChannels, scanResult);
    if (initial) {
      didAutoSelectRef.current = true;
      setNowPlaying({ kind: 'channel', channel: initial });
    }
  }, [allChannels, scanResult, nowPlaying]);

  const reachableIdSet = useMemo(() => {
    if (!scanResult?.channels?.length) return null;
    return new Set(
      scanResult.channels.filter((c) => c.reachable !== false).map((c) => c.id)
    );
  }, [scanResult]);

  const counts = useMemo(
    () => ({
      ALL: allChannels.length,
      ES: channels.filter((c) => c.country === 'ES').length,
      DE: channels.filter((c) => c.country === 'DE').length,
      ADULT: allChannels.filter(isAdultChannel).length,
      CUSTOM: customChannels.length,
    }),
    [allChannels, channels, customChannels.length]
  );

  const availableCategories = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of allChannels) {
      if (countryFilter === 'ADULT') {
        if (!isAdultChannel(ch)) continue;
      } else if (countryFilter !== 'ALL' && ch.country !== countryFilter) {
        continue;
      }
      if (reachableOnly && reachableIdSet && ch.country !== 'CUSTOM' && !reachableIdSet.has(ch.id)) {
        continue;
      }
      map.set(ch.category, (map.get(ch.category) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => getCategoryRank(a[0]) - getCategoryRank(b[0]) || a[0].localeCompare(b[0], 'de'))
      .map(([name, count]) => ({ name, count }));
  }, [allChannels, countryFilter, reachableOnly, reachableIdSet]);

  useEffect(() => {
    if (categoryFilter !== 'ALL' && !availableCategories.some((c) => c.name === categoryFilter)) {
      setCategoryFilter('ALL');
    }
  }, [availableCategories, categoryFilter]);


  const fetchTonight = useCallback(async () => {
    setTonightLoading(true);
    setTonightError(null);
    try {
      const res = await fetch('/api/live-tv/tonight?hours=6', { cache: 'no-store' });
      const data = (await res.json()) as TonightEpgResponse;
      if (data?.ok && Array.isArray(data.items)) {
        setTonightItems(data.items);
      } else {
        setTonightError(data?.error || 'Programmübersicht gerade nicht erreichbar.');
      }
    } catch {
      setTonightError('Programmübersicht konnte nicht geladen werden.');
    } finally {
      setTonightLoading(false);
    }
  }, []);

  const fetchRadioStations = useCallback(async () => {
    setRadioLoading(true);
    try {
      const res = await fetch('/api/live-tv/radio', { cache: 'no-store' });
      const data = (await res.json()) as RadioStationsResponse;
      if (data?.ok && Array.isArray(data.stations)) {
        setRadioStations(data.stations);
      }
    } catch {
      // keep existing
    } finally {
      setRadioLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'tonight' && tonightItems.length === 0 && !tonightLoading) {
      fetchTonight();
    }
  }, [subTab, tonightItems.length, tonightLoading, fetchTonight]);

  useEffect(() => {
    if (subTab === 'radio' && radioStations.length === 0 && !radioLoading) {
      fetchRadioStations();
    }
  }, [subTab, radioStations.length, radioLoading, fetchRadioStations]);

  const favoriteSet = useMemo(() => new Set(favoriteChannels), [favoriteChannels]);

  const favoriteChannelObjects = useMemo(() => {
    if (favoriteChannels.length === 0) return [];
    const byId = new Map(allChannels.map((c) => [c.id, c]));
    const out: LiveChannel[] = [];
    for (const id of favoriteChannels) {
      const ch = byId.get(id);
      if (ch) out.push(ch);
    }
    return out;
  }, [favoriteChannels, allChannels]);

  const activeAlertNorms = useMemo(() => {
    return new Set(
      alerts
        .filter((a) => a.enabled)
        .map((a) => a.keyword.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim())
    );
  }, [alerts]);

  const isShowReminded = useCallback(
    (cleanTitle: string) => {
      const norm = cleanTitle
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
      if (!norm) return false;
      if (activeAlertNorms.has(norm)) return true;
      for (const kw of activeAlertNorms) {
        if (kw.length >= 4 && (norm.includes(kw) || kw.includes(norm))) return true;
      }
      return false;
    },
    [activeAlertNorms]
  );

  const handleRemindShow = useCallback(
    async (item: TonightProgramItem) => {
      const keyword = item.cleanTitle || item.title;
      const channel: AlertChannel = item.channelId === 'dmax-es' ? 'DMAX España' : 'Alle Sender';
      setRemindBusyId(item.id);
      try {
        const res = await postAlertAction({ action: 'add', keyword, channel });
        if (res?.ok && Array.isArray(res.alerts)) {
          setAlerts(res.alerts);
          saveLocalAlerts(res.alerts);
          showToast(`🔔 Erinnerung für „${keyword}“ gespeichert`);
        }
      } finally {
        setRemindBusyId(null);
      }
    },
    [showToast]
  );

  const filteredTonightItems = useMemo(() => {
    if (tonightFilter === 'ALL') return tonightItems;
    return tonightItems.filter((item) => item.category === tonightFilter);
  }, [tonightItems, tonightFilter]);

  const hiddenAdultCount = useMemo(() => {
    const hiddenLive = allChannels.filter((ch) => isAdultChannel(ch) && adultRatings[ch.id] === 'down').length;
    const hiddenClips = epornerVideos.filter((v) => adultRatings[epornerRatingKey(v.id)] === 'down').length;
    return hiddenLive + hiddenClips;
  }, [allChannels, epornerVideos, adultRatings]);

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    const indexMap = new Map<string, number>();
    allChannels.forEach((c, idx) => indexMap.set(c.id, idx));

    const matched = allChannels.filter((ch) => {
      if (favoritesOnly && !favoriteSet.has(ch.id)) return false;
      const adult = isAdultChannel(ch);
      const rating = adultRatings[ch.id];
      if (adult) {
        if (rating === 'down' && !(countryFilter === 'ADULT' && adultShowHidden)) return false;
        if (countryFilter === 'ADULT' && adultTopOnly && rating !== 'up') return false;
      }
      if (adult && isRemovedAdultChannel(ch)) return false;
      if (countryFilter === 'ADULT') {
        if (!adult) return false;
        if (adultQuickFilter !== 'all' && (ch.adultGroup || 'all') !== adultQuickFilter) return false;
      } else if (countryFilter !== 'ALL' && ch.country !== countryFilter) {
        return false;
      }
      if (categoryFilter !== 'ALL' && ch.category !== categoryFilter) return false;
      if (reachableOnly && reachableIdSet && ch.country !== 'CUSTOM' && !adult && !reachableIdSet.has(ch.id)) {
        return false;
      }
      if (!q) return true;
      const epgTitle = liveEpg[ch.id]?.now?.title?.toLowerCase() || '';
      const desc = ch.description?.toLowerCase() || '';
      return (
        ch.name.toLowerCase().includes(q) ||
        ch.category.toLowerCase().includes(q) ||
        desc.includes(q) ||
        epgTitle.includes(q) ||
        ch.source.toLowerCase().includes(q)
      );
    });

    const adultSortRank = (ch: LiveChannel): number => {
      const r = adultRatings[ch.id];
      if (r === 'up') return 0;
      if (r === 'down') return 3;
      if (failedChannelIds.includes(ch.id)) return 2;
      return 1;
    };

    if (countryFilter === 'ADULT') {
      return [...matched].sort((a, b) => {
        const rd = adultSortRank(a) - adultSortRank(b);
        if (rd !== 0) return rd;
        return (indexMap.get(a.id) ?? 0) - (indexMap.get(b.id) ?? 0);
      });
    }

    if (sortMode === 'favorites') {
      return [...matched].sort((a, b) => {
        const aFav = favoriteSet.has(a.id) ? 1 : 0;
        const bFav = favoriteSet.has(b.id) ? 1 : 0;
        if (aFav !== bFav) return bFav - aFav;
        const rDiff = getCategoryRank(a.category) - getCategoryRank(b.category);
        if (rDiff !== 0) return rDiff;
        return (indexMap.get(a.id) ?? 0) - (indexMap.get(b.id) ?? 0);
      });
    }
    if (sortMode === 'az') {
      return [...matched].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }
    if (sortMode === 'live-epg') {
      return [...matched].sort((a, b) => {
        const aHas = liveEpg[a.id]?.now ? 1 : 0;
        const bHas = liveEpg[b.id]?.now ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        const rDiff = getCategoryRank(a.category) - getCategoryRank(b.category);
        if (rDiff !== 0) return rDiff;
        return (indexMap.get(a.id) ?? 0) - (indexMap.get(b.id) ?? 0);
      });
    }
    return [...matched].sort((a, b) => {
      const rDiff = getCategoryRank(a.category) - getCategoryRank(b.category);
      if (rDiff !== 0) return rDiff;
      if (isAdultChannel(a) && isAdultChannel(b)) {
        const ad = adultSortRank(a) - adultSortRank(b);
        if (ad !== 0) return ad;
      }
      return (indexMap.get(a.id) ?? 0) - (indexMap.get(b.id) ?? 0);
    });
  }, [allChannels, countryFilter, categoryFilter, sortMode, channelSearch, reachableOnly, reachableIdSet, liveEpg, favoriteSet, favoritesOnly, adultRatings, adultTopOnly, adultShowHidden, adultQuickFilter, failedChannelIds]);

  // Grouped channels for "Nach Kategorie" view when Alle Kategorien is active
  const groupedChannels = useMemo(() => {
    const map = new Map<string, LiveChannel[]>();
    for (const ch of filteredChannels) {
      const cat = ch.category || 'Vollprogramm';
      const arr = map.get(cat);
      if (arr) arr.push(ch);
      else map.set(cat, [ch]);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => getCategoryRank(a) - getCategoryRank(b) || a.localeCompare(b, 'de'))
      .map(([category, items]) => ({ category, items }));
  }, [filteredChannels]);

  const isWallFiltered = countryFilter === 'ADULT' || categoryFilter !== 'ALL';

  // Show every channel matching the current filters in the scrollable wall.
  const wallChannelPool = filteredChannels;

  // Channel list used for ◀ Zurück / ▶ Nächster remote stepping
  const remoteChannelPool = useMemo(() => {
    const base = filteredChannels.length > 0 ? filteredChannels : allChannels;
    return base;
  }, [filteredChannels, allChannels]);

  const handleSelectChannel = useCallback((ch: LiveChannel, shouldScroll = true) => {
    setPreviewChannel((prev) => (prev?.id === ch.id ? null : prev));
    autoSkipStreakRef.current = 0;
    setNowPlaying({ kind: 'channel', channel: ch });
    saveLastChannelId(ch.id);
    if (shouldScroll) scrollToTopSmooth();
  }, []);

  const handleSelectEpisode = useCallback((ep: DmaxYoutubeEpisode, shouldScroll = true) => {
    autoSkipStreakRef.current = 0;
    setNowPlaying({ kind: 'episode', episode: ep });
    if (shouldScroll) scrollToTopSmooth();
  }, []);

  const dmaxSeriesList = useMemo(() => {
    const countsMap = new Map<string, number>();
    for (const ep of DMAX_YOUTUBE_EPISODES) {
      countsMap.set(ep.series, (countsMap.get(ep.series) ?? 0) + 1);
    }
    return Array.from(countsMap.entries()).map(([series, count]) => ({ series, count }));
  }, []);

  const filteredDmaxEpisodes = useMemo(() => {
    if (dmaxSeriesFilter === 'ALL') return DMAX_YOUTUBE_EPISODES;
    return DMAX_YOUTUBE_EPISODES.filter((ep) => ep.series === dmaxSeriesFilter);
  }, [dmaxSeriesFilter]);

  const stepRemote = useCallback(
    (direction: 1 | -1, skipFailed = true) => {
      // If currently playing a DMAX episode, step through active DMAX list
      if (nowPlaying?.kind === 'episode') {
        const pool =
          filteredDmaxEpisodes.some((e) => e.id === nowPlaying.episode.id)
            ? filteredDmaxEpisodes
            : DMAX_YOUTUBE_EPISODES;
        const idx = pool.findIndex((e) => e.id === nowPlaying.episode.id);
        const nextIdx = (idx + direction + pool.length) % pool.length;
        handleSelectEpisode(pool[nextIdx], false);
        return;
      }

      if (remoteChannelPool.length === 0) return;
      const currentIdx =
        nowPlaying?.kind === 'channel'
          ? remoteChannelPool.findIndex((c) => c.id === nowPlaying.channel.id)
          : -1;

      const total = remoteChannelPool.length;
      for (let step = 1; step <= total; step++) {
        const candidateIdx =
          currentIdx < 0
            ? direction > 0
              ? 0
              : total - 1
            : (currentIdx + direction * step + total) % total;
        const candidate = remoteChannelPool[candidateIdx];
        if (!skipFailed || !failedChannelIds.includes(candidate.id)) {
          handleSelectChannel(candidate, false);
          return;
        }
      }
      // Fallback: if all were marked failed, reset failed list and pick next
      setFailedChannelIds([]);
      const fallbackIdx =
        currentIdx < 0 ? 0 : (currentIdx + direction + total) % total;
      handleSelectChannel(remoteChannelPool[fallbackIdx], false);
    },
    [nowPlaying, remoteChannelPool, failedChannelIds, filteredDmaxEpisodes, handleSelectChannel, handleSelectEpisode]
  );

  const handleStreamFatalError = useCallback(
    (channel: LiveChannel) => {
      setFailedChannelIds((prev) => (prev.includes(channel.id) ? prev : [...prev, channel.id]));
      if (autoSkipStreakRef.current < 4 && remoteChannelPool.length > 1) {
        autoSkipStreakRef.current += 1;
        showToast(`„${channel.name}“ reagiert nicht – schalte automatisch weiter…`);
        const nextFailed = [...failedChannelIds, channel.id];
        const currentIdx = remoteChannelPool.findIndex((c) => c.id === channel.id);
        const total = remoteChannelPool.length;
        for (let step = 1; step <= total; step++) {
          const candidate = remoteChannelPool[(currentIdx + step + total) % total];
          if (!nextFailed.includes(candidate.id)) {
            setNowPlaying({ kind: 'channel', channel: candidate });
            saveLastChannelId(candidate.id);
            return;
          }
        }
      } else {
        showToast(`„${channel.name}“ gerade nicht erreichbar – tippe auf ▶ Nächster.`);
      }
    },
    [remoteChannelPool, failedChannelIds, showToast]
  );

  const handleRunChannelScan = useCallback(async () => {
    setScanBusy(true);
    showToast('🔍 Sendersuchlauf läuft – prüfe erreichbare Live-Streams…');
    try {
      const res = await fetchLiveTvScan(true);
      if (res && res.ok) {
        setScanResult(res);
        setReachableOnly(true);
        setFailedChannelIds([]);
        showToast(`✓ Suchlauf fertig: ${res.reachableCount} von ${res.scanned} Sendern erreichbar.`);
        if (res.channels.length > 0 && nowPlaying?.kind === 'channel') {
          const reachableIds = new Set(res.channels.map((c) => c.id));
          if (!reachableIds.has(nowPlaying.channel.id)) {
            const firstEs = res.channels.find((c) => c.country === 'ES') ?? res.channels[0];
            handleSelectChannel(firstEs, false);
          }
        }
      } else {
        showToast('Suchlauf konnte nicht abgeschlossen werden.');
      }
    } finally {
      setScanBusy(false);
    }
  }, [nowPlaying, handleSelectChannel, showToast]);

  // Alert handlers
  const handleAddAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    const kw = newKeyword.trim();
    if (!kw || alertBusy) return;
    setAlertBusy(true);
    setAlertStatusMsg(null);
    const res = await postAlertAction({ action: 'add', keyword: kw, channel: newChannel });
    if (res && Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
      saveLocalAlerts(res.alerts, true);
      setNewKeyword('');
      setAlertStatusMsg(`„${kw}“ hinzugefügt.`);
      fetchEpg(false);
    } else {
      setAlertStatusMsg('Konnte nicht gespeichert werden.');
    }
    setAlertBusy(false);
  };

  const handleToggleAlert = async (alert: ProgramAlert) => {
    if (alertBusy) return;
    const nextEnabled = !alert.enabled;
    const optimistic = alerts.map((a) => (a.id === alert.id ? { ...a, enabled: nextEnabled } : a));
    setAlerts(optimistic);
    saveLocalAlerts(optimistic, true);
    const res = await postAlertAction({ action: 'toggle', id: alert.id, enabled: nextEnabled });
    if (res && Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
      saveLocalAlerts(res.alerts, true);
      fetchEpg(false);
    }
  };

  const handleRemoveAlert = async (alert: ProgramAlert) => {
    if (alertBusy) return;
    const optimistic = alerts.filter((a) => a.id !== alert.id);
    setAlerts(optimistic);
    saveLocalAlerts(optimistic, true);
    const res = await postAlertAction({ action: 'remove', id: alert.id });
    if (res && Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
      saveLocalAlerts(res.alerts, true);
      setAlertStatusMsg(`„${alert.keyword}“ aus den Benachrichtigungen entfernt.`);
      fetchEpg(false);
    }
  };

  const handleResetDefaultAlerts = async () => {
    if (alertBusy) return;
    setAlertBusy(true);
    const res = await postAlertAction({ action: 'reset-defaults' });
    if (res && Array.isArray(res.alerts)) {
      setAlerts(res.alerts);
      saveLocalAlerts(res.alerts, true);
      setAlertStatusMsg('Standard-Reihen (DMAX Fuerzas de Seguridad) wiederhergestellt.');
      fetchEpg(false);
    }
    setAlertBusy(false);
  };

  const handleToggleBrowserNotify = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setAlertStatusMsg('Dein Browser unterstützt keine direkten Web-Benachrichtigungen.');
      return;
    }
    if (browserNotify) {
      setBrowserNotify(false);
      saveBrowserNotifyPref(false);
      setAlertStatusMsg('Browser-Hinweise pausiert.');
      return;
    }
    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
      setNotifyPermission(perm);
    }
    if (perm === 'granted') {
      setBrowserNotify(true);
      saveBrowserNotifyPref(true);
      setAlertStatusMsg('Browser-Hinweise aktiviert (prüft alle 5 Min., solange die App offen ist).');
      if (epg?.ok) fireBrowserNotifications(epg);
    } else {
      setAlertStatusMsg('Browser-Benachrichtigungen wurden im Browser blockiert.');
    }
  };

  // M3U import handlers
  const applyImportedM3u = (text: string, sourceLabel: string) => {
    const parsed = parseM3uText(text);
    if (!parsed.length) {
      setM3uFeedback({
        type: 'err',
        text: 'Keine spielbaren http(s)-Streams in dieser M3U-Playlist gefunden.',
      });
      return;
    }
    const merged = [...customChannels];
    const existingUrls = new Set(merged.map((c) => c.streamUrl));
    let added = 0;
    for (const ch of parsed) {
      if (!existingUrls.has(ch.streamUrl)) {
        merged.push(ch);
        existingUrls.add(ch.streamUrl);
        added++;
      }
    }
    setCustomChannels(merged);
    saveCustomM3uChannels(merged);
    setCountryFilter('CUSTOM');
    setSubTab('channels');
    if (parsed[0]) {
      handleSelectChannel(parsed[0], true);
    }
    setM3uFeedback({
      type: 'ok',
      text: `${added} Sender aus ${sourceLabel} importiert (gesamt ${merged.length} eigene Sender).`,
    });
  };

  const handleImportM3uUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = m3uUrl.trim();
    if (!url || m3uBusy) return;
    setM3uBusy(true);
    setM3uFeedback(null);
    try {
      const res = await fetch('/api/live-tv/fetch-m3u', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setM3uFeedback({ type: 'err', text: data.error || 'Playlist konnte nicht geladen werden.' });
      } else {
        applyImportedM3u(data.content || '', 'URL');
        setM3uUrl('');
      }
    } catch {
      setM3uFeedback({ type: 'err', text: 'Netzwerkfehler beim Laden der M3U-URL.' });
    } finally {
      setM3uBusy(false);
    }
  };

  const handleImportM3uText = () => {
    if (!m3uRaw.trim()) return;
    applyImportedM3u(m3uRaw, 'Text');
    setM3uRaw('');
  };

  const handleM3uFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      applyImportedM3u(text, file.name);
    } catch {
      setM3uFeedback({ type: 'err', text: 'Datei konnte nicht gelesen werden.' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAddSingleChannel = (e: React.FormEvent) => {
    e.preventDefault();
    const rawUrl = singleUrl.trim();
    if (!rawUrl) {
      setM3uFeedback({ type: 'err', text: 'Bitte gib einen Stream-Link (.m3u8) ein.' });
      return;
    }
    if (!/^https?:\/\//i.test(rawUrl)) {
      setM3uFeedback({
        type: 'err',
        text: 'Der Link muss mit https:// oder http:// beginnen.',
      });
      return;
    }
    const existing = customChannels.find((c) => c.streamUrl === rawUrl);
    if (existing) {
      handleSelectChannel(existing, true);
      setM3uFeedback({
        type: 'ok',
        text: `„${existing.name}“ ist schon gespeichert – läuft jetzt oben im Player.`,
      });
      return;
    }
    let fallbackName = `Eigener Sender ${customChannels.length + 1}`;
    try {
      const host = new URL(rawUrl).hostname.replace(/^www\./, '');
      if (host) fallbackName = host;
    } catch {
      // keep fallback
    }
    const cleanName = singleName.trim() || fallbackName;
    const newCh: LiveChannel = {
      id: `custom-${Date.now()}`,
      name: cleanName,
      country: 'CUSTOM',
      category: 'Eigener Sender',
      logo: '',
      streamUrl: rawUrl,
      source: 'Eigener Link',
    };
    const next = [newCh, ...customChannels];
    setCustomChannels(next);
    saveCustomM3uChannels(next);
    setSingleName('');
    setSingleUrl('');
    handleSelectChannel(newCh, true);
    setM3uFeedback({
      type: 'ok',
      text: `✓ „${cleanName}“ gespeichert – läuft jetzt oben im Player und ist unter „📺 Sender“.`,
    });
  };

  const handleRemoveCustomChannel = (id: string) => {
    const target = customChannels.find((c) => c.id === id);
    const next = customChannels.filter((c) => c.id !== id);
    setCustomChannels(next);
    saveCustomM3uChannels(next);
    if (nowPlaying?.kind === 'channel' && nowPlaying.channel.id === id) {
      const fallback = next[0] ?? channels[0] ?? null;
      setNowPlaying(fallback ? { kind: 'channel', channel: fallback } : null);
    }
    if (target) {
      setM3uFeedback({ type: 'ok', text: `„${target.name}“ entfernt.` });
    }
  };

  const handleClearCustomM3u = () => {
    setCustomChannels([]);
    saveCustomM3uChannels([]);
    if (nowPlaying?.kind === 'channel' && nowPlaying.channel.country === 'CUSTOM') {
      const fallback = channels[0] ?? null;
      setNowPlaying(fallback ? { kind: 'channel', channel: fallback } : null);
    }
    setM3uFeedback({ type: 'ok', text: 'Eigene M3U-Liste geleert.' });
  };

  const plutoCrimeChannels = useMemo(
    () => allChannels.filter((ch) => ch.source === 'Pluto TV ES' || ch.category === 'Crime & Polizei'),
    [allChannels]
  );

  const enabledAlertsCount = alerts.filter((a) => a.enabled).length;
  const visibleUpcoming = showAllUpcoming
    ? epg?.upcoming || []
    : (epg?.upcoming || []).slice(0, 8);

  const nowTitle =
    nowPlaying?.kind === 'channel'
      ? nowPlaying.channel.name
      : nowPlaying?.kind === 'episode'
      ? `${nowPlaying.episode.series}: ${nowPlaying.episode.title}`
      : nowPlaying?.kind === 'eporner'
      ? nowPlaying.video.title
      : channelsLoading
      ? 'Sender werden geladen…'
      : 'Sender unten antippen';

  const nowFlag =
    nowPlaying?.kind === 'channel'
      ? nowPlaying.channel.country === 'ES'
        ? '🇪🇸'
        : isAdultChannel(nowPlaying.channel)
        ? '🔞'
        : '📁'
      : nowPlaying?.kind === 'episode'
      ? '🚓'
      : nowPlaying?.kind === 'eporner'
      ? '🎬'
      : '📺';

  const remoteExtraControls = (
    <div className="kfSheetRemoteGrid" role="group" aria-label="Fernbedienung">
      <button
        type="button"
        className="remoteBtn"
        onClick={() => stepRemote(-1, true)}
        disabled={remoteChannelPool.length === 0 && nowPlaying?.kind !== 'episode'}
      >
        <span aria-hidden="true">◀</span>
        <span>Zurück</span>
      </button>

      <button
        type="button"
        className="remoteBtn remoteBtn--primary"
        onClick={() => stepRemote(1, true)}
        disabled={remoteChannelPool.length === 0 && nowPlaying?.kind !== 'episode'}
      >
        <span>Nächster</span>
        <span aria-hidden="true">▶</span>
      </button>

      <button
        type="button"
        className={`remoteBtn remoteBtn--scan ${scanBusy ? 'remoteBtn--busy' : ''}`}
        onClick={handleRunChannelScan}
        disabled={scanBusy}
        title="Prüft alle Sender auf erreichbare Live-Streams"
      >
        <span>{scanBusy ? '⏳' : '📡'}</span>
        <span>
          {scanBusy
            ? 'Prüfe…'
            : scanResult
            ? `Live (${scanResult.reachableCount})`
            : 'Suchlauf'}
        </span>
      </button>

      {onStartZapping && (
        <button
          type="button"
          className="remoteBtn remoteBtn--zap"
          onClick={() => {
            setControlsOpen(false);
            onStartZapping('live-tv');
          }}
          title="In den Zapping-Modus wechseln"
        >
          ⚡
        </button>
      )}
    </div>
  );

  const subTabTitleMap: Record<Exclude<RemoteSubTab, 'channels'>, string> = {
    tonight: '📅 Heute Abend Programm',
    dmax: '🚔 DMAX & Polizei',
    radio: '📻 Spanisches Lern-Radio',
    alerts: `🔔 Alerts (${enabledAlertsCount})`,
    m3u: '📋 Eigene M3U-Sender',
  };

  const renderChannelRow = (ch: LiveChannel) => {
    const isSelected = nowPlaying?.kind === 'channel' && nowPlaying.channel.id === ch.id;
    const isPrev = previewChannel?.id === ch.id;
    const isFailed = failedChannelIds.includes(ch.id);
    const adultCh = isAdultChannel(ch);
    const adultRating = adultRatings[ch.id];
    const flag = ch.country === 'ES' ? '🇪🇸' : adultCh ? '🔞' : '📁';
    const chEpg = liveEpg[ch.id];
    const nowProg = chEpg?.now ?? null;

    return (
      <div
        key={ch.id}
        className={`tvGuideRow ${isSelected ? 'tvGuideRow--active' : ''} ${
          isFailed ? 'tvGuideRow--dim' : ''
        }`}
      >
        <button
          type="button"
          className="tvGuideRow__main"
          onClick={() => handleSelectChannel(ch, false)}
        >
          <span className="tvGuideRow__logoWrap">
            {ch.logo ? (
              <img src={ch.logo} alt="" className="tvGuideRow__logo" loading="lazy" />
            ) : (
              <span className="tvGuideRow__flag">{flag}</span>
            )}
          </span>

          <span className="tvGuideRow__body">
            <span className="tvGuideRow__head">
              <span className="tvGuideRow__name">{ch.name}</span>
              {ch.logo && <span className="tvGuideRow__miniFlag">{flag}</span>}
              {isSelected && <span className="tvGuideRow__liveDot" aria-label="Läuft" />}
            </span>

            {nowProg ? (
              <span className="tvGuideRow__epg">
                <span className="tvGuideRow__epgTop">
                  <span className="tvGuideRow__showTitle">{nowProg.title}</span>
                  <span className="tvGuideRow__showMeta">{nowProg.remainingMin}m</span>
                </span>
                <span className="tvGuideRow__progressTrack" aria-hidden="true">
                  <span
                    className="tvGuideRow__progressFill"
                    style={{ width: `${nowProg.progressPct}%` }}
                  />
                </span>
              </span>
            ) : (
              <span className="tvGuideRow__desc">{ch.description || ch.category}</span>
            )}
          </span>
        </button>

        <div className="tvGuideRow__actions">
          {adultCh && onRateAdultItem && (
            <div className="adultRateBtns">
              <button
                type="button"
                className={`adultRateBtn ${adultRating === 'up' ? 'adultRateBtn--up' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRateAdultItem(ch.id, adultRating === 'up' ? null : 'up');
                }}
                aria-label={`${ch.name} als Top nach oben setzen`}
                title="Gut – nach oben"
              >
                👍
              </button>
              <button
                type="button"
                className={`adultRateBtn ${adultRating === 'down' ? 'adultRateBtn--down' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRateAdultItem(ch.id, adultRating === 'down' ? null : 'down');
                }}
                aria-label={`${ch.name} ausblenden`}
                title="Schlecht – ausblenden"
              >
                👎
              </button>
            </div>
          )}
          {onToggleFavoriteChannel && (
            <button
              type="button"
              className={`tvGuideRow__starBtn ${favoriteSet.has(ch.id) ? 'tvGuideRow__starBtn--active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavoriteChannel(ch.id);
              }}
              aria-label={
                favoriteSet.has(ch.id)
                  ? `${ch.name} aus Favoriten entfernen`
                  : `${ch.name} zu Favoriten hinzufügen`
              }
              title={favoriteSet.has(ch.id) ? 'Aus Favoriten entfernen' : 'Als Favorit anpinnen'}
            >
              {favoriteSet.has(ch.id) ? '★' : '☆'}
            </button>
          )}
          {!isSelected && (
            <button
              type="button"
              className={`tvGuideRow__previewBtn ${isPrev ? 'tvGuideRow__previewBtn--active' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setPreviewChannel((prev) => (prev?.id === ch.id ? null : ch));
              }}
              aria-label={`Live-Vorschau für ${ch.name}`}
              title="Stumme Live-Vorschau"
            >
              👁
            </button>
          )}
          {ch.country === 'CUSTOM' && (
            <button
              type="button"
              className="tvGuideRow__delBtn"
              onClick={() => handleRemoveCustomChannel(ch.id)}
              aria-label={`${ch.name} entfernen`}
              title="Sender entfernen"
            >
              ✕
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className={`remoteLivePage ${hiddenForMini ? 'kfTabHiddenForMini' : ''}`}>
      {/* 1. ZATTOO-STYLE SLIM STICKY PLAYER — ONLY 16:9 VIDEO + 38px BAR */}
      <section className="liveStickyShell" aria-label="Live-TV Player">
        <div className="remoteStage remoteStage--smart">
          {nowPlaying?.kind === 'channel' ? (
            <SmartPlayer
              key="live-hls-player"
              kind="hls"
              channel={nowPlaying.channel}
              title={nowPlaying.channel.name}
              startupTimeoutMs={9000}
              paused={wallOpen}
              controlsVisible={controlsOpen}
              controlsAsSheet
              onCloseControls={() => setControlsOpen(false)}
              extraControls={remoteExtraControls}
              onPlaying={() => {
                autoSkipStreakRef.current = 0;
              }}
              onFatalError={() => handleStreamFatalError(nowPlaying.channel)}
              onMiniChange={onMiniChange}
              onExpandFromMini={onExpandFromMini}
              onCloseMini={() => setNowPlaying(null)}
              forceInlineSignal={forceInlineSignal}
            />
          ) : nowPlaying?.kind === 'episode' ? (
            wallOpen ? null : (
            <SmartPlayer
              key={nowPlaying.episode.id}
              kind="youtube"
              youtubeId={nowPlaying.episode.youtubeId}
              title={nowPlaying.episode.title}
              autoplay
              controlsVisible={controlsOpen}
              controlsAsSheet
              onCloseControls={() => setControlsOpen(false)}
              extraControls={remoteExtraControls}
              onMiniChange={onMiniChange}
              onExpandFromMini={onExpandFromMini}
              onCloseMini={() => setNowPlaying(null)}
              forceInlineSignal={forceInlineSignal}
              mediaId={nowPlaying.episode.id}
              initialResumeSec={
                isResumableProgress(playbackProgress[nowPlaying.episode.id])
                  ? playbackProgress[nowPlaying.episode.id].positionSec
                  : 0
              }
              onProgress={onSaveProgress}
              onRestart={onClearProgress}
            />
            )
          ) : nowPlaying?.kind === 'eporner' ? (
            <EpornerPlayer
              key={nowPlaying.video.id}
              video={nowPlaying.video}
              paused={wallOpen}
            />
          ) : (
            <div className="remoteStage__placeholder">
              {channelsLoading ? '⏳ Live-TV wird gestartet…' : '📺 Tippe unten auf einen Sender'}
            </div>
          )}
        </div>

        {/* Sleek 38px bar: Flag + Channel Name | 🔍 | 🎛 */}
        <div className="liveSlimBar">
          <span className="liveSlimBar__flag" aria-hidden="true">
            {nowFlag}
          </span>
          <span className="liveSlimBar__title" title={nowTitle}>
            {nowTitle}
          </span>
          <div className="liveSlimBar__actions">
            {onRateAdultItem &&
              ((nowPlaying?.kind === 'channel' && isAdultChannel(nowPlaying.channel)) ||
                nowPlaying?.kind === 'eporner') && (() => {
                const key =
                  nowPlaying.kind === 'eporner'
                    ? epornerRatingKey(nowPlaying.video.id)
                    : nowPlaying.channel.id;
                const r = adultRatings[key];
                return (
                  <>
                    <button
                      type="button"
                      className={`liveSlimBtn ${r === 'up' ? 'liveSlimBtn--up' : ''}`}
                      onClick={() => onRateAdultItem(key, r === 'up' ? null : 'up')}
                      aria-label="Gut – nach oben"
                      title="Gut – nach oben"
                    >
                      👍
                    </button>
                    <button
                      type="button"
                      className={`liveSlimBtn ${r === 'down' ? 'liveSlimBtn--down' : ''}`}
                      onClick={() => onRateAdultItem(key, r === 'down' ? null : 'down')}
                      aria-label="Schlecht – ausblenden"
                      title="Schlecht – ausblenden"
                    >
                      👎
                    </button>
                  </>
                );
              })()}
            <button
              type="button"
              className={`liveSlimBtn ${searchOpen || channelSearch.trim() ? 'liveSlimBtn--active' : ''}`}
              onClick={() => {
                setSearchOpen((prev) => {
                  const next = !prev;
                  if (next && subTab !== 'channels') setSubTab('channels');
                  return next;
                });
              }}
              aria-label="Sender suchen"
              aria-expanded={searchOpen}
              title="Sender suchen"
            >
              🔍
            </button>
            <button
              type="button"
              className={`liveSlimBtn ${controlsOpen ? 'liveSlimBtn--active' : ''}`}
              onClick={() => setControlsOpen((v) => !v)}
              aria-label="Player-Steuerung öffnen"
              aria-expanded={controlsOpen}
              title="Steuerung, Untertitel & Fernbedienung"
            >
              🎛
            </button>
          </div>
        </div>

        {/* Always-reachable sticky search bar (0px when closed) */}
        {searchOpen && (
          <div className="liveStickySearch">
            <input
              ref={stickySearchRef}
              type="search"
              value={channelSearch}
              onChange={(e) => {
                setChannelSearch(e.target.value);
                if (subTab !== 'channels') setSubTab('channels');
              }}
              placeholder="Sender oder Sendung suchen…"
              className="liveStickySearch__input"
              aria-label="Sender durchsuchen"
            />
            <span className="liveStickySearch__count" aria-live="polite">
              {filteredChannels.length}
            </span>
            <button
              type="button"
              className="liveStickySearch__close"
              onClick={() => {
                setChannelSearch('');
                setSearchOpen(false);
              }}
              aria-label="Suche schließen"
            >
              ✕
            </button>
          </div>
        )}

        {remoteToast && (
          <div className="remoteToast remoteToast--slim" role="status">
            <span className="remoteToast__text">{remoteToast}</span>
            <button
              type="button"
              className="remoteToast__next"
              onClick={() => stepRemote(1, true)}
            >
              ▶ Weiter
            </button>
          </div>
        )}
      </section>

      {/* 2a. 8ER-LIVE-WALL MULTI-VIEW OVERLAY */}
      {wallOpen && (
        <LiveWallOverlay
          channels={wallChannelPool}
          favoriteChannels={favoriteChannelObjects}
          currentChannelId={nowPlaying?.kind === 'channel' ? nowPlaying.channel.id : undefined}
          prioritizeFiltered={isWallFiltered}
          isAdultMode={countryFilter === 'ADULT'}
          adultRatings={adultRatings}
          onRateItem={onRateAdultItem}
          epornerVideos={epornerVideos}
          activeEpornerId={nowPlaying?.kind === 'eporner' ? nowPlaying.video.id : undefined}
          initialWallMode={wallInitialMode}
          onSelectEporner={handleSelectEpornerVideo}
          titleOverride={
            countryFilter === 'ADULT'
              ? '🔞 18+ Kacheln'
              : categoryFilter !== 'ALL'
              ? `▦ Kacheln · ${categoryFilter}`
              : undefined
          }
          onSelectChannel={(ch) => handleSelectChannel(ch, false)}
          onClose={() => {
            setWallOpen(false);
            setWallInitialMode('live');
          }}
        />
      )}

      {/* 2b. PORTRAIT LIVE-VORSCHAU (FLOATING POP-UP) */}
      {previewChannel && !wallOpen && (
        <LivePreviewCard
          channel={previewChannel}
          onSwitch={() => {
            const target = previewChannel;
            setPreviewChannel(null);
            handleSelectChannel(target, false);
          }}
          onClose={() => setPreviewChannel(null)}
        />
      )}

      {/* 2c. ••• MEHR BOTTOM-SHEET (PROGRAMM, DMAX, RADIO, ALERTS, M3U) */}
      {moreSheetOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="kfSheetBackdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Weitere Live-TV Bereiche"
            onClick={() => setMoreSheetOpen(false)}
          >
            <div className="kfSheet kfSheet--compact" onClick={(e) => e.stopPropagation()}>
              <div className="kfSheet__handle" aria-hidden="true" />
              <div className="kfSheet__header">
                <div className="kfSheet__titleWrap">
                  <span className="kfSheet__eyebrow">Live-TV</span>
                  <h3 className="kfSheet__title">Weitere Bereiche</h3>
                </div>
                <button
                  type="button"
                  className="kfSheet__close"
                  onClick={() => setMoreSheetOpen(false)}
                  aria-label="Schließen"
                >
                  ✕
                </button>
              </div>
              <div className="kfSheet__body">
                <div className="kfMoreList">
                  <button
                    type="button"
                    className={`kfMoreItem ${subTab === 'tonight' ? 'kfMoreItem--active' : ''}`}
                    onClick={() => {
                      setSubTab('tonight');
                      setMoreSheetOpen(false);
                    }}
                  >
                    <span className="kfMoreItem__icon">📅</span>
                    <span className="kfMoreItem__text">
                      <span className="kfMoreItem__title">Programm (Heute Abend)</span>
                      <span className="kfMoreItem__sub">Laufende & kommende Sendungen inkl. Erinnern</span>
                    </span>
                    <span className="kfMoreItem__chev">›</span>
                  </button>

                  <button
                    type="button"
                    className={`kfMoreItem ${subTab === 'dmax' ? 'kfMoreItem--active' : ''}`}
                    onClick={() => {
                      setSubTab('dmax');
                      setMoreSheetOpen(false);
                    }}
                  >
                    <span className="kfMoreItem__icon">🚔</span>
                    <span className="kfMoreItem__text">
                      <span className="kfMoreItem__title">
                        DMAX &amp; Polizei
                        {epg?.matchedAlertsNow && epg.matchedAlertsNow.length > 0 && (
                          <span className="kfMoreItem__dot" aria-label="Live-Treffer" />
                        )}
                      </span>
                      <span className="kfMoreItem__sub">Control de carreteras, 091 &amp; Folgen</span>
                    </span>
                    <span className="kfMoreItem__chev">›</span>
                  </button>

                  <button
                    type="button"
                    className={`kfMoreItem ${subTab === 'radio' ? 'kfMoreItem--active' : ''}`}
                    onClick={() => {
                      setSubTab('radio');
                      setMoreSheetOpen(false);
                    }}
                  >
                    <span className="kfMoreItem__icon">📻</span>
                    <span className="kfMoreItem__text">
                      <span className="kfMoreItem__title">Radio (Spanisch lernen)</span>
                      <span className="kfMoreItem__sub">RNE, Cadena SER, Onda Cero mit Tempo-Regler</span>
                    </span>
                    <span className="kfMoreItem__chev">›</span>
                  </button>

                  <button
                    type="button"
                    className={`kfMoreItem ${subTab === 'alerts' ? 'kfMoreItem--active' : ''}`}
                    onClick={() => {
                      setSubTab('alerts');
                      setMoreSheetOpen(false);
                    }}
                  >
                    <span className="kfMoreItem__icon">🔔</span>
                    <span className="kfMoreItem__text">
                      <span className="kfMoreItem__title">Alerts ({enabledAlertsCount})</span>
                      <span className="kfMoreItem__sub">Sendungs-Erinnerungen verwalten</span>
                    </span>
                    <span className="kfMoreItem__chev">›</span>
                  </button>

                  <button
                    type="button"
                    className={`kfMoreItem ${subTab === 'm3u' ? 'kfMoreItem--active' : ''}`}
                    onClick={() => {
                      setSubTab('m3u');
                      setMoreSheetOpen(false);
                    }}
                  >
                    <span className="kfMoreItem__icon">📋</span>
                    <span className="kfMoreItem__text">
                      <span className="kfMoreItem__title">
                        Eigene M3U-Links{counts.CUSTOM > 0 ? ` (${counts.CUSTOM})` : ''}
                      </span>
                      <span className="kfMoreItem__sub">Eigene Streams oder Playlists hinzufügen</span>
                    </span>
                    <span className="kfMoreItem__chev">›</span>
                  </button>

                  {reachableIdSet && (
                    <button
                      type="button"
                      className={`kfMoreItem ${reachableOnly ? 'kfMoreItem--active' : ''}`}
                      onClick={() => {
                        setReachableOnly((v) => !v);
                        setSubTab('channels');
                        setMoreSheetOpen(false);
                      }}
                    >
                      <span className="kfMoreItem__icon">✓</span>
                      <span className="kfMoreItem__text">
                        <span className="kfMoreItem__title">
                          Nur erreichbare Sender ({scanResult?.reachableCount})
                        </span>
                        <span className="kfMoreItem__sub">
                          {reachableOnly ? 'Aktiv – zum Deaktivieren tippen' : 'Aus – nur geprüfte Streams zeigen'}
                        </span>
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* BACK BAR WHEN IN SUB-VIEW (PROGRAMM, DMAX, RADIO, ALERTS, M3U) */}
      {subTab !== 'channels' && (
        <div className="tvSubBackBar">
          <button
            type="button"
            className="tvSubBackBar__btn"
            onClick={() => setSubTab('channels')}
          >
            ← Zurück zu Sendern
          </button>
          <span className="tvSubBackBar__title">{subTabTitleMap[subTab]}</span>
        </div>
      )}

      {/* PANEL A: SENDERLISTE (DEFAULT OPEN) — 1 CLEAN FILTER BLOCK INSTEAD OF 7 STACKED LAYERS */}
      {subTab === 'channels' && (
        <section className="remotePanel" aria-label="Senderliste">
          <div className="tvCompactFilters">
            {/* Row 1: Segmented Bar (Alle · ES · DE · ★ Favoriten · ••• Mehr) */}
            <div className="tvSegBar" role="group" aria-label="Senderfilter">
              <button
                type="button"
                className={`tvSegBtn ${countryFilter === 'ALL' && !favoritesOnly ? 'tvSegBtn--active' : ''}`}
                onClick={() => {
                  setCountryFilter('ALL');
                  setFavoritesOnly(false);
                }}
              >
                Alle
              </button>
              <button
                type="button"
                className={`tvSegBtn ${countryFilter === 'ES' && !favoritesOnly ? 'tvSegBtn--active' : ''}`}
                onClick={() => {
                  setCountryFilter('ES');
                  setFavoritesOnly(false);
                }}
              >
                🇪🇸 ES
              </button>
              <button
                type="button"
                className={`tvSegBtn tvSegBtn--adult ${countryFilter === 'ADULT' && !favoritesOnly ? 'tvSegBtn--active' : ''}`}
                onClick={() => {
                  setCountryFilter('ADULT');
                  setFavoritesOnly(false);
                  setCategoryFilter('ALL');
                }}
              >
                🔞 18+
              </button>
              <button
                type="button"
                className={`tvSegBtn ${favoritesOnly ? 'tvSegBtn--favActive' : ''}`}
                onClick={() => {
                  setFavoritesOnly((v) => !v);
                  setCountryFilter('ALL');
                  setCategoryFilter('ALL');
                }}
              >
                ★{favoriteChannelObjects.length > 0 ? ` ${favoriteChannelObjects.length}` : ''}
              </button>
              {counts.CUSTOM > 0 && (
                <button
                  type="button"
                  className={`tvSegBtn ${countryFilter === 'CUSTOM' && !favoritesOnly ? 'tvSegBtn--active' : ''}`}
                  onClick={() => {
                    setCountryFilter('CUSTOM');
                    setFavoritesOnly(false);
                  }}
                >
                  📁
                </button>
              )}
              <button
                type="button"
                className="tvSegBtn tvSegBtn--more"
                onClick={() => setMoreSheetOpen(true)}
                aria-label="Weitere Bereiche öffnen"
              >
                ••• Mehr
                {epg?.matchedAlertsNow && epg.matchedAlertsNow.length > 0 && (
                  <span className="tvSegBtn__dot" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* 18+ Sub-Controls: Live-TV + Eporner + Kacheln + Top/Ausgeblendet */}
            {countryFilter === 'ADULT' && !favoritesOnly && (
              <div className="adultToolbar" role="group" aria-label="18+ Ansicht und Filter">
                <div className="adultToolbar__row">
                  <button
                    type="button"
                    className={`tvGuideCatChip ${adultSubView === 'both' ? 'tvGuideCatChip--active' : ''}`}
                    onClick={() => setAdultSubView('both')}
                  >
                    Beides
                  </button>
                  <button
                    type="button"
                    className={`tvGuideCatChip ${adultSubView === 'live' ? 'tvGuideCatChip--active' : ''}`}
                    onClick={() => setAdultSubView('live')}
                  >
                    🔴 Live ({filteredChannels.length})
                  </button>
                  <button
                    type="button"
                    className={`tvGuideCatChip ${adultSubView === 'eporner' ? 'tvGuideCatChip--active' : ''}`}
                    onClick={() => setAdultSubView('eporner')}
                  >
                    🎬 Eporner
                  </button>
                  <button
                    type="button"
                    className="tvGuideCatChip adultToolbar__wallChip"
                    onClick={() => {
                      setWallInitialMode(adultSubView === 'eporner' ? 'eporner' : 'live');
                      setWallOpen(true);
                    }}
                  >
                    ▦ Kacheln
                  </button>
                </div>
                <div className="adultToolbar__row adultToolbar__quickRow" role="group" aria-label="18+ Schnellfilter">
                  {ADULT_QUICK_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`tvGuideCatChip ${adultQuickFilter === f.id ? 'tvGuideCatChip--active' : ''}`}
                      onClick={() => {
                        setAdultQuickFilter(f.id);
                        const cat = DEFAULT_CATEGORIES.find((c) => c.id === f.cat);
                        if (cat) {
                          setEpornerCatId(cat.id);
                          setEpornerQuery(cat.query);
                          setEpornerOrder(cat.order);
                          loadEpornerVideos({ q: cat.query, order: cat.order, page: 1, append: false, cat: cat.id });
                        }
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="adultToolbar__row">
                  <button
                    type="button"
                    className={`tvGuideCatChip ${adultTopOnly ? 'tvGuideCatChip--active' : ''}`}
                    onClick={() => setAdultTopOnly((v) => !v)}
                  >
                    👍 Nur Top
                  </button>
                  {hiddenAdultCount > 0 && (
                    <button
                      type="button"
                      className={`tvGuideCatChip ${adultShowHidden ? 'tvGuideCatChip--active' : ''}`}
                      onClick={() => setAdultShowHidden((v) => !v)}
                    >
                      {adultShowHidden ? 'Ausgeblendete verbergen' : `Ausgeblendete (${hiddenAdultCount}) anzeigen`}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Row 2: Single Scrollable Category Strip */}
            {countryFilter !== 'ADULT' && !favoritesOnly && availableCategories.length > 1 && (
              <div className="tvGuideCatRow" role="group" aria-label="Kategorien">
                <button
                  type="button"
                  className={`tvGuideCatChip ${categoryFilter === 'ALL' ? 'tvGuideCatChip--active' : ''}`}
                  onClick={() => setCategoryFilter('ALL')}
                >
                  Alle
                </button>
                {availableCategories.map((cat) => (
                  <button
                    key={cat.name}
                    type="button"
                    className={`tvGuideCatChip ${categoryFilter === cat.name ? 'tvGuideCatChip--active' : ''}`}
                    onClick={() => setCategoryFilter(cat.name)}
                  >
                    {getCategoryIcon(cat.name)} {getCategoryShortLabel(cat.name)}
                  </button>
                ))}
              </div>
            )}
          </div>

          {channelsLoading ? (
            <div className="epgLoading">⏳ Lade freie spanische &amp; deutsche Sender…</div>
          ) : channelsError && filteredChannels.length === 0 ? (
            <div className="epgEmpty">{channelsError}</div>
          ) : filteredChannels.length === 0 ? (
            <div className="epgEmpty">
              {favoritesOnly
                ? 'Noch keine Favoriten – tippe auf ☆ neben einem Sender, um ihn hier anzupinnen.'
                : 'Keine Sender für diese Auswahl gefunden.'}
            </div>
          ) : countryFilter === 'ADULT' && adultSubView === 'eporner' ? null : sortMode === 'category' && categoryFilter === 'ALL' && !favoritesOnly && countryFilter !== 'ADULT' ? (
            <div className="tvGuideGrouped">
              {groupedChannels.map((group) => (
                <div key={group.category} className="tvCatSection">
                  <div className="tvCatGroupHeader">
                    <span className="tvCatGroupHeader__title">
                      {getCategoryIcon(group.category)} {group.category}
                    </span>
                    <span className="tvCatGroupHeader__count">{group.items.length}</span>
                  </div>
                  <div className="tvGuideList">
                    {group.items.map((ch) => renderChannelRow(ch))}
                  </div>
                </div>
              ))}
            </div>
          ) : countryFilter === 'ADULT' && adultSubView === 'eporner' ? null : (
            <div className="tvGuideList">
              {filteredChannels.map((ch) => renderChannelRow(ch))}
            </div>
          )}

          {countryFilter === 'ADULT' && !favoritesOnly && adultSubView !== 'live' && (
            <EpornerSection
              videos={epornerVideos}
              loading={epornerLoading}
              error={epornerError}
              hasMore={epornerHasMore}
              activeVideoId={nowPlaying?.kind === 'eporner' ? nowPlaying.video.id : undefined}
              query={epornerQuery}
              order={epornerOrder}
              activeCatId={epornerCatId}
              categoryGroup={adultQuickFilter}
              adultRatings={adultRatings}
              topOnly={adultTopOnly}
              showHidden={adultShowHidden}
              onSelectCategory={(cat: EpornerCategory) => {
                setEpornerCatId(cat.id);
                setEpornerQuery(cat.query);
                setEpornerOrder(cat.order);
                loadEpornerVideos({ q: cat.query, order: cat.order, page: 1, append: false, cat: cat.id });
              }}
              onSearchSubmit={(q: string) => {
                setEpornerCatId('');
                setEpornerQuery(q);
                loadEpornerVideos({ q, order: epornerOrder, page: 1, append: false, cat: '' });
              }}
              onChangeOrder={(ord: string) => {
                setEpornerOrder(ord);
                loadEpornerVideos({ q: epornerQuery, order: ord, page: 1, append: false, cat: epornerCatId });
              }}
              onLoadMore={() => {
                loadEpornerVideos({ q: epornerQuery, order: epornerOrder, page: epornerPage + 1, append: true, cat: epornerCatId });
              }}
              onPlayVideo={handleSelectEpornerVideo}
              onRate={(itemId, rating) => onRateAdultItem?.(itemId, rating)}
              onOpenWall={() => {
                setWallInitialMode('eporner');
                setWallOpen(true);
              }}
            />
          )}
        </section>
      )}

      {/* PANEL A2: HEUTE ABEND TV-PROGRAMM + 🔔 ERINNERN */}
      {subTab === 'tonight' && (
        <section className="remotePanel" aria-label="Jetzt und Gleich im TV">
          <div className="tonightHead">
            <div>
              <h2 className="remotePanel__title">📅 Jetzt &amp; Gleich im TV</h2>
              <p className="remotePanel__sub">
                Nächste 6 Stunden (Europe/Madrid) · DMAX, Pluto Crime &amp; spanisches TV
              </p>
            </div>
            <button
              type="button"
              className="liveSecondaryBtn"
              onClick={fetchTonight}
              disabled={tonightLoading}
            >
              {tonightLoading ? '⏳' : '🔄'}
            </button>
          </div>

          <div className="tvGuideCatRow tonightFilters" role="group" aria-label="Programm filtern">
            {(['ALL', 'DMAX', 'Crime & Polizei', 'Kino & Serien', 'Vollprogramm'] as TonightFilter[]).map(
              (f) => (
                <button
                  key={f}
                  type="button"
                  className={`tvGuideCatChip ${tonightFilter === f ? 'tvGuideCatChip--active' : ''}`}
                  onClick={() => setTonightFilter(f)}
                >
                  {f === 'ALL' ? 'Alle' : f}
                </button>
              )
            )}
          </div>

          {tonightLoading && tonightItems.length === 0 ? (
            <div className="epgLoading">⏳ Lade Programm für die nächsten 6 Stunden…</div>
          ) : tonightError && tonightItems.length === 0 ? (
            <div className="epgFallback">⚠️ {tonightError}</div>
          ) : filteredTonightItems.length === 0 ? (
            <div className="alertsEmpty">Keine Sendungen in dieser Kategorie für die nächsten 6 Stunden.</div>
          ) : (
            <div className="tonightList">
              {filteredTonightItems.map((item) => {
                const reminded = isShowReminded(item.cleanTitle || item.title);
                const playableChannel = item.playable
                  ? allChannels.find((c) => c.id === item.channelId) || null
                  : null;
                return (
                  <article
                    key={item.id}
                    className={`tonightCard ${item.isLive ? 'tonightCard--live' : ''}`}
                  >
                    <div className="tonightCard__top">
                      <span className="tonightCard__time">{item.timeLabel}</span>
                      <span className="tonightCard__channel">{item.channelName}</span>
                      <span className="tonightCard__cat">{item.category}</span>
                      {item.isLive && (
                        <span className="tonightCard__liveBadge">
                          ● Live · noch {item.remainingMin} Min.
                        </span>
                      )}
                    </div>

                    <h3 className="tonightCard__title">{item.title}</h3>

                    {item.isLive && (
                      <div className="tvGuideRow__progressTrack" aria-hidden="true">
                        <div
                          className="tvGuideRow__progressFill"
                          style={{ width: `${item.progressPct}%` }}
                        />
                      </div>
                    )}

                    <div className="tonightCard__actions">
                      {item.isLive && playableChannel && (
                        <button
                          type="button"
                          className="tonightBtn tonightBtn--play"
                          onClick={() => handleSelectChannel(playableChannel, false)}
                        >
                          ▶ Einschalten
                        </button>
                      )}
                      {item.isLive && !playableChannel && item.externalUrl && (
                        <a
                          href={item.externalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="tonightBtn tonightBtn--play"
                        >
                          ▶ Einschalten (Tivify) ↗
                        </a>
                      )}
                      <button
                        type="button"
                        className={`tonightBtn ${reminded ? 'tonightBtn--reminded' : 'tonightBtn--remind'}`}
                        disabled={reminded || remindBusyId === item.id}
                        onClick={() => handleRemindShow(item)}
                      >
                        {reminded
                          ? '✅ Gemerkt'
                          : remindBusyId === item.id
                          ? '⏳ Speichere…'
                          : '🔔 Erinnern'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* PANEL RADIO: 📻 SPANISCHES RADIO ZUM LERNEN */}
      {subTab === 'radio' && (
        <RadioPlayerPanel
          stations={radioStations}
          loading={radioLoading}
          onStopTvForRadio={() => setNowPlaying(null)}
        />
      )}

      {/* PANEL B: DMAX & POLIZEI (TIVIFY LIVE + PLUTO CRIME LIVE + INLINE EPISODES + EPG) */}
      {subTab === 'dmax' && (
        <section className="remotePanel" aria-label="DMAX und Polizei-Folgen">
          <div className="dmaxTivifyBar">
            <div className="dmaxTivifyBar__text">
              <strong>📺 DMAX España Live</strong>
              <span>Offizieller Gratis-Livestream (Free-Account) · inkl. iPhone-PiP in der App</span>
            </div>
            <div className="dmaxTivifyBar__actions">
              <a
                href="https://tivify.tv/inicio"
                target="_blank"
                rel="noopener noreferrer"
                className="dmaxTivifyBar__primary"
              >
                📺 DMAX Live (Tivify Free) ↗
              </a>
              <a
                href="https://apps.apple.com/es/app/tivify-tv/id1517127957"
                target="_blank"
                rel="noopener noreferrer"
                className="dmaxTivifyBar__app"
              >
                📱 Tivify iPhone-App ↗
              </a>
            </div>
          </div>

          {plutoCrimeChannels.length > 0 && (
            <div className="plutoCrimeBox">
              <div className="plutoCrimeBox__head">
                <h3 className="plutoCrimeBox__title">🚨 Spanische Polizei- &amp; Crime-Livestreams (Pluto TV ES)</h3>
                <span className="plutoCrimeBox__sub">Direkt im Player abspielbar · ohne Login</span>
              </div>
              <div className="tvGuideList">
                {plutoCrimeChannels.map((ch) => {
                  const isSelected = nowPlaying?.kind === 'channel' && nowPlaying.channel.id === ch.id;
                  const isPrev = previewChannel?.id === ch.id;
                  const chEpg = liveEpg[ch.id];
                  const nowProg = chEpg?.now ?? null;
                  const nextProg = chEpg?.next ?? null;
                  return (
                    <div key={ch.id} className={`tvGuideRow ${isSelected ? 'tvGuideRow--active' : ''}`}>
                      <button
                        type="button"
                        className="tvGuideRow__main"
                        onClick={() => handleSelectChannel(ch, false)}
                      >
                        <span className="tvGuideRow__logoWrap">
                          {ch.logo ? (
                            <img src={ch.logo} alt="" className="tvGuideRow__logo" loading="lazy" />
                          ) : (
                            <span className="tvGuideRow__flag">🇪🇸</span>
                          )}
                        </span>
                        <span className="tvGuideRow__body">
                          <span className="tvGuideRow__head">
                            <span className="tvGuideRow__name">{ch.name}</span>
                            <span className="tvGuideRow__cat">🇪🇸 Crime &amp; Polizei</span>
                            {isSelected && <span className="tvGuideRow__liveBadge">● Live</span>}
                          </span>
                          {nowProg ? (
                            <span className="tvGuideRow__epg">
                              <span className="tvGuideRow__epgTop">
                                <span className="tvGuideRow__showTitle">{nowProg.title}</span>
                                <span className="tvGuideRow__showMeta">
                                  noch {nowProg.remainingMin} Min. · {nowProg.timeLabel}
                                </span>
                              </span>
                              <span className="tvGuideRow__progressTrack" aria-hidden="true">
                                <span
                                  className="tvGuideRow__progressFill"
                                  style={{ width: `${nowProg.progressPct}%` }}
                                />
                              </span>
                              {nextProg && (
                                <span className="tvGuideRow__next">
                                  Danach ({nextProg.timeLabel}): {nextProg.title}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="tvGuideRow__desc">
                              {ch.description || 'Pluto TV · Live'}
                            </span>
                          )}
                        </span>
                      </button>
                      <div className="tvGuideRow__actions">
                        {onToggleFavoriteChannel && (
                          <button
                            type="button"
                            className={`tvGuideRow__starBtn ${favoriteSet.has(ch.id) ? 'tvGuideRow__starBtn--active' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavoriteChannel(ch.id);
                            }}
                            aria-label={favoriteSet.has(ch.id) ? `${ch.name} aus Favoriten entfernen` : `${ch.name} zu Favoriten hinzufügen`}
                            title={favoriteSet.has(ch.id) ? 'Aus Favoriten entfernen' : 'Als Favorit anpinnen'}
                          >
                            {favoriteSet.has(ch.id) ? '★' : '☆'}
                          </button>
                        )}
                        {!isSelected && (
                          <button
                            type="button"
                            className={`tvGuideRow__previewBtn ${isPrev ? 'tvGuideRow__previewBtn--active' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewChannel((prev) => (prev?.id === ch.id ? null : ch));
                            }}
                            aria-label={`Live-Vorschau für ${ch.name}`}
                            title="Stumme Live-Vorschau unter dem Player"
                          >
                            👁
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="remotePanel__head">
            <div>
              <h2 className="remotePanel__title">🚓 DMAX Fuerzas de Seguridad</h2>
              <p className="remotePanel__sub">
                Tippe eine Folge an – sie läuft direkt oben im Player ohne Weiterleitung.
              </p>
            </div>
          </div>

          <div className="chipRow dmaxSeriesChips" role="group" aria-label="DMAX Reihen filtern">
            <button
              type="button"
              className={`filterChip ${dmaxSeriesFilter === 'ALL' ? 'filterChip--active' : ''}`}
              onClick={() => setDmaxSeriesFilter('ALL')}
            >
              Alle ({DMAX_YOUTUBE_EPISODES.length})
            </button>
            {dmaxSeriesList.map(({ series, count }) => (
              <button
                key={series}
                type="button"
                className={`filterChip ${dmaxSeriesFilter === series ? 'filterChip--active' : ''}`}
                onClick={() => setDmaxSeriesFilter(series)}
              >
                {series} ({count})
              </button>
            ))}
          </div>

          <div className="dmaxYtGrid">
            {filteredDmaxEpisodes.map((ep) => {
              const isSelected =
                nowPlaying?.kind === 'episode' && nowPlaying.episode.id === ep.id;
              const epProg = playbackProgress[ep.id];
              const epHasResume = isResumableProgress(epProg);
              const epPct = epHasResume ? progressPercent(epProg) : 0;
              return (
                <button
                  key={ep.id}
                  type="button"
                  className={`dmaxYtCard ${isSelected ? 'dmaxYtCard--active' : ''}`}
                  onClick={() => handleSelectEpisode(ep, true)}
                >
                  <div className="dmaxYtCard__thumbWrap">
                    <img
                      src={`https://i.ytimg.com/vi/${ep.youtubeId}/hqdefault.jpg`}
                      alt={ep.title}
                      className="dmaxYtCard__thumb"
                      loading="lazy"
                    />
                    <span className="dmaxYtCard__seriesBadge">{ep.series}</span>
                    <span className="dmaxYtCard__lang">{ep.language}</span>
                    {ep.duration && (
                      <span className="dmaxYtCard__duration">{ep.duration}</span>
                    )}
                    {epHasResume && epProg && (
                      <>
                        <span className="resumePill resumePill--sm">
                          ▶ Weiter ab {formatProgressTime(epProg.positionSec)}
                        </span>
                        <span className="resumeBarTrack" aria-hidden="true">
                          <span className="resumeBarFill" style={{ width: `${epPct}%` }} />
                        </span>
                      </>
                    )}
                  </div>
                  <div className="dmaxYtCard__body">
                    <h3 className="dmaxYtCard__title">{ep.title}</h3>
                    <p className="dmaxYtCard__note">{ep.note}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Compact DMAX Live EPG underneath */}
          <div className="remoteEpgBox">
            <div className="remoteEpgBox__head">
              <div>
                <h3 className="remoteEpgBox__title">📺 DMAX España · Programm heute</h3>
                <span className="remoteEpgBox__tz">Zeiten in Europe/Madrid</span>
              </div>
              <button
                type="button"
                className="liveSecondaryBtn"
                onClick={() => fetchEpg(false)}
                disabled={epgLoading}
              >
                {epgLoading ? '⏳' : '🔄 EPG'}
              </button>
            </div>

            {epg?.matchedAlertsNow && epg.matchedAlertsNow.length > 0 && (
              <div className="epgAlertBanner" role="status">
                {epg.matchedAlertsNow.map((m) => (
                  <div key={`${m.keyword}-${m.start}`} className="epgAlertBanner__row">
                    <span>
                      {m.status === 'live' ? '🔴 JETZT LIVE' : '⏰ Gleich auf DMAX'}:{' '}
                      <strong>{m.title}</strong> ({m.startLocal}–{m.endLocal} Uhr)
                    </span>
                    <span className="epgMatchPill">🔔 {m.keyword}</span>
                  </div>
                ))}
              </div>
            )}

            {epgLoading && !epg ? (
              <div className="epgLoading">⏳ Lade DMAX-Programm…</div>
            ) : epg?.ok ? (
              <>
                <div className="epgNowNextGrid">
                  {epg.current && (
                    <div
                      className={`epgCard epgCard--live ${
                        epg.current.matchedAlert ? 'epgCard--matched' : ''
                      }`}
                    >
                      <div className="epgCard__top">
                        <span className="liveBadge">● JETZT LIVE</span>
                        <span className="epgCard__time">
                          {epg.current.startLocal}–{epg.current.endLocal} Uhr
                        </span>
                      </div>
                      <h4 className="epgCard__title">{epg.current.title}</h4>
                      {epg.current.matchedAlert && (
                        <span className="epgMatchPill">🔔 {epg.current.matchedAlert}</span>
                      )}
                    </div>
                  )}

                  {epg.next && (
                    <div
                      className={`epgCard ${epg.next.matchedAlert ? 'epgCard--matched' : ''}`}
                    >
                      <div className="epgCard__top">
                        <span className="epgNextBadge">DANACH</span>
                        <span className="epgCard__time">
                          {epg.next.startLocal}–{epg.next.endLocal} Uhr
                        </span>
                      </div>
                      <h4 className="epgCard__title">{epg.next.title}</h4>
                      {epg.next.matchedAlert && (
                        <span className="epgMatchPill">🔔 {epg.next.matchedAlert}</span>
                      )}
                    </div>
                  )}
                </div>

                {visibleUpcoming.length > 0 && (
                  <div className="epgUpcoming">
                    <div className="epgUpcoming__head">
                      <span>Nächste Sendungen</span>
                      {epg.upcoming.length > 8 && (
                        <button
                          type="button"
                          className="epgToggleBtn"
                          onClick={() => setShowAllUpcoming((v) => !v)}
                        >
                          {showAllUpcoming ? 'Weniger' : `Alle ${epg.upcoming.length} zeigen`}
                        </button>
                      )}
                    </div>
                    <div className="epgUpcoming__list">
                      {visibleUpcoming.map((ev) => (
                        <div
                          key={ev.id}
                          className={`epgRow ${ev.matchedAlert ? 'epgRow--matched' : ''}`}
                        >
                          <span className="epgRow__time">{ev.startDateLocal}</span>
                          <span className="epgRow__title">{ev.title}</span>
                          {ev.matchedAlert && (
                            <span className="epgMatchPill epgMatchPill--sm">
                              🔔 {ev.matchedAlert}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="epgFallback">
                ⚠️ {epg?.error || 'Live-Programm gerade nicht erreichbar.'}
              </div>
            )}

            <p className="remoteDmaxNote">
              DMAX España hat den alten Web-Direktstream eingestellt. Live läuft DMAX kostenlos über{' '}
              <a
                href="https://tivify.tv/inicio"
                target="_blank"
                rel="noopener noreferrer"
              >
                📺 DMAX Live (Tivify Free) ↗
              </a>{' '}
              oder die{' '}
              <a
                href="https://apps.apple.com/es/app/tivify-tv/id1517127957"
                target="_blank"
                rel="noopener noreferrer"
              >
                Tivify iPhone-App ↗
              </a>
              .
            </p>
          </div>
        </section>
      )}

      {/* PANEL C: PROGRAMM-BENACHRICHTIGUNGEN */}
      {subTab === 'alerts' && (
        <section className="remotePanel" aria-label="Programm-Benachrichtigungen">
          <div className="alertsCard__head">
            <div>
              <h2 className="remotePanel__title">🔔 Programm-Benachrichtigungen</h2>
              <p className="remotePanel__sub">
                Meldet dir hier im Chat (und optional im Browser), sobald eine Wunsch-Sendung auf DMAX läuft.
              </p>
            </div>
            <div className="alertsCard__headActions">
              <button
                type="button"
                className={`liveSecondaryBtn ${browserNotify ? 'liveSecondaryBtn--active' : ''}`}
                onClick={handleToggleBrowserNotify}
                disabled={notifyPermission === 'unsupported'}
              >
                {browserNotify ? '🔔 Browser-Hinweis: AN' : '🔕 Browser-Hinweis: AUS'}
              </button>
              <button
                type="button"
                className="liveSecondaryBtn"
                onClick={handleResetDefaultAlerts}
                disabled={alertBusy}
              >
                ↺ Standard
              </button>
            </div>
          </div>

          <form className="alertAddForm" onSubmit={handleAddAlert}>
            <input
              type="text"
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              placeholder="Sendung hinzufügen (z. B. Control de Fronteras, 091…)"
              className="alertAddForm__input"
              maxLength={80}
              aria-label="Suchbegriff für Sendung"
            />
            <select
              value={newChannel}
              onChange={(e) => setNewChannel(e.target.value as AlertChannel)}
              className="alertAddForm__select"
              aria-label="Sender"
            >
              <option value="DMAX España">DMAX España</option>
              <option value="Alle Sender">Alle Sender</option>
            </select>
            <button
              type="submit"
              className="primaryCta alertAddForm__btn"
              disabled={alertBusy || !newKeyword.trim()}
            >
              + Hinzufügen
            </button>
          </form>

          {alertStatusMsg && (
            <div className="alertStatusMsg" role="status">
              {alertStatusMsg}
            </div>
          )}

          {alertsLoading && alerts.length === 0 ? (
            <div className="epgLoading">⏳ Lade Benachrichtigungen…</div>
          ) : alerts.length === 0 ? (
            <div className="alertsEmpty">
              Keine Sendungen aktiv. Füge oben eine hinzu oder tippe auf „↺ Standard“.
            </div>
          ) : (
            <div className="alertsList">
              {alerts.map((alert) => (
                <div
                  key={alert.id}
                  className={`alertItem ${alert.enabled ? '' : 'alertItem--paused'}`}
                >
                  <label className="alertSwitch">
                    <input
                      type="checkbox"
                      checked={alert.enabled}
                      onChange={() => handleToggleAlert(alert)}
                    />
                    <span className="alertSwitch__track" aria-hidden="true" />
                    <span className="alertItem__text">
                      <strong>{alert.keyword}</strong>
                      <span className="alertItem__chan">{alert.channel}</span>
                    </span>
                  </label>
                  <button
                    type="button"
                    className="alertRemoveBtn"
                    onClick={() => handleRemoveAlert(alert)}
                    aria-label={`${alert.keyword} rausnehmen`}
                  >
                    ✕ Rausnehmen
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* PANEL D: EIGENE SENDER & M3U (EINFACH & INTUITIV) */}
      {subTab === 'm3u' && (
        <section className="remotePanel" aria-label="Eigene Sender und M3U">
          {/* CARD 1: EINZELNEN SENDER / STREAM HINZUFÜGEN */}
          <div className="m3uPanel m3uPanel--primary">
            <div className="m3uPanel__head">
              <div>
                <h2 className="remotePanel__title">➕ Einzelnen Sender / Stream hinzufügen</h2>
                <p className="remotePanel__sub">
                  Einfach Namen und Stream-Link (.m3u8) eingeben – der Sender bleibt lokal auf deinem Gerät und erscheint sofort unter „📺 Sender“.
                </p>
              </div>
            </div>

            <form className="singleChForm" onSubmit={handleAddSingleChannel}>
              <label className="singleChField">
                <span className="singleChField__label">Sendername</span>
                <input
                  type="text"
                  value={singleName}
                  onChange={(e) => setSingleName(e.target.value)}
                  placeholder="z. B. DMAX, Mein Sender"
                  className="alertAddForm__input"
                  autoComplete="off"
                />
              </label>

              <label className="singleChField">
                <span className="singleChField__label">Stream-Link (.m3u8)</span>
                <input
                  type="url"
                  value={singleUrl}
                  onChange={(e) => setSingleUrl(e.target.value)}
                  placeholder="https://…/stream.m3u8"
                  className="alertAddForm__input"
                  autoComplete="off"
                  required
                />
              </label>

              <button
                type="submit"
                className="primaryCta singleChSubmit"
                disabled={!singleUrl.trim()}
              >
                + Als Sender speichern
              </button>
            </form>

            {m3uFeedback && (
              <div
                className={`m3uFeedback ${
                  m3uFeedback.type === 'err' ? 'm3uFeedback--err' : 'm3uFeedback--ok'
                }`}
                role="status"
              >
                {m3uFeedback.text}
              </div>
            )}

            {customChannels.length > 0 && (
              <div className="customChList">
                <div className="customChList__head">
                  <strong>📁 Deine eigenen Sender ({customChannels.length})</strong>
                  <button
                    type="button"
                    className="alertRemoveBtn"
                    onClick={handleClearCustomM3u}
                  >
                    🗑 Alle leeren
                  </button>
                </div>
                <div className="customChList__items">
                  {customChannels.map((ch) => {
                    const isPlaying =
                      nowPlaying?.kind === 'channel' && nowPlaying.channel.id === ch.id;
                    let shortHost = '';
                    try {
                      shortHost = new URL(ch.streamUrl).hostname.replace(/^www\./, '');
                    } catch {
                      shortHost = ch.streamUrl.slice(0, 32);
                    }
                    return (
                      <div key={ch.id} className="customChRow">
                        <button
                          type="button"
                          className={`customChRow__play ${isPlaying ? 'customChRow__play--active' : ''}`}
                          onClick={() => handleSelectChannel(ch, true)}
                        >
                          <span className="customChRow__icon">{isPlaying ? '●' : '▶'}</span>
                          <span className="customChRow__info">
                            <span className="customChRow__name">{ch.name}</span>
                            <span className="customChRow__host">{shortHost}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="customChRow__del"
                          onClick={() => handleRemoveCustomChannel(ch.id)}
                          aria-label={`${ch.name} löschen`}
                          title="Entfernen"
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* CARD 2 (EINKLAPPBAR): GANZE M3U-PLAYLIST LADEN */}
          <div className="m3uPanel m3uPanel--secondary">
            <button
              type="button"
              className="m3uCollapseToggle"
              aria-expanded={playlistOpen}
              onClick={() => setPlaylistOpen((v) => !v)}
            >
              <span>📋 Ganze M3U-Playlist laden (URL oder Datei)</span>
              <span className="m3uCollapseToggle__chev">{playlistOpen ? '▾' : '▸'}</span>
            </button>

            {playlistOpen && (
              <div className="m3uCollapseBody">
                <form className="m3uUrlForm" onSubmit={handleImportM3uUrl}>
                  <input
                    type="url"
                    value={m3uUrl}
                    onChange={(e) => setM3uUrl(e.target.value)}
                    placeholder="https://…/playlist.m3u8"
                    className="alertAddForm__input"
                  />
                  <button
                    type="submit"
                    className="primaryCta"
                    disabled={m3uBusy || !m3uUrl.trim()}
                  >
                    {m3uBusy ? '⏳ Lädt…' : 'URL laden'}
                  </button>
                </form>

                <div className="m3uRawBlock">
                  <textarea
                    rows={3}
                    value={m3uRaw}
                    onChange={(e) => setM3uRaw(e.target.value)}
                    placeholder={'Oder #EXTM3U-Text hier einfügen…\n#EXTINF:-1,Mein Sender\nhttps://…/stream.m3u8'}
                    className="m3uTextarea"
                  />
                  <div className="m3uRawActions">
                    <button
                      type="button"
                      className="liveSecondaryBtn"
                      onClick={handleImportM3uText}
                      disabled={!m3uRaw.trim()}
                    >
                      Text importieren
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".m3u,.m3u8,.txt"
                      onChange={handleM3uFileChange}
                      style={{ display: 'none' }}
                    />
                    <button
                      type="button"
                      className="liveSecondaryBtn"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      📄 .m3u-Datei wählen
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
