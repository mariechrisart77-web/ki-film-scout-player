import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import type { LiveChannel } from '../model/liveTv';

interface LiveWallOverlayProps {
  channels: LiveChannel[];
  favoriteChannels: LiveChannel[];
  currentChannelId?: string;
  prioritizeFiltered?: boolean;
  titleOverride?: string;
  onSelectChannel: (channel: LiveChannel) => void;
  onClose: () => void;
}

interface LiveWallTileProps {
  channel: LiveChannel;
  staggerDelayMs: number;
  isCurrent: boolean;
  isFavorite: boolean;
  onSelect: () => void;
  onError: (channelId: string) => void;
}

function LiveWallTile({
  channel,
  staggerDelayMs,
  isCurrent,
  isFavorite,
  onSelect,
  onError,
}: LiveWallTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const reportedErrorRef = useRef(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel.streamUrl) return;

    let cancelled = false;
    let hls: Hls | null = null;
    let timeoutId: number | null = null;
    reportedErrorRef.current = false;
    setStatus('loading');

    const clearErrTimeout = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const triggerError = () => {
      if (cancelled) return;
      clearErrTimeout();
      setStatus('error');
      if (!reportedErrorRef.current) {
        reportedErrorRef.current = true;
        onErrorRef.current(channel.id);
      }
    };

    const onLoadedMetadata = () => {
      if (!cancelled) video.play().catch(() => {});
    };

    const onPlaying = () => {
      if (cancelled) return;
      clearErrTimeout();
      setStatus('playing');
    };

    video.muted = true;
    video.defaultMuted = true;
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadeddata', onPlaying);
    video.addEventListener('error', triggerError);

    const startStream = () => {
      if (cancelled) return;

      timeoutId = window.setTimeout(() => {
        if (!cancelled) {
          setStatus((prev) => {
            if (prev === 'loading') {
              if (!reportedErrorRef.current) {
                reportedErrorRef.current = true;
                onErrorRef.current(channel.id);
              }
              return 'error';
            }
            return prev;
          });
        }
      }, 11000);

      const isAppleSafari =
        typeof navigator !== 'undefined' &&
        (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
          /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent));
      const canNativeHls =
        isAppleSafari &&
        (video.canPlayType('application/vnd.apple.mpegurl') !== '' ||
          video.canPlayType('application/x-mpegURL') !== '');
      if (canNativeHls) {
        video.src = channel.streamUrl;
        video.load();
        video.play().catch(() => {});
      } else if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          startLevel: 0,
          maxBufferLength: 6,
          maxMaxBufferLength: 10,
          manifestLoadingTimeOut: 8000,
          levelLoadingTimeOut: 8000,
          fragLoadingTimeOut: 10000,
        });
        hls.autoLevelCapping = 0;
        hls.loadSource(channel.streamUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!cancelled) {
            video.play().catch(() => {});
          }
        });
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (data.fatal && !cancelled) {
            triggerError();
          }
        });
      } else {
        triggerError();
      }
    };

    const staggerTimer =
      staggerDelayMs > 0 ? window.setTimeout(startStream, staggerDelayMs) : null;
    if (staggerTimer === null) {
      startStream();
    }

    return () => {
      cancelled = true;
      if (staggerTimer !== null) window.clearTimeout(staggerTimer);
      clearErrTimeout();
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('loadeddata', onPlaying);
      video.removeEventListener('error', triggerError);
      if (hls) {
        try {
          hls.destroy();
        } catch {
          // ignore
        }
        hls = null;
      }
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
    };
  }, [channel.id, channel.streamUrl, staggerDelayMs]);

  const flag = channel.country === 'ES' ? '🇪🇸' : channel.country === 'DE' ? '🇩🇪' : '📁';

  return (
    <button
      type="button"
      className={`kfWallTile ${isCurrent ? 'kfWallTile--current' : ''}`}
      onClick={onSelect}
      aria-label={`Zu ${channel.name} wechseln`}
    >
      <video
        ref={videoRef}
        className="kfWallTile__video"
        autoPlay
        muted
        playsInline
        preload="auto"
        webkit-playsinline="true"
      />

      {status === 'loading' && (
        <div className="kfWallTile__state">
          <span>Verbinde…</span>
        </div>
      )}

      {status === 'error' && (
        <div className="kfWallTile__state kfWallTile__state--err">
          <span>Offline</span>
        </div>
      )}

      <div className="kfWallTile__topBadges">
        {isFavorite && <span className="kfWallTile__fav">★</span>}
        {status === 'playing' && <span className="kfWallTile__liveDot" aria-label="Live" />}
      </div>

      <div className="kfWallTile__footer">
        <span className="kfWallTile__flag">{flag}</span>
        <span className="kfWallTile__name">{channel.name}</span>
      </div>
    </button>
  );
}

export default function LiveWallOverlay({
  channels,
  favoriteChannels,
  currentChannelId,
  prioritizeFiltered = false,
  titleOverride,
  onSelectChannel,
  onClose,
}: LiveWallOverlayProps) {
  const pageSize = 12;
  const favIdSet = useMemo(() => new Set(favoriteChannels.map((c) => c.id)), [favoriteChannels]);

  const orderedPool = useMemo(() => {
    const seen = new Set<string>();
    const out: LiveChannel[] = [];
    if (!prioritizeFiltered) {
      for (const ch of favoriteChannels) {
        if (!seen.has(ch.id)) {
          seen.add(ch.id);
          out.push(ch);
        }
      }
    }
    for (const ch of channels) {
      if (!seen.has(ch.id)) {
        seen.add(ch.id);
        out.push(ch);
      }
    }
    return out;
  }, [favoriteChannels, channels, prioritizeFiltered]);

  const channelById = useMemo(() => {
    const map = new Map<string, LiveChannel>();
    for (const ch of orderedPool) map.set(ch.id, ch);
    return map;
  }, [orderedPool]);

  const [page, setPage] = useState(0);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [slotIds, setSlotIds] = useState<string[]>(() =>
    orderedPool.slice(0, pageSize).map((c) => c.id)
  );
  const [swappedCount, setSwappedCount] = useState(0);

  // Re-initialize slots when page or pool changes
  const healthyPool = useMemo(() => {
    const failedSet = new Set(failedIds);
    const healthy = orderedPool.filter((c) => !failedSet.has(c.id));
    return healthy.length > 0 ? healthy : orderedPool;
  }, [orderedPool, failedIds]);

  const totalPages = Math.max(1, Math.ceil(healthyPool.length / pageSize));
  const safePage = page % totalPages;

  useEffect(() => {
    const start = (page % Math.max(1, Math.ceil(orderedPool.length / pageSize))) * pageSize;
    const failedSet = new Set(failedIds);
    const candidates = orderedPool.filter((c) => !failedSet.has(c.id));
    const pool = candidates.length > 0 ? candidates : orderedPool;
    const nextSlots: string[] = [];
    for (let i = 0; i < Math.min(pageSize, pool.length); i++) {
      nextSlots.push(pool[(start + i) % pool.length].id);
    }
    setSlotIds(nextSlots);
    // Only reset on page or orderedPool change (not on every failedIds swap)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, orderedPool]);

  const handleTileError = useCallback(
    (failedId: string) => {
      setFailedIds((prevFailed) => {
        const nextFailed = prevFailed.includes(failedId) ? prevFailed : [...prevFailed, failedId];
        const failedSet = new Set(nextFailed);

        setSlotIds((prevSlots) => {
          const slotIdx = prevSlots.indexOf(failedId);
          if (slotIdx === -1) return prevSlots;
          const activeSet = new Set(prevSlots);
          const replacement = orderedPool.find(
            (c) => !failedSet.has(c.id) && !activeSet.has(c.id)
          );
          if (!replacement) return prevSlots;
          const updated = [...prevSlots];
          updated[slotIdx] = replacement.id;
          setSwappedCount((n) => n + 1);
          return updated;
        });

        return nextFailed;
      });
    },
    [orderedPool]
  );

  const visibleTiles = useMemo(
    () =>
      slotIds
        .map((id) => channelById.get(id))
        .filter((c): c is LiveChannel => Boolean(c)),
    [slotIds, channelById]
  );

  const favCountInSlice = visibleTiles.filter((c) => favIdSet.has(c.id)).length;
  const subtitle = useMemo(() => {
    const swapHint = swappedCount > 0 ? ` · ${swappedCount} Offline ersetzt` : '';
    if (prioritizeFiltered) {
      return `${visibleTiles.length} gefilterte Sender · stumm${swapHint}`;
    }
    if (safePage === 0) {
      if (favCountInSlice >= visibleTiles.length && favCountInSlice > 0) {
        return `Deine ${favCountInSlice} Favoriten · stumm${swapHint}`;
      }
      if (favCountInSlice > 0) {
        const extra = visibleTiles.length - favCountInSlice;
        return `Favoriten (${favCountInSlice}) + ${extra} Live-Tipps${swapHint}`;
      }
      return `Top ${visibleTiles.length} Live-Sender · stumm${swapHint}`;
    }
    return `Seite ${safePage + 1}/${totalPages} · ${orderedPool.length} Sender${swapHint}`;
  }, [prioritizeFiltered, safePage, favCountInSlice, visibleTiles.length, totalPages, orderedPool.length, swappedCount]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const overlay = (
    <div
      className="kfWallOverlay"
      role="dialog"
      aria-modal="true"
      aria-label="12er-Live-Wall"
      onClick={onClose}
    >
      <div className="kfWallSheet" onClick={(e) => e.stopPropagation()}>
        <header className="kfWallHeader">
          <div className="kfWallHeader__titleWrap">
            <h2 className="kfWallHeader__title">{titleOverride || '▦ 12er-Live-Wall'}</h2>
            <span className="kfWallHeader__sub">{subtitle}</span>
          </div>
          <div className="kfWallHeader__actions">
            {totalPages > 1 && (
              <button
                type="button"
                className="kfWallBtn kfWallBtn--next"
                onClick={() => setPage((p) => p + 1)}
              >
                ↻ Andere 12
              </button>
            )}
            <button
              type="button"
              className="kfWallBtn kfWallBtn--close"
              onClick={onClose}
              aria-label="12er-Live-Wall schließen"
            >
              ✕
            </button>
          </div>
        </header>

        <div className="kfWallGrid">
          {visibleTiles.map((ch, idx) => (
            <LiveWallTile
              key={ch.id}
              channel={ch}
              staggerDelayMs={idx * 85}
              isCurrent={ch.id === currentChannelId}
              isFavorite={favIdSet.has(ch.id)}
              onSelect={() => {
                onSelectChannel(ch);
                onClose();
              }}
              onError={handleTileError}
            />
          ))}
        </div>

        <footer className="kfWallFooter">
          12× Live stumm · Tipp auf Kachel = Vollbild mit Ton · Offline-Kacheln werden automatisch ersetzt
        </footer>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
}
