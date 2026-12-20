import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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

    const supportsNativeHls = Boolean(
      video.canPlayType('application/vnd.apple.mpegurl') ||
        video.canPlayType('application/x-mpegURL')
    );

    if (supportsNativeHls) {
      video.src = channel.streamUrl;
      video.play().catch(() => {});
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

  const modal = (
    <div
      className="kfPreviewOverlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Live-Vorschau: ${channel.name}`}
      onClick={onClose}
    >
      <section
        className="kfPreviewPopup"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kfPreviewPopup__header">
          <div className="kfPreviewPopup__titleWrap">
            <span className="kfPreviewPopup__eyebrow">👁 Vorschau</span>
            <strong className="kfPreviewPopup__name" title={channel.name}>
              {flag} {channel.name}
            </strong>
            <span className="kfPreviewPopup__mutedBadge">Stumm</span>
          </div>

          <button
            type="button"
            className="kfPreviewPopup__closeBtn"
            onClick={onClose}
            aria-label="Vorschau schließen"
            title="Schließen"
          >
            ✕
          </button>
        </div>

        <div
          className="kfPreviewPopup__stage"
          onClick={onSwitch}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') onSwitch();
          }}
        >
          <video
            ref={videoRef}
            className="kfPreviewPopup__video"
            muted
            playsInline
            autoPlay
            webkit-playsinline="true"
          />
          {status === 'loading' && (
            <div className="kfPreviewPopup__status">
              <span>⏳ Lade Vorschau…</span>
            </div>
          )}
          {status === 'error' && (
            <div className="kfPreviewPopup__status kfPreviewPopup__status--err">
              <span>⚠️ Vorschau im Browser nicht direkt ladbar — tippe unten auf „Wechseln“.</span>
            </div>
          )}
        </div>

        <div className="kfPreviewPopup__footer">
          <button
            type="button"
            className="kfPreviewPopup__switchBtn"
            onClick={onSwitch}
          >
            ⇄ Zu diesem Sender wechseln
          </button>
          <button
            type="button"
            className="kfPreviewPopup__cancelBtn"
            onClick={onClose}
          >
            Abbrechen
          </button>
        </div>
      </section>
    </div>
  );

  if (typeof document === 'undefined') return modal;
  return createPortal(modal, document.body);
}
