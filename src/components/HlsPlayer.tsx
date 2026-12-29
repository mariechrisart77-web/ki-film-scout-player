import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import type { LiveChannel } from '../model/liveTv';

interface HlsPlayerProps {
  channel: LiveChannel;
  onClose?: () => void;
  onFatalError?: (reason: string) => void;
  onPlaying?: () => void;
  startupTimeoutMs?: number;
  compact?: boolean;
}

export default function HlsPlayer({
  channel,
  onClose,
  onFatalError,
  onPlaying,
  startupTimeoutMs = 0,
  compact = false,
}: HlsPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const onFatalErrorRef = useRef(onFatalError);
  const onPlayingRef = useRef(onPlaying);
  useEffect(() => {
    onFatalErrorRef.current = onFatalError;
  }, [onFatalError]);
  useEffect(() => {
    onPlayingRef.current = onPlaying;
  }, [onPlaying]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let hls: Hls | null = null;
    let cancelled = false;
    let settled = false;
    let startupTimer: number | null = null;

    setStatus('loading');
    setErrorMsg(null);

    const clearTimer = () => {
      if (startupTimer !== null) {
        window.clearTimeout(startupTimer);
        startupTimer = null;
      }
    };

    const markPlaying = () => {
      if (cancelled) return;
      settled = true;
      clearTimer();
      setStatus('playing');
      onPlayingRef.current?.();
    };

    const markError = (msg: string) => {
      if (cancelled || settled) return;
      settled = true;
      clearTimer();
      setStatus('error');
      setErrorMsg(msg);
      onFatalErrorRef.current?.(msg);
    };

    const onVideoPlaying = () => markPlaying();
    const onCanPlay = () => markPlaying();
    const onVideoError = () => {
      markError(
        'Dieser Stream konnte im Browser nicht direkt gestartet werden (häufig wegen CORS-Schutz oder Geo-Sperre des Senders).'
      );
    };

    video.addEventListener('playing', onVideoPlaying);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('error', onVideoError);

    if (startupTimeoutMs > 0) {
      startupTimer = window.setTimeout(() => {
        if (!cancelled && !settled) {
          hls?.destroy();
          hls = null;
          markError('Stream reagiert nicht (Zeitüberschreitung).');
        }
      }, startupTimeoutMs);
    }

    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        maxBufferLength: 20,
      });
      hls.loadSource(channel.streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        video.play().catch(() => {
          // Mobile autoplay policy: stream is reachable, user can tap play
          markPlaying();
        });
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal && !cancelled) {
          const msg =
            data.type === Hls.ErrorTypes.NETWORK_ERROR
              ? 'Stream blockiert den direkten Browser-Zugriff (CORS/Geo-Sperre) oder ist gerade offline.'
              : 'Stream-Format konnte im Browser nicht dekodiert werden.';
          hls?.destroy();
          hls = null;
          markError(msg);
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = channel.streamUrl;
      video.play().catch(() => {
        markPlaying();
      });
    } else {
      markError('Dein Browser unterstützt kein direktes HLS-Streaming.');
    }

    return () => {
      cancelled = true;
      clearTimer();
      video.removeEventListener('playing', onVideoPlaying);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onVideoError);
      if (hls) {
        hls.destroy();
      }
      video.removeAttribute('src');
      video.load();
    };
  }, [channel.streamUrl, startupTimeoutMs]);

  const flag = channel.country === 'ES' ? '🇪🇸' : channel.country === 'DE' ? '🇩🇪' : '📁';

  const stage = (
    <div className="livePlayerCard__stage">
      <video
        ref={videoRef}
        className="livePlayerCard__video"
        controls={false}
        playsInline
        autoPlay
      />

      {status === 'loading' && (
        <div className="livePlayerCard__overlay">
          <span>⏳ Stream wird verbunden…</span>
        </div>
      )}

      {status === 'error' && (
        <div className="livePlayerCard__overlay livePlayerCard__overlay--error">
          <p>{errorMsg}</p>
          <div className="livePlayerCard__fallbackLinks">
            {channel.webUrl && (
              <a
                href={channel.webUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="primaryCta"
              >
                Auf Sender-Webseite öffnen ↗
              </a>
            )}
            <a
              href={channel.streamUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="liveSecondaryBtn"
            >
              Direkt-Stream (.m3u8) öffnen ↗
            </a>
          </div>
        </div>
      )}
    </div>
  );

  if (compact) {
    return stage;
  }

  return (
    <section className="livePlayerCard" aria-label={`Live-Player: ${channel.name}`}>
      <div className="livePlayerCard__header">
        <div className="livePlayerCard__titleGroup">
          <span className="liveBadge">● LIVE</span>
          {channel.logo && (
            <img
              src={channel.logo}
              alt=""
              className="livePlayerCard__logo"
              loading="lazy"
            />
          )}
          <div>
            <h3 className="livePlayerCard__title">{channel.name}</h3>
            <span className="livePlayerCard__sub">
              {flag} {channel.category} · {channel.source}
            </span>
          </div>
        </div>
        <div className="livePlayerCard__actions">
          {channel.webUrl && (
            <a
              href={channel.webUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="liveSecondaryBtn"
            >
              Sender-Webseite ↗
            </a>
          )}
          {onClose && (
            <button
              type="button"
              className="liveCloseBtn"
              onClick={onClose}
              aria-label="Live-Player schließen"
            >
              ✕ Schließen
            </button>
          )}
        </div>
      </div>

      {stage}
    </section>
  );
}
