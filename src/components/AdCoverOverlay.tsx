import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  AD_LAYOUTS,
  adLayoutOf,
  renderedVideoRect,
  useAdCoverPrefs,
  type AdLayout,
  type RenderedRect,
} from '../lib/adCover';
import type { LiveChannel } from '../model/liveTv';

interface AdCoverOverlayProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  channel?: LiveChannel | null;
  /** Kachel-Vorschau: nur Unschaerfe, kein Spiegel, kein Zoom */
  tile?: boolean;
  fit?: 'contain' | 'cover';
  /** Spiegel fuer diesen Stream nicht moeglich -> Unschaerfe */
  mirrorFailed?: boolean;
  onMirrorProblem?: () => void;
}

/**
 * v26: Deckt eingebrannte Werbung ab (Unschaerfe oder Spiegel-Detail aus der Bildmitte).
 * Die Felder liegen in Prozent des tatsaechlich gezeichneten Videobilds.
 */
export default function AdCoverOverlay({
  videoRef,
  channel,
  tile = false,
  fit = 'contain',
  mirrorFailed = false,
  onMirrorProblem,
}: AdCoverOverlayProps) {
  const [prefs] = useAdCoverPrefs();
  const layout = adLayoutOf(channel) as AdLayout | null;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rect, setRect] = useState<RenderedRect | null>(null);

  const mode = prefs.mode === 'mirror' && (tile || mirrorFailed) ? 'blur' : prefs.mode;
  const zoom = tile ? 0 : prefs.zoom;
  const active = Boolean(layout) && mode !== 'off';

  // Zoom auf das Video selbst anwenden
  useEffect(() => {
    if (tile) return;
    const video = videoRef.current;
    if (!video) return;
    if (layout && prefs.zoom > 0) {
      video.style.transform = 'scale(' + (1 + prefs.zoom / 100) + ')';
      video.style.transformOrigin = 'center center';
    } else {
      video.style.transform = '';
    }
    return () => {
      video.style.transform = '';
    };
  }, [videoRef, layout, prefs.zoom, tile, channel?.id]);

  // Position des Videobilds laufend nachfuehren (Resize, Drehen, Vollbild, Metadaten)
  useEffect(() => {
    if (!active) {
      setRect(null);
      return;
    }
    let raf = 0;
    let last = '';
    const measure = () => {
      const video = videoRef.current;
      const host = hostRef.current;
      const stage = host?.parentElement;
      if (video && stage) {
        const r = renderedVideoRect(video, stage, fit, zoom);
        const key = r ? [r.left, r.top, r.width, r.height].map((n) => n.toFixed(1)).join(',') : '';
        if (key !== last) {
          last = key;
          setRect(r);
        }
      }
      raf = window.requestAnimationFrame(measure);
    };
    raf = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(raf);
  }, [active, videoRef, fit, zoom]);

  // Spiegel: Ausschnitt aus der Bildmitte vergroessert in die Werbefelder zeichnen
  useEffect(() => {
    if (!active || mode !== 'mirror' || !rect || !layout) return;
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    let raf = 0;
    let lastDraw = 0;
    let checked = false;
    const rects = AD_LAYOUTS[layout];
    const draw = (t: number) => {
      raf = window.requestAnimationFrame(draw);
      if (document.visibilityState === 'hidden') return;
      if (t - lastDraw < 1000 / 24) return;
      lastDraw = t;
      if (video.readyState < 2 || !video.videoWidth) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.max(1, Math.round(rect.width * dpr));
      const ch = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cw, ch);
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      try {
        for (const r of rects) {
          const dx = (r.x / 100) * cw;
          const dy = (r.y / 100) * ch;
          const dw = (r.w / 100) * cw;
          const dh = (r.h / 100) * ch;
          // 2x-Vergroesserung: Quellausschnitt halb so gross wie das Ziel, gleiche Proportion
          const srcH = Math.min(vh, (dh / rect.height) * vh * 0.5);
          const srcW = Math.min(vw, (dw / rect.width) * vw * 0.5);
          // Quelle leicht Richtung Bildmitte, aber pro Feld versetzt, damit die Felder nicht identisch sind
          const cx = vw * (0.5 + ((r.x + r.w / 2) / 100 - 0.5) * 0.25);
          const cy = vh * (0.5 + ((r.y + r.h / 2) / 100 - 0.5) * 0.25);
          const sx = Math.max(0, Math.min(vw - srcW, cx - srcW / 2));
          const sy = Math.max(0, Math.min(vh - srcH, cy - srcH / 2));
          ctx.save();
          const radius = Math.min(dw, dh) * 0.12;
          ctx.beginPath();
          const rr = Math.min(radius, 14 * dpr);
          ctx.moveTo(dx + rr, dy);
          ctx.arcTo(dx + dw, dy, dx + dw, dy + dh, rr);
          ctx.arcTo(dx + dw, dy + dh, dx, dy + dh, rr);
          ctx.arcTo(dx, dy + dh, dx, dy, rr);
          ctx.arcTo(dx, dy, dx + dw, dy, rr);
          ctx.closePath();
          ctx.clip();
          ctx.drawImage(video, sx, sy, srcW, srcH, dx, dy, dw, dh);
          ctx.restore();
          ctx.save();
          ctx.lineWidth = Math.max(1, 1.5 * dpr);
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.beginPath();
          ctx.moveTo(dx + rr, dy);
          ctx.arcTo(dx + dw, dy, dx + dw, dy + dh, rr);
          ctx.arcTo(dx + dw, dy + dh, dx, dy + dh, rr);
          ctx.arcTo(dx, dy + dh, dx, dy, rr);
          ctx.arcTo(dx, dy, dx + dw, dy, rr);
          ctx.closePath();
          ctx.stroke();
          ctx.restore();
        }
        if (!checked) {
          checked = true;
          // Tainted-Canvas erkennen
          try {
            ctx.getImageData(0, 0, 1, 1);
          } catch {
            onMirrorProblem?.();
          }
        }
      } catch {
        onMirrorProblem?.();
      }
    };
    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
  }, [active, mode, rect, layout, videoRef, onMirrorProblem]);

  if (!layout) return null;

  const rects = AD_LAYOUTS[layout];
  return (
    <div
      ref={hostRef}
      className={'kfAdCover' + (tile ? ' kfAdCover--tile' : '')}
      data-ad-mode={active ? mode : 'off'}
      data-ad-layout={layout}
      aria-hidden="true"
    >
      {active && rect && mode === 'blur' &&
        rects.map((r, i) => (
          <div
            key={i}
            className="kfAdCover__blur"
            style={{
              left: rect.left + (r.x / 100) * rect.width,
              top: rect.top + (r.y / 100) * rect.height,
              width: (r.w / 100) * rect.width,
              height: (r.h / 100) * rect.height,
            }}
          />
        ))}
      {active && rect && mode === 'mirror' && (
        <canvas
          ref={canvasRef}
          className="kfAdCover__mirror"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        />
      )}
    </div>
  );
}
