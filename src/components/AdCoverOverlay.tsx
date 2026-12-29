import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  AD_LAYOUTS,
  adLayoutOf,
  kombiRects,
  renderedVideoRect,
  useAdCoverPrefs,
  type AdLayout,
  type AdRect,
  type RenderedRect,
} from '../lib/adCover';
import type { LiveChannel } from '../model/liveTv';
import { LetterInpainter } from '../lib/letterInpaint';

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

type Treat = 'blur' | 'mirror' | 'fill' | 'feather' | 'letters';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * v26: Deckt eingebrannte Werbung ab.
 * mycamtv: Logo oben links folgt dem Modus, QR-Karte unten links ist immer Spiegel,
 * der Schriftzug unten mittig wird mit Hintergrund aus dem Streifen darueber gefuellt,
 * die Pin-up-Figur unten rechts bekommt eine kleinere, weich auslaufende Abdeckung.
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
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const [rect, setRect] = useState<RenderedRect | null>(null);
  const [canvasBroken, setCanvasBroken] = useState(false);

  // Kombi: auf mycamtv-Sendern bleiben Logo und Figur sichtbar, auf anderen Sendern wie Unschaerfe
  const mode = prefs.mode === 'kombi' ? 'blur' : prefs.mode === 'mirror' && (tile || mirrorFailed) ? 'blur' : prefs.mode;
  const zoom = tile ? 0 : prefs.zoom;
  const coverOn = Boolean(layout) && prefs.mode !== 'off';

  const kombiLayout = layout && prefs.mode === 'kombi' ? kombiRects(layout, channel?.id) : null;
  const rects: AdRect[] = kombiLayout ?? (layout ? AD_LAYOUTS[layout] : []);
  const tightFill = kombiLayout !== null;
  const treatOf = (r: AdRect): Treat | null => {
    const t = r.treat || 'follow';
    if (!coverOn) return null;
    if (t === 'mirror') return canvasBroken ? 'blur' : 'mirror';
    if (t === 'fill') return canvasBroken ? 'blur' : 'fill';
    if (t === 'letters') return canvasBroken ? null : 'letters';
    if (t === 'feather') return 'feather';
    return mode === 'mirror' ? 'mirror' : 'blur';
  };
  const treated = rects.map((r) => ({ r, t: treatOf(r) })).filter((x) => x.t !== null) as { r: AdRect; t: Treat }[];
  const needsCanvas = treated.some((x) => x.t === 'mirror' || x.t === 'fill' || x.t === 'letters');
  const active = treated.length > 0;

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

  const drawKey = treated.map((x) => (tightFill ? x.t + ':' + x.r.x + ',' + x.r.y + ',' + x.r.w + ',' + x.r.h : x.t)).join(',');

  // Canvas: Spiegel-Felder, Hintergrundfuellung und weiche Pin-up-Abdeckung
  useEffect(() => {
    if (!rect || !needsCanvas) return;
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    let raf = 0;
    let lastDraw = 0;
    let checked = false;
    let inpainter: LetterInpainter | null = null;
    const items = treated.filter((x) => x.t !== 'blur');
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
        for (const { r, t } of items) {
          const dx = (r.x / 100) * cw;
          const dy = (r.y / 100) * ch;
          const dw = (r.w / 100) * cw;
          const dh = (r.h / 100) * ch;
          if (t === 'mirror') {
            // 2x-Vergroesserung: Quellausschnitt halb so gross wie das Ziel, gleiche Proportion
            const srcH = Math.min(vh, (r.h / 100) * vh * 0.5);
            const srcW = Math.min(vw, (r.w / 100) * vw * 0.5);
            const cx = vw * (0.5 + ((r.x + r.w / 2) / 100 - 0.5) * 0.25);
            const cy = vh * (0.5 + ((r.y + r.h / 2) / 100 - 0.5) * 0.25);
            const sx = Math.max(0, Math.min(vw - srcW, cx - srcW / 2));
            const sy = Math.max(0, Math.min(vh - srcH, cy - srcH / 2));
            const rr = Math.min(Math.min(dw, dh) * 0.1, 12 * dpr);
            ctx.save();
            roundRect(ctx, dx, dy, dw, dh, rr);
            ctx.clip();
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(video, sx, sy, srcW, srcH, dx, dy, dw, dh);
            ctx.restore();
            ctx.save();
            ctx.lineWidth = Math.max(1, 1.25 * dpr);
            ctx.strokeStyle = 'rgba(255,255,255,0.45)';
            roundRect(ctx, dx, dy, dw, dh, rr);
            ctx.stroke();
            ctx.restore();
          } else if (t === 'letters') {
            if (!inpainter) inpainter = new LetterInpainter();
            inpainter.draw(ctx, video, r, dx, dy, dw, dh, performance.now(), tile);
          } else if (t === 'fill') {
            // Streifen direkt ueber dem Schriftzug nehmen, nach unten gestreckt und weichzeichnen
            const bandH = Math.max(2, Math.round(dh * 0.35));
            const sy = Math.max(0, (r.y / 100) * vh - bandH * 0.9);
            const sx = (r.x / 100) * vw;
            const sw = (r.w / 100) * vw;
            let scratch = scratchRef.current;
            if (!scratch) {
              scratch = document.createElement('canvas');
              scratchRef.current = scratch;
            }
            const pad = Math.round(10 * dpr);
            // Kombi: schmaler Saum, damit die Fuellung eng am Schriftzug bleibt
            const padX = tightFill ? Math.max(1, Math.round(Math.min(3 * dpr, cw * 0.006))) : pad;
            const padY = tightFill ? Math.max(1, Math.round(Math.min(2 * dpr, ch * 0.008))) : pad;
            const ow = Math.max(1, Math.round(dw) + padX * 2);
            const oh = Math.max(1, Math.round(dh) + padY * 2);
            if (scratch.width !== ow || scratch.height !== oh) {
              scratch.width = ow;
              scratch.height = oh;
            }
            const octx = scratch.getContext('2d');
            if (!octx) continue;
            octx.clearRect(0, 0, ow, oh);
            octx.save();
            const fillBlur = tightFill ? Math.max(2, 3 * dpr) : Math.max(2, 5 * dpr);
            octx.filter = 'blur(' + fillBlur.toFixed(1) + 'px)';
            // etwas breiter samplen, damit die Raender weich in den Hintergrund laufen
            const grow = (r.w / 100) * 0.04;
            octx.drawImage(
              video,
              Math.max(0, sx - grow * vw),
              sy,
              Math.min(vw, sw + 2 * grow * vw),
              Math.min(bandH, vh - sy),
              tightFill ? -fillBlur * 2 : 0,
              tightFill ? -fillBlur * 2 : 0,
              tightFill ? ow + fillBlur * 4 : ow,
              tightFill ? oh + fillBlur * 4 : oh
            );
            octx.restore();
            // Raender ausfedern
            octx.globalCompositeOperation = 'destination-in';
            const gx = octx.createLinearGradient(0, 0, ow, 0);
            gx.addColorStop(0, 'rgba(0,0,0,0)');
            gx.addColorStop(padX / ow, 'rgba(0,0,0,1)');
            gx.addColorStop(1 - padX / ow, 'rgba(0,0,0,1)');
            gx.addColorStop(1, 'rgba(0,0,0,0)');
            octx.fillStyle = gx;
            octx.fillRect(0, 0, ow, oh);
            const gy = octx.createLinearGradient(0, 0, 0, oh);
            gy.addColorStop(0, 'rgba(0,0,0,0)');
            gy.addColorStop(padY / oh, 'rgba(0,0,0,1)');
            gy.addColorStop(1 - padY / oh, 'rgba(0,0,0,1)');
            gy.addColorStop(1, 'rgba(0,0,0,0)');
            octx.fillStyle = gy;
            octx.fillRect(0, 0, ow, oh);
            octx.globalCompositeOperation = 'source-over';
            ctx.drawImage(scratch, dx - padX, dy - padY);
          } else if (t === 'feather') {
            let scratch = scratchRef.current;
            if (!scratch) {
              scratch = document.createElement('canvas');
              scratchRef.current = scratch;
            }
            const ow = Math.max(1, Math.round(dw));
            const oh = Math.max(1, Math.round(dh));
            if (scratch.width !== ow || scratch.height !== oh) {
              scratch.width = ow;
              scratch.height = oh;
            }
            const octx = scratch.getContext('2d');
            if (!octx) continue;
            octx.globalCompositeOperation = 'source-over';
            octx.clearRect(0, 0, ow, oh);
            octx.save();
            octx.filter = 'blur(' + Math.max(6, 20 * dpr).toFixed(1) + 'px)';
            octx.drawImage(video, (r.x / 100) * vw, (r.y / 100) * vh, (r.w / 100) * vw, (r.h / 100) * vh, 0, 0, ow, oh);
            octx.restore();
            octx.globalCompositeOperation = 'destination-in';
            // Ellipse ueber das ganze Feld: Mitte deckt die Figur deutlich ab, zu den Raendern laeuft sie weich aus
            octx.save();
            octx.translate(ow / 2, oh / 2);
            octx.scale(ow / 2, oh / 2);
            const g = octx.createRadialGradient(0, 0, 0.25, 0, 0, 1.0);
            g.addColorStop(0, 'rgba(0,0,0,0.94)');
            g.addColorStop(0.55, 'rgba(0,0,0,0.82)');
            g.addColorStop(0.8, 'rgba(0,0,0,0.4)');
            g.addColorStop(1, 'rgba(0,0,0,0)');
            octx.fillStyle = g;
            octx.fillRect(-1, -1, 2, 2);
            octx.restore();
            octx.globalCompositeOperation = 'source-over';
            ctx.drawImage(scratch, dx, dy);
          }
        }
        if (!checked) {
          checked = true;
          try {
            ctx.getImageData(0, 0, 1, 1);
          } catch {
            setCanvasBroken(true);
            onMirrorProblem?.();
          }
        }
      } catch {
        setCanvasBroken(true);
        onMirrorProblem?.();
      }
    };
    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsCanvas, rect, layout, videoRef, drawKey, onMirrorProblem]);

  if (!layout) return null;

  return (
    <div
      ref={hostRef}
      className={'kfAdCover' + (tile ? ' kfAdCover--tile' : '')}
      data-ad-mode={coverOn ? prefs.mode : 'off'}
      data-ad-layout={layout}
      aria-hidden="true"
    >
      {rect &&
        treated
          .filter((x) => x.t === 'blur')
          .map(({ r }, i) => (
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
      {rect &&
        !needsCanvas &&
        treated
          .filter((x) => x.t === 'feather')
          .map(({ r }, i) => (
            <div
              key={'f' + i}
              className="kfAdCover__feather"
              style={{
                left: rect.left + (r.x / 100) * rect.width,
                top: rect.top + (r.y / 100) * rect.height,
                width: (r.w / 100) * rect.width,
                height: (r.h / 100) * rect.height,
              }}
            />
          ))}
      {rect && needsCanvas && (
        <canvas
          ref={canvasRef}
          className="kfAdCover__mirror"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        />
      )}
    </div>
  );
}
