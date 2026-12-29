import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import type { AdultRating, EpornerVideo, LiveChannel } from '../model/liveTv';
import useWallPreviews from './useWallPreviews';
import { usePreviewsAllowed } from '../lib/mainPlayback';
import { AnimatedEpornerThumb, epornerRatingKey } from './EpornerSection';
import useDualWall from './useDualWall';
import {
  adultTileToWallItem,
  buildAdultMixFeed,
  buildSprinklePool,
  isAdultChannelLike,
  sprinkleAdult,
  type MixClip,
  type WallItem,
} from '../lib/adultMix';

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
      data-adult-kind={channel.country === 'ADULT' || channel.category.includes('18+') ? 'live' : undefined}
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

      {(channel.country === 'ADULT' || channel.category.includes('18+')) && (
        <span className="kfWallTile__adultBadge" aria-label="18+">🔞</span>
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


export interface AdultPlayRequest {
  kind: 'live' | 'clip';
  channel?: LiveChannel;
  video?: EpornerVideo;
  nonce: number;
}

interface LiveWallOverlayProps {
  channels: LiveChannel[];
  favoriteChannels: LiveChannel[];
  currentChannelId?: string;
  prioritizeFiltered?: boolean;
  titleOverride?: string;
  isAdultMode?: boolean;
  adultRatings?: Record<string, AdultRating>;
  onRateItem?: (itemId: string, rating: AdultRating | null) => void;
  adultChannels?: LiveChannel[];
  mixClips?: MixClip[];
  activeEpornerId?: string;
  sprinkleOn?: boolean;
  onToggleSprinkle?: (on: boolean) => void;
  onSelectEporner?: (video: EpornerVideo) => void;
  onSelectChannel: (channel: LiveChannel) => void;
  onClose: () => void;
}

interface ClipTileProps {
  video: MixClip;
  wallId: string;
  isCurrent: boolean;
  animate: boolean;
  rating?: AdultRating;
  onRate?: (itemId: string, rating: AdultRating | null) => void;
  onSelect: (video: EpornerVideo) => void;
}

const ClipWallTile = memo(function ClipWallTile({
  video,
  wallId,
  isCurrent,
  animate,
  rating,
  onRate,
  onSelect,
}: ClipTileProps) {
  const key = epornerRatingKey(video.id);
  return (
    <div
      data-wall-id={wallId}
      data-adult-kind="clip"
      role="button"
      tabIndex={0}
      className={`kfWallTile kfWallTile--adult kfWallTile--clip ${isCurrent ? 'kfWallTile--current' : ''} ${rating === 'up' ? 'kfWallTile--top' : ''}`}
      onClick={() => onSelect(video)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(video);
        }
      }}
      aria-label={`${video.title} abspielen`}
    >
      <AnimatedEpornerThumb video={video} animate={animate} />
      <span className="kfWallTile__adultBadge" aria-label="18+">🔞</span>
      <div className="kfWallTile__topBadges kfWallTile__topBadges--adult">
        {rating === 'up' && <span className="kfWallTile__topTag">👍</span>}
        {video.lengthMin && <span className="kfWallTile__durTag">{video.lengthMin}</span>}
      </div>
      {onRate && (
        <div className="kfWallTile__rateBar" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`kfWallRateBtn ${rating === 'up' ? 'kfWallRateBtn--up' : ''}`}
            onClick={() => onRate(key, rating === 'up' ? null : 'up')}
            aria-label="Gut – nach oben"
          >
            👍
          </button>
          <button
            type="button"
            className={`kfWallRateBtn ${rating === 'down' ? 'kfWallRateBtn--down' : ''}`}
            onClick={() => onRate(key, rating === 'down' ? null : 'down')}
            aria-label="Ausblenden"
          >
            👎
          </button>
        </div>
      )}
      <div className="kfWallTile__footer">
        <span className="kfWallTile__flag">🎬</span>
        <span className="kfWallTile__name">{video.title}</span>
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
  adultChannels = [],
  mixClips = [],
  activeEpornerId,
  sprinkleOn = true,
  onToggleSprinkle,
  onSelectEporner,
  onSelectChannel,
  onClose,
}: LiveWallOverlayProps) {
  const [gridRoot, setGridRoot] = useState<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<'normal' | 'adult'>(isAdultMode ? 'adult' : 'normal');
  const [topOnly, setTopOnly] = useState(false);

  useDualWall(true, '.liveStickyShell');

  const favIdSet = useMemo(
    () => new Set(favoriteChannels.map((c) => c.id)),
    [favoriteChannels]
  );

  // Normale Sender ohne 18+ (die kommen nur eingestreut oder im 18+-Modus)
  const normalPool = useMemo(() => {
    const seen = new Set<string>();
    const out: LiveChannel[] = [];
    if (!prioritizeFiltered) {
      for (const ch of favoriteChannels) {
        if (!seen.has(ch.id) && !isAdultChannelLike(ch)) {
          seen.add(ch.id);
          out.push(ch);
        }
      }
    }
    for (const ch of channels) {
      if (!seen.has(ch.id) && !isAdultChannelLike(ch)) {
        seen.add(ch.id);
        out.push(ch);
      }
    }
    return out;
  }, [favoriteChannels, channels, prioritizeFiltered]);

  const adultFeed = useMemo(
    () => buildAdultMixFeed(adultChannels, mixClips, adultRatings, { topOnly }),
    [adultChannels, mixClips, adultRatings, topOnly]
  );

  const sprinklePool = useMemo(
    () => buildSprinklePool(adultChannels, mixClips, adultRatings),
    [adultChannels, mixClips, adultRatings]
  );

  const items: WallItem[] = useMemo(() => {
    if (mode === 'adult') return adultFeed.map(adultTileToWallItem);
    const base = normalPool.map<WallItem>((ch) => ({ kind: 'channel', key: ch.id, channel: ch }));
    if (!sprinkleOn || sprinklePool.length === 0) return base;
    return sprinkleAdult(normalPool, sprinklePool, (ch) => ({ kind: 'channel', key: ch.id, channel: ch }));
  }, [mode, adultFeed, normalPool, sprinkleOn, sprinklePool]);

  const itemsKey = useMemo(
    () => mode + '|' + (sprinkleOn ? '1' : '0') + '|' + JSON.stringify(items.map((it) => it.key)),
    [mode, sprinkleOn, items]
  );
  const activePreviews = useWallPreviews(gridRoot, itemsKey);
  const previewsAllowed = usePreviewsAllowed();

  // v23: Tippen wechselt den Hauptstream, die Wand bleibt offen.
  const selectChannel = (ch: LiveChannel) => {
    onSelectChannel(ch);
  };

  const selectEporner = (v: EpornerVideo) => {
    if (onSelectEporner) onSelectEporner(v);
  };

  const adultCount = items.filter((it) => it.kind !== 'channel').length;
  const subtitle =
    mode === 'adult'
      ? `${items.length} gemischt · Live + Clips · oben läuft dein Stream weiter`
      : `${normalPool.length} Sender${sprinkleOn && adultCount > 0 ? ` · ${adultCount} × 🔞 eingestreut` : ''} · oben läuft dein Stream weiter`;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const overlay = (
    <div
      className="kfWallOverlay kfWallOverlay--dual"
      role="dialog"
      aria-modal="false"
      aria-label="Live-Kacheln"
    >
      <div className="kfWallSheet kfWallSheet--scroll" onClick={(e) => e.stopPropagation()}>
        <header className="kfWallHeader">
          <div className="kfWallSwitch" role="tablist" aria-label="Normal oder 18+">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'normal'}
              className={`kfWallSwitch__btn ${mode === 'normal' ? 'kfWallSwitch__btn--active' : ''}`}
              onClick={() => setMode('normal')}
            >
              Normal
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'adult'}
              className={`kfWallSwitch__btn kfWallSwitch__btn--adult ${mode === 'adult' ? 'kfWallSwitch__btn--active' : ''}`}
              onClick={() => setMode('adult')}
            >
              🔞 18+
            </button>
          </div>
          <div className="kfWallHeader__actions">
            {mode === 'adult' && (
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
        <div className="kfWallSubRow">
          <span className="kfWallHeader__sub">{titleOverride && mode === 'normal' && !titleOverride.includes('18+') ? titleOverride + ' · ' : ''}{subtitle}</span>
          {mode === 'normal' && onToggleSprinkle && (
            <button
              type="button"
              role="switch"
              aria-checked={sprinkleOn}
              className={`kfSprinkleToggle ${sprinkleOn ? 'kfSprinkleToggle--on' : ''}`}
              onClick={() => onToggleSprinkle(!sprinkleOn)}
              title="Porno-Kacheln in der normalen Ansicht einstreuen"
            >
              🔞 Porno-Kacheln einstreuen: {sprinkleOn ? 'An' : 'Aus'}
            </button>
          )}
        </div>

        <div className="kfWallGrid kfWallGrid--scroll" ref={setGridRoot} data-wall-mode={mode}>
          {items.map((it) => {
            if (it.kind === 'clip') {
              return (
                <ClipWallTile
                  key={it.key}
                  wallId={it.video.id}
                  video={it.video}
                  animate={activePreviews.has(it.video.id)}
                  isCurrent={activeEpornerId === it.video.id}
                  rating={adultRatings[epornerRatingKey(it.video.id)]}
                  onRate={onRateItem}
                  onSelect={selectEporner}
                />
              );
            }
            const ch = it.channel;
            const adult = it.kind === 'adultLive';
            return (
              <LiveWallTile
                key={it.key}
                channel={ch}
                visible={previewsAllowed && activePreviews.has(ch.id)}
                isCurrent={ch.id === currentChannelId}
                isFavorite={favIdSet.has(ch.id)}
                rating={adultRatings[ch.id]}
                showRatingControls={adult || mode === 'adult'}
                onRate={onRateItem}
                onSelect={selectChannel}
              />
            );
          })}
          {items.length === 0 && (
            <div className="kfWallEmpty">
              {mode === 'adult' ? (topOnly ? 'Noch nichts mit 👍 markiert.' : 'Lade 18+ Kacheln…') : 'Keine Sender.'}
            </div>
          )}
        </div>

        <footer className="kfWallFooter">
          Tipp auf Kachel = oben abspielen · Wand bleibt offen · 👍 nach oben · 👎 ausblenden
        </footer>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
}
