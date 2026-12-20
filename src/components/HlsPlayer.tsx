import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import type { LiveChannel } from '../model/liveTv';

interface HlsPlayerProps {
  channel: LiveChannel;
  onClose: () => void;
}

export default function HlsPlayer({ channel, onClose }: HlsPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let hls: Hls | null = null;
    let cancelled = false;

    setStatus('loading');
    setErrorMsg(null);

    const onPlaying = () => {
      if (!cancelled) setStatus('playing');
    };
    const onVideoError = () => {
      if (!cancelled) {
        setStatus('error');
        setErrorMsg(
          'Dieser Stream konnte im Browser nicht direkt gestartet werden (häufig wegen CORS-Schutz oder Geo-Sperre des Senders).'
        );
      }
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('error', onVideoError);

    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        maxBufferLength: 20,
      });
      hls.loadSource(channel.streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {
          // Mobile autoplay policy: user can tap play
          if (!cancelled) setStatus('playing');
        });
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal && !cancelled) {
          setStatus('error');
          setErrorMsg(
            data.type === Hls.ErrorTypes.NETWORK_ERROR
              ? 'Stream blockiert den direkten Browser-Zugriff (CORS/Geo-Sperre) oder ist gerade offline.'
              : 'Stream-Format konnte im Browser nicht dekodiert werden.'
          );
          hls?.destroy();
        }
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = channel.streamUrl;
      video.play().catch(() => {
        if (!cancelled) setStatus('playing');
      });
    } else {
      setStatus('error');
      setErrorMsg('Dein Browser unterstützt kein direktes HLS-Streaming.');
    }

    return () => {
      cancelled = true;
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('error', onVideoError);
      if (hls) {
        hls.destroy();
      }
      video.removeAttribute('src');
      video.load();
    };
  }, [channel.streamUrl]);

  const flag = channel.country === 'ES' ? '🇪🇸' : channel.country === 'DE' ? '🇩🇪' : '📁';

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
          <button
            type="button"
            className="liveCloseBtn"
            onClick={onClose}
            aria-label="Live-Player schließen"
          >
            ✕ Schließen
          </button>
        </div>
      </div>

      <div className="livePlayerCard__stage">
        <video
          ref={videoRef}
          className="livePlayerCard__video"
          controls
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
    </section>
  );
}
