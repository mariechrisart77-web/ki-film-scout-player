import { useEffect, useMemo, useRef, useState } from 'react';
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
}

function LiveWallTile({
  channel,
  staggerDelayMs,
  isCurrent,
  isFavorite,
  onSelect,
}: LiveWallTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !channel.streamUrl) return;

    let cancelled = false;
    let hls: Hls | null = null;
    let timeoutId: number | null = null;
    setStatus('loading');

    const clearErrTimeout = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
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

    const onError = () => {
      if (cancelled) return;
      clearErrTimeout();
      setStatus('error');
    };

    video.muted = true;
    video.defaultMuted = true;
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('loadeddata', onPlaying);
    video.addEventListener('error', onError);

    const startStream = () => {
      if (cancelled) return;

      timeoutId = window.setTimeout(() => {
        if (!cancelled) {
          setStatus((prev) => (prev === 'loading' ? 'error' : prev));
        }
      }, 9000);

      const canNativeHls = video.canPlayType('application/vnd.apple.mpegurl') !== '';
      if (canNativeHls) {
        video.src = channel.streamUrl;
        video.load();
        video.play().catch(() => {
          // Autoplay muted retry handled by browser
        });
      } else if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          startLevel: 0,
          maxBufferLength: 6,
          maxMaxBufferLength: 10,
          manifestLoadingTimeOut: 6000,
          levelLoadingTimeOut: 6000,
          fragLoadingTimeOut: 8000,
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
            clearErrTimeout();
            setStatus('error');
          }
        });
      } else {
        clearErrTimeout();
        setStatus('error');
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
      video.removeEventListener('error', onError);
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
  }, [channel.streamUrl, staggerDelayMs]);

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
  const [page, setPage] = useState(0);

  const favIdSet = useMemo(() => new Set(favoriteChannels.map((c) => c.id)), [favoriteChannels]);

  // Order: when a specific filter (e.g. 🔞 18+ or category) is active, show those filtered channels directly;
  // otherwise put user favorites first, followed by active live channels without duplicates.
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

  const pageSize = 8;
  const totalPages = Math.max(1, Math.ceil(orderedPool.length / pageSize));
  const safePage = page % totalPages;
  const startIdx = safePage * pageSize;
  const visibleTiles = orderedPool.slice(startIdx, startIdx + pageSize);

  const favCountInSlice = visibleTiles.filter((c) => favIdSet.has(c.id)).length;
  const subtitle = useMemo(() => {
    if (prioritizeFiltered) {
      return `${visibleTiles.length} gefilterte Sender · stumm · Tipp zum Auswählen`;
    }
    if (safePage === 0) {
      if (favCountInSlice >= visibleTiles.length && favCountInSlice > 0) {
        return `Deine ${favCountInSlice} Favoriten · stumm`;
      }
      if (favCountInSlice > 0) {
        const extra = visibleTiles.length - favCountInSlice;
        return `Deine Favoriten (${favCountInSlice}) + ${extra} Live-Tipps · stumm`;
      }
      return `Top ${visibleTiles.length} Live-Sender · stumm`;
    }
    return `Sender ${startIdx + 1}–${startIdx + visibleTiles.length} von ${orderedPool.length} · stumm`;
  }, [prioritizeFiltered, safePage, favCountInSlice, visibleTiles.length, startIdx, orderedPool.length]);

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
      aria-label="8er-Live-Wall"
      onClick={onClose}
    >
      <div className="kfWallSheet" onClick={(e) => e.stopPropagation()}>
        <header className="kfWallHeader">
          <div className="kfWallHeader__titleWrap">
            <h2 className="kfWallHeader__title">{titleOverride || '📺 8er-Live-Wall'}</h2>
            <span className="kfWallHeader__sub">{subtitle}</span>
          </div>
          <div className="kfWallHeader__actions">
            {totalPages > 1 && (
              <button
                type="button"
                className="kfWallBtn kfWallBtn--next"
                onClick={() => setPage((p) => (p + 1) % totalPages)}
              >
                ↻ Andere 8
              </button>
            )}
            <button
              type="button"
              className="kfWallBtn kfWallBtn--close"
              onClick={onClose}
              aria-label="8er-Live-Wall schließen"
            >
              ✕ Schließen
            </button>
          </div>
        </header>

        <div className="kfWallGrid">
          {visibleTiles.map((ch, idx) => (
            <LiveWallTile
              key={ch.id}
              channel={ch}
              staggerDelayMs={idx * 100}
              isCurrent={ch.id === currentChannelId}
              isFavorite={favIdSet.has(ch.id)}
              onSelect={() => {
                onSelectChannel(ch);
                onClose();
              }}
            />
          ))}
        </div>

        <footer className="kfWallFooter">
          8× Live stumm · Tipp auf Kachel = Vollbild mit Ton · stoppt beim Schließen
        </footer>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
}
