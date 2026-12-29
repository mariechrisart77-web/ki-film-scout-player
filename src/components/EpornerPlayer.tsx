import { useEffect, useRef, useState } from 'react';
import type { EpornerVideo } from '../model/liveTv';

interface EpornerPlayerProps {
  video: EpornerVideo;
  paused?: boolean;
}

interface ResolveResult {
  ok?: boolean;
  directAvailable?: boolean;
  availableQualities?: string[];
  defaultQuality?: string | null;
  embedUrl?: string;
}

export default function EpornerPlayer({ video, paused = false }: EpornerPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [mode, setMode] = useState<'resolving' | 'direct' | 'embed'>('resolving');
  const [qualities, setQualities] = useState<string[]>([]);
  const [quality, setQuality] = useState<string>('720p');
  const [embedUrl, setEmbedUrl] = useState<string>(video.embedUrl);

  useEffect(() => {
    let cancelled = false;
    setMode('resolving');
    setQualities([]);
    setEmbedUrl(video.embedUrl);

    fetch(`/api/nsfw/resolve/${encodeURIComponent(video.id)}`)
      .then((r) => r.json())
      .then((data: ResolveResult) => {
        if (cancelled) return;
        if (data.embedUrl) setEmbedUrl(data.embedUrl);
        if (data.directAvailable && data.defaultQuality) {
          setQualities(Array.isArray(data.availableQualities) ? data.availableQualities : [data.defaultQuality]);
          setQuality(data.defaultQuality);
          setMode('direct');
        } else {
          setMode('embed');
        }
      })
      .catch(() => {
        if (!cancelled) setMode('embed');
      });

    return () => {
      cancelled = true;
    };
  }, [video.id, video.embedUrl]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (paused) {
      el.pause();
    }
  }, [paused]);

  if (paused) {
    return (
      <div className="remoteStage__placeholder">
        ⏸ Pausiert (Kachelwand offen)
      </div>
    );
  }

  if (mode === 'resolving') {
    return (
      <div className="epornerStage">
        {video.thumb && (
          <img src={video.thumb} alt="" className="epornerStage__poster" />
        )}
        <div className="epornerStage__loading">⏳ Direkter Stream wird geladen…</div>
      </div>
    );
  }

  if (mode === 'direct') {
    const src = `/api/nsfw/stream/${encodeURIComponent(video.id)}?q=${encodeURIComponent(quality)}`;
    return (
      <div className="epornerStage">
        <video
          ref={videoRef}
          key={src}
          className="epornerStage__video"
          src={src}
          poster={video.thumb || undefined}
          controls
          playsInline
          autoPlay
          preload="metadata"
          onError={() => setMode('embed')}
        />
        {qualities.length > 1 && (
          <div className="epornerStage__qualityBar">
            {qualities.slice(0, 4).map((q) => (
              <button
                key={q}
                type="button"
                className={`epornerStage__qBtn ${q === quality ? 'epornerStage__qBtn--active' : ''}`}
                onClick={() => setQuality(q)}
              >
                {q}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="epornerStage">
      <iframe
        key={embedUrl}
        src={embedUrl}
        title={video.title}
        className="epornerStage__iframe"
        allow="autoplay; fullscreen; picture-in-picture"
        allowFullScreen
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-presentation"
      />
    </div>
  );
}
