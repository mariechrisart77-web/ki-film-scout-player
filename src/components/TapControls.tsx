import { useCallback, useEffect, useRef, useState } from 'react';
import { saveAdCoverPrefs, type AdCoverMode, type AdZoom } from '../lib/adCover';

interface TapControlsProps {
  videoRef: { current: HTMLVideoElement | null };
  /** Qualitaetsauswahl (nur Eporner MP4) */
  qualities?: string[];
  quality?: string;
  onQuality?: (q: string) => void;
  /** Live-Stream ohne sinnvolle Dauer: keine Zeitleiste / Sprungtasten */
  live?: boolean;
  /** v26: Sender mit eingebrannter Werbung -> Umschalter "Werbung abdecken" */
  adCover?: boolean;
  adMode?: AdCoverMode;
  adZoom?: AdZoom;
}

const HIDE_MS = 2500;

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60) % 60;
  const h = Math.floor(sec / 3600);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return (h > 0 ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

/**
 * v24: Eigene Player-Steuerung statt nativer Controls.
 * Standardmaessig unsichtbar, erscheint nur nach bewusstem Tippen aufs Bild,
 * verschwindet nach 2,5 s ohne Interaktion und bei einem zweiten Tippen sofort.
 * Kein Ereignis (Pufferung, timeupdate, Qualitaetswechsel ...) blendet sie ein.
 */
export default function TapControls({ videoRef, qualities, quality, onQuality, live = false, adCover = false, adMode = 'kombi', adZoom = 8 }: TapControlsProps) {
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const hideTimer = useRef<number | null>(null);
  const downPos = useRef<{ x: number; y: number; t: number } | null>(null);

  const clearHide = () => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };
  const scheduleHide = useCallback(() => {
    clearHide();
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = null;
      setVisible(false);
    }, HIDE_MS);
  }, []);

  const syncFromVideo = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    setPaused(v.paused);
    setTime(v.currentTime || 0);
    let d = v.duration;
    if (!Number.isFinite(d) && v.seekable.length > 0) d = v.seekable.end(v.seekable.length - 1);
    setDuration(Number.isFinite(d) ? d : 0);
  }, [videoRef]);

  // Solange sichtbar: Anzeige aktualisieren (blendet nichts ein)
  useEffect(() => {
    if (!visible) return;
    syncFromVideo();
    const id = window.setInterval(syncFromVideo, 500);
    return () => window.clearInterval(id);
  }, [visible, syncFromVideo]);

  useEffect(() => () => clearHide(), []);

  const onPointerDown = (e: React.PointerEvent) => {
    downPos.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = downPos.current;
    downPos.current = null;
    if (!d) return;
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (moved > 12 || Date.now() - d.t > 600) return; // Wischen/Scrollen ist kein Tippen
    if (visible) {
      clearHide();
      setVisible(false);
    } else {
      syncFromVideo();
      setVisible(true);
      scheduleHide();
    }
  };

  const interact = () => scheduleHide();

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    window.setTimeout(syncFromVideo, 50);
    interact();
  };
  const seekBy = (delta: number) => {
    const v = videoRef.current;
    if (!v) return;
    let target = (v.currentTime || 0) + delta;
    if (v.seekable.length > 0) {
      const start = v.seekable.start(0);
      const end = v.seekable.end(v.seekable.length - 1);
      target = Math.min(Math.max(target, start), end - 0.5);
    } else {
      target = Math.max(0, target);
    }
    try {
      v.currentTime = target;
    } catch {
      // ignore
    }
    syncFromVideo();
    interact();
  };
  const seekTo = (val: number) => {
    const v = videoRef.current;
    if (!v) return;
    try {
      v.currentTime = val;
    } catch {
      // ignore
    }
    setTime(val);
    interact();
  };
  const goFullscreen = () => {
    const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!v) return;
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      } else if (v.requestFullscreen) {
        v.requestFullscreen().catch(() => v.webkitEnterFullscreen?.());
      } else if (v.webkitEnterFullscreen) {
        v.webkitEnterFullscreen();
      }
    } catch {
      // ignore
    }
    interact();
  };

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const showSeek = !live && duration > 0;

  return (
    <div
      className={'kfTapLayer' + (visible ? ' kfTapLayer--visible' : '')}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        downPos.current = null;
      }}
      data-controls-visible={visible ? '1' : '0'}
    >
      {visible && (
        <div className="kfTapControls" onPointerDown={stop} onPointerUp={stop}>
          {qualities && qualities.length > 1 && onQuality && (
            <div className="kfTapControls__qualities">
              {qualities.slice(0, 4).map((q) => (
                <button
                  key={q}
                  type="button"
                  className={'kfTapControls__q' + (q === quality ? ' kfTapControls__q--active' : '')}
                  onClick={() => {
                    onQuality(q);
                    interact();
                  }}
                >
                  {q}
                </button>
              ))}
            </div>
          )}
          {adCover && (
            <div className="kfTapControls__adCover" onPointerDown={stop} onClick={stop}>
              <span className="kfTapControls__adLabel">Werbung</span>
              {(['kombi', 'blur', 'mirror', 'off'] as AdCoverMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={'kfTapControls__q' + (adMode === m ? ' kfTapControls__q--active' : '')}
                  onClick={() => {
                    saveAdCoverPrefs({ mode: m });
                    interact();
                  }}
                >
                  {m === 'off' ? 'Aus' : m === 'kombi' ? 'Kombi' : m === 'blur' ? 'Unschärfe' : 'Spiegel'}
                </button>
              ))}
              {([0, 8, 15] as AdZoom[]).map((z) => (
                <button
                  key={'z' + z}
                  type="button"
                  className={'kfTapControls__q' + (adZoom === z ? ' kfTapControls__q--active' : '')}
                  onClick={() => {
                    saveAdCoverPrefs({ zoom: z });
                    interact();
                  }}
                  aria-label={'Zoom ' + z + ' %'}
                >
                  {z === 0 ? '1×' : '+' + z + '%'}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="kfTapControls__fs" onClick={goFullscreen} aria-label="Vollbild" title="Vollbild">
            ⛶
          </button>
          <div className="kfTapControls__center">
            {showSeek && (
              <button type="button" className="kfTapControls__skip" onClick={() => seekBy(-10)} aria-label="10 Sekunden zurück">
                ↺<small>10</small>
              </button>
            )}
            <button type="button" className="kfTapControls__play" onClick={togglePlay} aria-label={paused ? 'Abspielen' : 'Pause'}>
              {paused ? '▶' : '❚❚'}
            </button>
            {showSeek && (
              <button type="button" className="kfTapControls__skip" onClick={() => seekBy(10)} aria-label="10 Sekunden vor">
                ↻<small>10</small>
              </button>
            )}
          </div>
          {showSeek && (
            <div className="kfTapControls__bar">
              <span>{fmt(time)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(1, duration)}
                step={0.5}
                value={Math.min(time, duration)}
                onChange={(e) => seekTo(Number(e.target.value))}
                aria-label="Position"
              />
              <span>-{fmt(Math.max(0, duration - time))}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
