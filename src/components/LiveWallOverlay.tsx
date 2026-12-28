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
  root: HTMLDivElement | null;
  onSelect: () => void;
}

function LiveWallTile({
  channel,
  staggerDelayMs,
  isCurrent,
  isFavorite,
  root,
  onSelect,
}: LiveWallTileProps) {
  const tileRef = useRef<HTMLButtonElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  useEffect(() => {
    const el = tileRef.current;
    if (!el || !root) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setVisible(entry.isIntersecting);
      },
      { root, rootMargin: '150px 0px', threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);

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
          setStatus((prev) => {
            if (prev === 'loading') {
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
  }, [channel.id, channel.streamUrl, staggerDelayMs, visible]);

  const flag = channel.country === 'ES' ? '🇪🇸' : channel.country === 'DE' ? '🇩🇪' : '📁';

  return (
    <button
      ref={tileRef}
      type="button"
      className={`kfWallTile ${isCurrent ? 'kfWallTile--current' : ''}`}
      onClick={onSelect}
      aria-label={`Zu ${channel.name} wechseln`}
    >
      <div className="kfWallTile__placeholder" aria-hidden="true">
        {channel.logo && !logoFailed ? (
          <img src={channel.logo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setLogoFailed(true)} />
        ) : (
          <span>{flag}</span>
        )}
      </div>
      {visible && <video
        ref={videoRef}
        className="kfWallTile__video"
        autoPlay
        muted
        playsInline
        preload="auto"
        webkit-playsinline="true"
      />}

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
        {isFavorite && <span className="kfWallTile__fav">★</span>}
        {visible && status === 'playing' && <span className="kfWallTile__liveDot" aria-label="Live" />}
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
  const [gridRoot, setGridRoot] = useState<HTMLDivElement | null>(null);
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

  const subtitle = orderedPool.length + ' Sender · stumm · zum Scrollen wischen';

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

        <div className="kfWallGrid kfWallGrid--scroll" ref={setGridRoot}>
          {orderedPool.map((ch, idx) => (
            <LiveWallTile
              key={ch.id}
              channel={ch}
              staggerDelayMs={(idx % 4) * 85}
              root={gridRoot}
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
          Live stumm · Tipp auf Kachel = Vollbild mit Ton
        </footer>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return overlay;
  return createPortal(overlay, document.body);
}
