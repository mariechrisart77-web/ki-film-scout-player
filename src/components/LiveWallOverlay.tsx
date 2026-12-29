import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import type { AdultRating, EpornerVideo, LiveChannel } from '../model/liveTv';
import useWallPreviews from './useWallPreviews';
import { AnimatedEpornerThumb, epornerRatingKey } from './EpornerSection';

interface LiveWallOverlayProps {
  channels: LiveChannel[];
  favoriteChannels: LiveChannel[];
  currentChannelId?: string;
  prioritizeFiltered?: boolean;
  titleOverride?: string;
  isAdultMode?: boolean;
  adultRatings?: Record<string, AdultRating>;
  onRateItem?: (itemId: string, rating: AdultRating | null) => void;
  epornerVideos?: EpornerVideo[];
  activeEpornerId?: string;
  initialWallMode?: 'live' | 'eporner';
  onSelectEporner?: (video: EpornerVideo) => void;
  onSelectChannel: (channel: LiveChannel) => void;
  onClose: () => void;
}

interface LiveWallTileProps {
  channel: LiveChannel;
  isCurrent: boolean;
  isFavorite: boolean;
  visible: boolean;
  rating?: AdultRating;
  showRatingControls?: boolean;
  onRate?: (itemId: string, rating: AdultRating | null) => void;
  onSelect: (channel: LiveChannel) => void;
}

const LiveWallTile = memo(function LiveWallTile({
  channel,
  isCurrent,
  isFavorite,
  visible,
  rating,
  showRatingControls = false,
  onRate,
  onSelect,
}: LiveWallTileProps) {
  const tileRef = useRef<HTMLDivElement | null>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');

  useEffect(() => {
    const video = videoRef.current;
    if (!visible || !video || !channel.streamUrl) return;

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

    const triggerError = () => {
      if (cancelled) return;
      clearErrTimeout();
      setStatus('error');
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
          setStatus((prev) => (prev === 'loading' ? 'error' : prev));
        }
      }, 11000);

      const streamUrl = channel.streamUrl.startsWith('/api/live-tv/pluto/')
        ? channel.streamUrl + (channel.streamUrl.includes('?') ? '&' : '?') + 'wall=1'
        : channel.streamUrl;
      const isAppleSafari =
        typeof navigator !== 'undefined' &&
        (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
          /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent));
      const canNativeHls =
        isAppleSafari &&
        (video.canPlayType('application/vnd.apple.mpegurl') !== '' ||
          video.canPlayType('application/x-mpegURL') !== '');
      if (canNativeHls) {
        video.src = streamUrl;
        video.load();
        video.play().catch(() => {});
      } else if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startLevel: 0,
          capLevelToPlayerSize: true,
          backBufferLength: 0,
          maxBufferLength: 6,
          maxMaxBufferLength: 10,
          manifestLoadingTimeOut: 8000,
          levelLoadingTimeOut: 8000,
          fragLoadingTimeOut: 10000,
        });
        hls.autoLevelCapping = 0;
        hls.loadSource(streamUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (!cancelled && hls) {
            hls.autoLevelCapping = 0;
            hls.currentLevel = 0;
            video.play().catch(() => {});
          }
        });
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (data.fatal && !cancelled) {
            triggerError();
          }
        });
      }
    };

    startStream();

    return () => {
      cancelled = true;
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
  }, [channel.id, channel.streamUrl, visible]);

  const flag =
    channel.country === 'ES'
      ? '🇪🇸'
      : channel.country === 'ADULT' || channel.category.includes('18+')
      ? '🔞'
      : '📁';

  return (
    <div
      ref={tileRef}
      data-wall-id={channel.id}
      role="button"
      tabIndex={0}
      className={`kfWallTile ${isCurrent ? 'kfWallTile--current' : ''} ${rating === 'up' ? 'kfWallTile--top' : ''}`}
      onClick={() => onSelect(channel)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(channel);
        }
      }}
      aria-label={`Zu ${channel.name} wechseln`}
    >
      <div className="kfWallTile__placeholder" aria-hidden="true">
        {channel.logo && !logoFailed ? (
          <img
            src={channel.logo}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setLogoFailed(true)}
          />
        ) : (
          <span>{flag}</span>
        )}
      </div>
      {visible && (
        <video
          ref={videoRef}
          className="kfWallTile__video"
          autoPlay
          muted
          playsInline
          preload="auto"
          webkit-playsinline="true"
        />
      )}

      {visible && status === 'loading' && (
        <div className="kfWallTile__state">
          <span>Verbinde…</span>
        </div>
      )}

      {visible && status === 'error' && (
        <div className="kfWallTile__state kfWallTile__state--err">
          <span>Offline</span>
        </div>
      )}

      <div className="kfWallTile__topBadges">
        {rating === 'up' && <span className="kfWallTile__topTag">👍</span>}
        {isFavorite && <span className="kfWallTile__fav">★</span>}
        {visible && status === 'playing' && (
          <span className="kfWallTile__liveDot" aria-label="Live" />
        )}
      </div>

      {showRatingControls && onRate && (
        <div
          className="kfWallTile__rateBar"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={`kfWallRateBtn ${rating === 'up' ? 'kfWallRateBtn--up' : ''}`}
            onClick={() => onRate(channel.id, rating === 'up' ? null : 'up')}
            aria-label="Gut – nach oben"
            title="Gut – nach oben"
          >
            👍
          </button>
          <button
            type="button"
            className={`kfWallRateBtn ${rating === 'down' ? 'kfWallRateBtn--down' : ''}`}
            onClick={() => onRate(channel.id, rating === 'down' ? null : 'down')}
            aria-label="Ausblenden"
            title="Ausblenden"
          >
            👎
          </button>
        </div>
      )}

      <div className="kfWallTile__footer">
        <span className="kfWallTile__flag">{flag}</span>
        <span className="kfWallTile__name">{channel.name}</span>
      </div>
    </div>
  );
});

export default function LiveWallOverlay({
  channels,
  favoriteChannels,
  currentChannelId,
  prioritizeFiltered = false,
  titleOverride,
  isAdultMode = false,
  adultRatings = {},
  onRateItem,
  epornerVideos = [],
  activeEpornerId,
  initialWallMode = 'live',
  onSelectEporner,
  onSelectChannel,
  onClose,
}: LiveWallOverlayProps) {
  const [gridRoot, setGridRoot] = useState<HTMLDivElement | null>(null);
  const [wallMode, setWallMode] = useState<'live' | 'eporner'>(
    isAdultMode ? initialWallMode : 'live'
  );
  const [topOnly, setTopOnly] = useState(false);

  const favIdSet = useMemo(
    () => new Set(favoriteChannels.map((c) => c.id)),
    [favoriteChannels]
  );

  const orderedPool = useMemo(() => {
    const seen = new Set<string>();
    const out: LiveChannel[] = [];
    if (!prioritizeFiltered && !isAdultMode) {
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
    if (!isAdultMode) return out;
    const filtered = out.filter((ch) => {
      const r = adultRatings[ch.id];
      if (r === 'down') return false;
      if (topOnly && r !== 'up') return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const ra = adultRatings[a.id] === 'up' ? 0 : 1;
      const rb = adultRatings[b.id] === 'up' ? 0 : 1;
      return ra - rb;
    });
  }, [favoriteChannels, channels, prioritizeFiltered, isAdultMode, adultRatings, topOnly]);

  const orderedEporner = useMemo(() => {
    const filtered = epornerVideos.filter((v) => {
      const r = adultRatings[epornerRatingKey(v.id)];
      if (r === 'down') return false;
      if (topOnly && r !== 'up') return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const ra = adultRatings[epornerRatingKey(a.id)] === 'up' ? 0 : 1;
      const rb = adultRatings[epornerRatingKey(b.id)] === 'up' ? 0 : 1;
      return ra - rb;
    });
  }, [epornerVideos, adultRatings, topOnly]);

  const itemsKey = useMemo(
    () =>
      wallMode === 'eporner'
        ? JSON.stringify(orderedEporner.map((v) => v.id))
        : JSON.stringify(orderedPool.map((ch) => ch.id)),
    [wallMode, orderedPool, orderedEporner]
  );
  const activePreviews = useWallPreviews(gridRoot, itemsKey);

  const selectChannel = (ch: LiveChannel) => {
    onSelectChannel(ch);
    onClose();
  };

  const selectEporner = (v: EpornerVideo) => {
    if (onSelectEporner) onSelectEporner(v);
    onClose();
  };

  const subtitle =
    wallMode === 'eporner'
      ? `${orderedEporner.length} Clips · laufende Vorschau · tippen zum Abspielen`
      : `${orderedPool.length} Sender · stumm · zum Scrollen wischen`;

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
      aria-label="Live-Kacheln"
      onClick={onClose}
    >
      <div className="kfWallSheet kfWallSheet--scroll" onClick={(e) => e.stopPropagation()}>
        <header className="kfWallHeader">
          <div className="kfWallHeader__titleWrap">
            <h2 className="kfWallHeader__title">{titleOverride || '▦ Live-Kacheln'}</h2>
            <span className="kfWallHeader__sub">{subtitle}</span>
          </div>
          <div className="kfWallHeader__actions">
            {isAdultMode && (
              <button
                type="button"
                className={`kfWallBtn ${topOnly ? 'kfWallBtn--active' : ''}`}
                onClick={() => setTopOnly((v) => !v)}
                title="Nur mit 👍 markierte zeigen"
              >
                👍 Top
              </button>
            )}
            <button
              type="button"
              className="kfWallBtn kfWallBtn--close"
              onClick={onClose}
              aria-label="Live-Kacheln schließen"
            >
              ✕
            </button>
          </div>
        </header>

        {isAdultMode && epornerVideos.length > 0 && (
          <div className="kfWallModeBar" role="tablist" aria-label="18+ Kachelmodus">
            <button
              type="button"
              role="tab"
              aria-selected={wallMode === 'live'}
              className={`kfWallModeBtn ${wallMode === 'live' ? 'kfWallModeBtn--active' : ''}`}
              onClick={() => setWallMode('live')}
            >
              🔴 Live-Sender ({orderedPool.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={wallMode === 'eporner'}
              className={`kfWallModeBtn ${wallMode === 'eporner' ? 'kfWallModeBtn--active' : ''}`}
              onClick={() => setWallMode('eporner')}
            >
              🎬 Eporner Clips ({orderedEporner.length})
            </button>
          </div>
        )}

        <div className="kfWallGrid kfWallGrid--scroll" ref={setGridRoot}>
          {wallMode === 'eporner'
            ? orderedEporner.map((v) => {
                const key = epornerRatingKey(v.id);
                const r = adultRatings[key];
                return (
                  <div
                    key={v.id}
                    data-wall-id={v.id}
                    role="button"
                    tabIndex={0}
                    className={`kfWallTile ${activeEpornerId === v.id ? 'kfWallTile--current' : ''} ${r === 'up' ? 'kfWallTile--top' : ''}`}
                    onClick={() => selectEporner(v)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        selectEporner(v);
                      }
                    }}
                    aria-label={`${v.title} abspielen`}
                  >
                    <AnimatedEpornerThumb video={v} animate={activePreviews.has(v.id)} />
                    <div className="kfWallTile__topBadges">
                      {r === 'up' && <span className="kfWallTile__topTag">👍</span>}
                      {v.lengthMin && <span className="kfWallTile__durTag">{v.lengthMin}</span>}
                    </div>
                    {onRateItem && (
                      <div
                        className="kfWallTile__rateBar"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          className={`kfWallRateBtn ${r === 'up' ? 'kfWallRateBtn--up' : ''}`}
                          onClick={() => onRateItem(key, r === 'up' ? null : 'up')}
                          aria-label="Gut – nach oben"
                        >
                          👍
                        </button>
                        <button
                          type="button"
                          className={`kfWallRateBtn ${r === 'down' ? 'kfWallRateBtn--down' : ''}`}
                          onClick={() => onRateItem(key, r === 'down' ? null : 'down')}
                          aria-label="Ausblenden"
                        >
                          👎
                        </button>
                      </div>
                    )}
                    <div className="kfWallTile__footer">
                      <span className="kfWallTile__flag">🎬</span>
                      <span className="kfWallTile__name">{v.title}</span>
                    </div>
                  </div>
                );
              })
            : orderedPool.map((ch) => (
                <LiveWallTile
                  key={ch.id}
                  channel={ch}
                  visible={activePreviews.has(ch.id)}
                  isCurrent={ch.id === currentChannelId}
                  isFavorite={favIdSet.has(ch.id)}
                  rating={adultRatings[ch.id]}
                  showRatingControls={isAdultMode || ch.country === 'ADULT' || ch.category.includes('18+')}
                  onRate={onRateItem}
                  onSelect={selectChannel}
                />
              ))}
        </div>

        <footer className="kfWallFooter">
          {wallMode === 'eporner'
            ? 'Laufende Vorschau · Tipp auf Kachel = Direkt im Player · 👍 nach oben · 👎 ausblenden'
            : 'Live stumm · Tipp auf Kachel = Vollbild mit Ton'}
        </footer>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
}
