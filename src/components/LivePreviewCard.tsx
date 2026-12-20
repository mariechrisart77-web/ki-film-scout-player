import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import type { LiveChannel } from '../model/liveTv';

interface LivePreviewCardProps {
  channel: LiveChannel;
  onSwitch: () => void;
  onClose: () => void;
}

export default function LivePreviewCard({
  channel,
  onSwitch,
  onClose,
}: LivePreviewCardProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'playing' | 'error'>('loading');

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let hls: Hls | null = null;
    let cancelled = false;
    setStatus('loading');

    const markPlaying = () => {
      if (!cancelled) setStatus('playing');
    };
    const markError = () => {
      if (!cancelled) setStatus('error');
    };

    video.muted = true;
    video.defaultMuted = true;

    video.addEventListener('playing', markPlaying);
    video.addEventListener('canplay', markPlaying);
    video.addEventListener('error', markError);

    // Prefer native Apple HLS on iOS/Safari for muted inline autoplay + low battery + CORS freedom
    const supportsNativeHls = Boolean(
      video.canPlayType('application/vnd.apple.mpegurl') ||
        video.canPlayType('application/x-mpegURL')
    );

    if (supportsNativeHls) {
      video.src = channel.streamUrl;
      video.play().catch(() => {
        // Autoplay might wait a tick; keep loading/playing state clean
      });
    } else if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 15,
        backBufferLength: 10,
      });
      hls.loadSource(channel.streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        video.muted = true;
        video.play().catch(() => {
          markPlaying();
        });
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal && !cancelled) {
          hls?.destroy();
          hls = null;
          markError();
        }
      });
    } else {
      markError();
    }

    return () => {
      cancelled = true;
      video.removeEventListener('playing', markPlaying);
      video.removeEventListener('canplay', markPlaying);
      video.removeEventListener('error', markError);
      if (hls) {
        hls.destroy();
        hls = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [channel.streamUrl]);

  const flag = channel.country === 'ES' ? '🇪🇸' : channel.country === 'DE' ? '🇩🇪' : '📁';

  return (
    <section className="kfPreviewCard" aria-label={`Live-Vorschau: ${channel.name}`}>
      <div className="kfPreviewCard__header">
        <div className="kfPreviewCard__titleWrap">
          <span className="kfPreviewCard__eyebrow">👁 Vorschau</span>
          <strong className="kfPreviewCard__name" title={channel.name}>
            {flag} {channel.name}
          </strong>
          <span className="kfPreviewCard__mutedBadge">Stumm</span>
        </div>

        <div className="kfPreviewCard__actions">
          <button
            type="button"
            className="kfPreviewCard__switchBtn"
            onClick={onSwitch}
            title="Diesen Sender mit Ton im Hauptplayer öffnen"
          >
            ⇄ Wechseln
          </button>
          <button
            type="button"
            className="kfPreviewCard__closeBtn"
            onClick={onClose}
            aria-label="Vorschau schließen"
            title="Schließen"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="kfPreviewCard__stage" onClick={onSwitch} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onSwitch(); }}>
        <video
          ref={videoRef}
          className="kfPreviewCard__video"
          muted
          playsInline
          autoPlay
          webkit-playsinline="true"
        />
        {status === 'loading' && (
          <div className="kfPreviewCard__overlay">
            <span>⏳ Lade Vorschau…</span>
          </div>
        )}
        {status === 'error' && (
          <div className="kfPreviewCard__overlay kfPreviewCard__overlay--err">
            <span>⚠️ Vorschau im Browser nicht direkt ladbar — tippe „⇄ Wechseln“ zum Testen.</span>
          </div>
        )}
      </div>
    </section>
  );
}
