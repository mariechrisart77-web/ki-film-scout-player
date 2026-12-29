import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { setMainPlayerMounted, setMainPlayerPlaying, setMainPlayerBuffering } from '../lib/mainPlayback';
import TapControls from './TapControls';
import AdCoverOverlay from './AdCoverOverlay';
import { adLayoutOf, proxiedStreamUrl, useAdCoverPrefs } from '../lib/adCover';
import { createPortal } from 'react-dom';
import Hls from 'hls.js';
import type { LiveChannel } from '../model/liveTv';
import { loadYouTubeIframeApi, type YTPlayer } from '../lib/youtubeApi';

export type SubtitleLang = 'off' | 'es' | 'de';

interface CaptionCue {
  start: number;
  end: number;
  text: string;
}

interface WebKitVideoElement extends HTMLVideoElement {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
}

export interface SmartPlayerProps {
  kind: 'youtube' | 'hls' | 'iframe';
  title: string;
  youtubeId?: string;
  channel?: LiveChannel;
  embedUrl?: string;
  autoplay?: boolean;
  startupTimeoutMs?: number;
  onEnded?: () => void;
  onFatalError?: (reason: string) => void;
  onPlaying?: () => void;
  onMiniChange?: (isMini: boolean) => void;
  onExpandFromMini?: () => void;
  onCloseMini?: () => void;
  /** Increment to force exit mini mode (e.g. when another player starts). */
  forceInlineSignal?: number;
  mediaId?: string;
  initialResumeSec?: number;
  onProgress?: (mediaId: string, positionSec: number, durationSec: number) => void;
  onRestart?: (mediaId: string) => void;
  /** Hide the control bar & Lernfeld when collapsed inside slim sticky mode. */
  controlsVisible?: boolean;
  /** Pause HLS playback temporarily (e.g. while 8er-Live-Wall is open) and resume when false. */
  paused?: boolean;
  /** Render controls inside an iOS bottom-sheet modal instead of inline below the video. */
  controlsAsSheet?: boolean;
  onCloseControls?: () => void;
  /** Optional extra remote controls rendered inside the bottom-sheet (e.g. prev/next/scan). */
  extraControls?: ReactNode;
}

const SPEED_OPTIONS = [0.5, 0.75, 0.85, 1, 1.25, 1.5, 2];

function formatRate(rate: number): string {
  return `${rate}×`;
}

function PlutoLivePill({
  videoRef,
  onJump,
}: {
  videoRef: { current: HTMLVideoElement | null };
  onJump: () => void;
}) {
  const [behind, setBehind] = useState(0);
  useEffect(() => {
    const update = () => {
      const v = videoRef.current;
      if (!v || v.seekable.length === 0 || !Number.isFinite(v.currentTime)) return;
      const diff = Math.max(0, Math.floor(v.seekable.end(v.seekable.length - 1) - v.currentTime));
      setBehind((prev) => (prev === diff ? prev : diff));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [videoRef]);
  return (
    <button
      type="button"
      className={'kfPlutoLivePill' + (behind > 12 ? ' kfPlutoLivePill--behind' : '')}
      onClick={(e) => {
        e.stopPropagation();
        onJump();
      }}
      title="Zum aktuellen Live-Punkt springen"
      aria-label="Zum aktuellen Live-Punkt springen"
    >
      {behind > 12
        ? '-' + Math.floor(behind / 60) + ':' + String(behind % 60).padStart(2, '0') + ' · Live'
        : '● LIVE'}
    </button>
  );
}

export default function SmartPlayer({
  kind,
  title,
  youtubeId,
  channel,
  embedUrl,
  autoplay = false,
  startupTimeoutMs = 0,
  onEnded,
  onFatalError,
  onPlaying,
  onMiniChange,
  onExpandFromMini,
  onCloseMini,
  forceInlineSignal = 0,
  mediaId,
  initialResumeSec = 0,
  onProgress,
  onRestart,
  controlsVisible = true,
  paused = false,
  controlsAsSheet = false,
  onCloseControls,
  extraControls,
}: SmartPlayerProps) {
  // Video / YouTube refs
  const videoRef = useRef<WebKitVideoElement | null>(null);
  const [adPrefs] = useAdCoverPrefs();
  const [mirrorFailedFor, setMirrorFailedFor] = useState<string | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const suspendedPlutoRef = useRef<{ url: string; lag: number; at: number } | null>(null);
  const ytHostRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayer | null>(null);
  const ytReadyRef = useRef(false);

  // Callback refs to avoid effect re-runs
  const onEndedRef = useRef(onEnded);
  const onFatalErrorRef = useRef(onFatalError);
  const onPlayingRef = useRef(onPlaying);
  const onProgressRef = useRef(onProgress);
  const onRestartRef = useRef(onRestart);
  const mediaIdRef = useRef(mediaId);
  const initialResumeRef = useRef(initialResumeSec);
  const [resumedStartSec, setResumedStartSec] = useState<number>(
    initialResumeSec >= 10 ? Math.floor(initialResumeSec) : 0
  );
  useEffect(() => { onEndedRef.current = onEnded; }, [onEnded]);
  useEffect(() => { onFatalErrorRef.current = onFatalError; }, [onFatalError]);
  useEffect(() => { onPlayingRef.current = onPlaying; }, [onPlaying]);
  useEffect(() => { onProgressRef.current = onProgress; }, [onProgress]);
  useEffect(() => { onRestartRef.current = onRestart; }, [onRestart]);
  useEffect(() => { mediaIdRef.current = mediaId; }, [mediaId]);
  useEffect(() => {
    initialResumeRef.current = initialResumeSec;
    setResumedStartSec(initialResumeSec >= 10 ? Math.floor(initialResumeSec) : 0);
  }, [youtubeId, initialResumeSec]);

  // HLS status
  const [hlsStatus, setHlsStatus] = useState<'loading' | 'playing' | 'error'>('loading');
  const [hlsBuffering, setHlsBuffering] = useState<boolean>(false);

  // v24: Hauptplayer-Zustand fuer Kachel-Vorschauen veroeffentlichen
  useEffect(() => {
    if (kind !== 'hls') return;
    setMainPlayerMounted(true);
    return () => setMainPlayerMounted(false);
  }, [kind]);
  useEffect(() => {
    if (kind !== 'hls') return;
    setMainPlayerPlaying(hlsStatus === 'playing');
    setMainPlayerBuffering(hlsStatus === 'loading' || (hlsBuffering && hlsStatus !== 'error'));
  }, [kind, hlsStatus, hlsBuffering]);
  const [hlsErrorMsg, setHlsErrorMsg] = useState<string | null>(null);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  // Speed & Live timeshift
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [speedNote, setSpeedNote] = useState<string | null>(null);
  const [behindLiveSec, setBehindLiveSec] = useState<number>(0);

  // Subtitles & Lernfeld
  const [subLang, setSubLang] = useState<SubtitleLang>(() => {
    try {
      const v = window.localStorage.getItem('kf.subLang');
      return v === 'es' || v === 'de' ? v : 'off';
    } catch {
      return 'off';
    }
  });
  useEffect(() => {
    try { window.localStorage.setItem('kf.subLang', subLang); } catch { /* ignore */ }
  }, [subLang]);

  // Mobile landscape cinema mode
  const [isLandscape, setIsLandscape] = useState<boolean>(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(orientation: landscape) and (max-height: 540px)').matches),
  );
  const [cinemaDismissed, setCinemaDismissed] = useState<boolean>(false);
  const [subHint, setSubHint] = useState<string | null>(null);
  useEffect(() => {
    const mq = window.matchMedia?.('(orientation: landscape) and (max-height: 540px)');
    if (!mq) return;
    const onChange = () => {
      setIsLandscape(mq.matches);
      if (!mq.matches) setCinemaDismissed(false);
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  const [lernfeldOpen, setLernfeldOpen] = useState<boolean>(false);
  const [ytCues, setYtCues] = useState<CaptionCue[]>([]);
  const [ytCuesStatus, setYtCuesStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [activeCueIdx, setActiveCueIdx] = useState<number>(-1);
  const [hlsCueText, setHlsCueText] = useState<string>('');
  const [hlsHasTextTrack, setHlsHasTextTrack] = useState<boolean>(false);

  // System PiP feedback toast
  const [pipNote, setPipNote] = useState<string | null>(null);
  const pipNoteTimerRef = useRef<number | null>(null);
  const showPipNote = useCallback((msg: string) => {
    setPipNote(msg);
    if (pipNoteTimerRef.current !== null) {
      window.clearTimeout(pipNoteTimerRef.current);
    }
    pipNoteTimerRef.current = window.setTimeout(() => {
      setPipNote(null);
      pipNoteTimerRef.current = null;
    }, 4200);
  }, []);

  useEffect(() => {
    return () => {
      if (pipNoteTimerRef.current !== null) {
        window.clearTimeout(pipNoteTimerRef.current);
      }
    };
  }, []);

  // Draggable Mini-Player state
  const [isMini, setIsMini] = useState<boolean>(false);
  const cinemaActive = isLandscape && !cinemaDismissed && !isMini && (kind === 'youtube' || kind === 'hls');
  const cinemaRef = useRef<boolean>(false);
  cinemaRef.current = cinemaActive;
  useEffect(() => {
    document.body.classList.toggle('kfCinemaOn', cinemaActive);
    return () => document.body.classList.remove('kfCinemaOn');
  }, [cinemaActive]);
  const [miniPos, setMiniPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{
    pointerId: number | null;
    isTouch: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    width: number;
    height: number;
  } | null>(null);
  const miniWrapRef = useRef<HTMLDivElement | null>(null);
  const miniBarRef = useRef<HTMLDivElement | null>(null);

  // Reset mini mode if parent signals another player took over
  useEffect(() => {
    if (forceInlineSignal > 0 && isMini) {
      setIsMini(false);
      onMiniChange?.(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceInlineSignal]);

  // Ensure mini-player starts in a clean default corner (bottom-right above tab bar)
  const getDefaultMiniPos = useCallback(() => {
    const isMobile = window.innerWidth <= 768;
    const w = isMobile ? 216 : 320;
    const h = Math.round(w * (9 / 16)) + 34;
    const bottomInset = isMobile ? 86 : 24;
    const x = Math.max(10, window.innerWidth - w - 12);
    const y = Math.max(60, window.innerHeight - h - bottomInset);
    return { x, y };
  }, []);

  const clampMiniPos = useCallback((x: number, y: number, w: number, h: number) => {
    const isMobile = window.innerWidth <= 768;
    const minX = 8;
    const maxX = Math.max(minX, window.innerWidth - w - 8);
    const minY = isMobile ? 52 : 14;
    const maxY = Math.max(minY, window.innerHeight - h - (isMobile ? 76 : 14));
    return {
      x: Math.min(maxX, Math.max(minX, x)),
      y: Math.min(maxY, Math.max(minY, y)),
    };
  }, []);

  const toggleMini = useCallback(() => {
    setIsMini((prev) => {
      const next = !prev;
      if (next && !miniPos) {
        setMiniPos(getDefaultMiniPos());
      }
      onMiniChange?.(next);
      return next;
    });
  }, [getDefaultMiniPos, miniPos, onMiniChange]);

  const handleExpandMini = useCallback(() => {
    setIsMini(false);
    onMiniChange?.(false);
    onExpandFromMini?.();
  }, [onExpandFromMini, onMiniChange]);

  const handleCloseMini = useCallback(() => {
    setIsMini(false);
    onMiniChange?.(false);
    onCloseMini?.();
  }, [onCloseMini, onMiniChange]);

  // Keep mini-player clamped on resize / orientation change
  useEffect(() => {
    if (!isMini) return;
    const onResize = () => {
      const el = miniWrapRef.current;
      const w = el?.offsetWidth || (window.innerWidth <= 768 ? 216 : 320);
      const h = el?.offsetHeight || 160;
      setMiniPos((prev) => {
        const base = prev ?? getDefaultMiniPos();
        return clampMiniPos(base.x, base.y, w, h);
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isMini, clampMiniPos, getDefaultMiniPos]);

  // Pointer drag handlers for mini-player header (mouse / desktop / stylus)
  const onDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return; // Handled by native non-passive touch listeners for iOS Safari
    if ((e.target as HTMLElement).closest('button')) return;
    const el = miniWrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      isTouch: false,
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      width: rect.width,
      height: rect.height,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    e.preventDefault();
  };

  const onDragPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.isTouch || d.pointerId !== e.pointerId) return;
    const next = clampMiniPos(
      d.origX + (e.clientX - d.startX),
      d.origY + (e.clientY - d.startY),
      d.width,
      d.height
    );
    setMiniPos(next);
  };

  const onDragPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.isTouch || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  // Native non-passive touch listeners on mini-player drag bar so iOS Safari never scrolls during drag
  useEffect(() => {
    if (!isMini) return;
    const bar = miniBarRef.current;
    if (!bar) return;

    const handleTouchStart = (e: TouchEvent) => {
      if ((e.target as HTMLElement)?.closest('button')) return;
      const touch = e.touches[0];
      const el = miniWrapRef.current;
      if (!touch || !el) return;
      const rect = el.getBoundingClientRect();
      dragRef.current = {
        pointerId: null,
        isTouch: true,
        startX: touch.clientX,
        startY: touch.clientY,
        origX: rect.left,
        origY: rect.top,
        width: rect.width,
        height: rect.height,
      };
      e.preventDefault();
    };

    const handleTouchMove = (e: TouchEvent) => {
      const d = dragRef.current;
      const touch = e.touches[0];
      if (!d || !d.isTouch || !touch) return;
      e.preventDefault();
      const next = clampMiniPos(
        d.origX + (touch.clientX - d.startX),
        d.origY + (touch.clientY - d.startY),
        d.width,
        d.height
      );
      setMiniPos(next);
    };

    const handleTouchEnd = () => {
      if (dragRef.current?.isTouch) {
        dragRef.current = null;
      }
    };

    bar.addEventListener('touchstart', handleTouchStart, { passive: false });
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd);
    window.addEventListener('touchcancel', handleTouchEnd);

    return () => {
      bar.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [isMini, clampMiniPos]);

  // =========================================================================
  // 1. YOUTUBE IFRAME API LIFECYCLE
  // =========================================================================
  useEffect(() => {
    if (kind !== 'youtube' || !youtubeId) return;
    let cancelled = false;
    ytReadyRef.current = false;
    setPlaybackRate(1);
    setSpeedNote(null);

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !ytHostRef.current) return;
        // Clear previous host contents cleanly
        ytHostRef.current.innerHTML = '';
        const mountDiv = document.createElement('div');
        ytHostRef.current.appendChild(mountDiv);

        const playerVars: Record<string, string | number> = {
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          autoplay: autoplay ? 1 : 0,
          enablejsapi: 1,
          origin: window.location.origin,
        };
        const resumeAt = Math.floor(initialResumeRef.current || 0);
        if (resumeAt >= 10) {
          playerVars.start = resumeAt;
        }
        if (subLang !== 'off') {
          playerVars.cc_load_policy = 1;
          playerVars.cc_lang_pref = subLang;
          playerVars.hl = subLang;
        }

        const player = new YT.Player(mountDiv, {
          videoId: youtubeId,
          width: '100%',
          height: '100%',
          playerVars,
          events: {
            onReady: (ev) => {
              if (cancelled) return;
              ytReadyRef.current = true;
              ytPlayerRef.current = ev.target;
              onPlayingRef.current?.();
            },
            onStateChange: (ev) => {
              if (cancelled) return;
              const mId = mediaIdRef.current;
              if (mId && onProgressRef.current) {
                try {
                  const cur = ev.target.getCurrentTime();
                  const dur = ev.target.getDuration();
                  if (ev.data === 0 && dur > 0) {
                    onProgressRef.current(mId, dur, dur);
                  } else if (ev.data === 2 && Number.isFinite(cur) && cur >= 5) {
                    onProgressRef.current(mId, cur, Number.isFinite(dur) ? dur : 0);
                  }
                } catch {
                  // ignore
                }
              }
              if (ev.data === 0) {
                onEndedRef.current?.();
              }
            },
            onPlaybackRateChange: (ev) => {
              if (cancelled) return;
              if (typeof ev.data === 'number') {
                setPlaybackRate(ev.data);
              }
            },
          },
        });
        ytPlayerRef.current = player;
      })
      .catch(() => {
        // Fallback handled if script blocked
      });

    return () => {
      cancelled = true;
      const mId = mediaIdRef.current;
      if (mId && onProgressRef.current && ytPlayerRef.current && ytReadyRef.current) {
        try {
          const cur = ytPlayerRef.current.getCurrentTime();
          const dur = ytPlayerRef.current.getDuration();
          if (Number.isFinite(cur) && cur >= 5) {
            onProgressRef.current(mId, cur, Number.isFinite(dur) ? dur : 0);
          }
        } catch {
          // ignore
        }
      }
      ytReadyRef.current = false;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore
      }
      ytPlayerRef.current = null;
    };
    // Intentionally only re-init YouTube player when videoId / kind changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, youtubeId, isMini]);

  // Sample YouTube playback progress every 5 seconds for Weiterschauen
  useEffect(() => {
    if (kind !== 'youtube' || !youtubeId || !mediaId) return;
    let lastSavedSec = -1;
    const timer = window.setInterval(() => {
      const p = ytPlayerRef.current;
      if (!p || !ytReadyRef.current || !onProgressRef.current) return;
      try {
        const cur = Math.floor(p.getCurrentTime());
        const dur = Math.floor(p.getDuration());
        if (Number.isFinite(cur) && cur >= 10 && Math.abs(cur - lastSavedSec) >= 4) {
          lastSavedSec = cur;
          onProgressRef.current(mediaId, cur, Number.isFinite(dur) ? dur : 0);
        }
      } catch {
        // ignore
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [kind, youtubeId, mediaId]);

  // Apply YouTube caption language when subLang changes
  useEffect(() => {
    if (kind !== 'youtube') return;
    const p = ytPlayerRef.current;
    if (p && ytReadyRef.current) {
      try {
        if (subLang === 'off' || ytCuesStatus === 'ready') {
          // own overlay renders the cues -> avoid doubled captions
          p.setOption?.('captions', 'track', {});
        } else {
          p.loadModule?.('captions');
          p.setOption?.('captions', 'track', { languageCode: subLang });
        }
      } catch {
        // ignore
      }
    }
  }, [kind, subLang, ytCuesStatus]);

  // Fetch YouTube captions for Lernfeld when subLang is ES/DE
  useEffect(() => {
    if (kind !== 'youtube' || !youtubeId || subLang === 'off') {
      setYtCues([]);
      setYtCuesStatus('idle');
      setActiveCueIdx(-1);
      return;
    }

    let cancelled = false;
    setYtCuesStatus('loading');
    setYtCues([]);
    setActiveCueIdx(-1);

    fetch(`/api/captions?v=${encodeURIComponent(youtubeId)}&lang=${encodeURIComponent(subLang)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { available?: boolean; cues?: CaptionCue[] } | null) => {
        if (cancelled) return;
        if (data?.available && Array.isArray(data.cues) && data.cues.length > 0) {
          setYtCues(data.cues);
          setYtCuesStatus('ready');
        } else {
          setYtCues([]);
          setYtCuesStatus('unavailable');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setYtCues([]);
          setYtCuesStatus('unavailable');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [kind, youtubeId, subLang]);

  // Sync YouTube cues every 250ms while Lernfeld is open
  useEffect(() => {
    if (kind !== 'youtube' || ytCues.length === 0 || subLang === 'off') return;

    const timer = window.setInterval(() => {
      const p = ytPlayerRef.current;
      if (!p || !ytReadyRef.current) return;
      let t = 0;
      try {
        t = p.getCurrentTime();
      } catch {
        return;
      }
      // Binary-ish or linear scan for current cue
      let idx = -1;
      for (let i = 0; i < ytCues.length; i++) {
        if (t >= ytCues[i].start && t <= ytCues[i].end + 0.35) {
          idx = i;
          break;
        }
        if (ytCues[i].start > t) {
          idx = Math.max(0, i - 1);
          break;
        }
      }
      setActiveCueIdx(idx);
    }, 250);

    return () => window.clearInterval(timer);
  }, [kind, ytCues, lernfeldOpen, subLang]);

  // =========================================================================
  // v26: Fuer den Spiegel-Modus laufen Sender mit eingebrannter Werbung ueber den eigenen Proxy (CORS-sauber fuer Canvas)
  const adLayout = kind === 'hls' ? adLayoutOf(channel) : null;
  // v26.1: mycamtv-Sender brauchen Canvas-Zugriff in jedem Modus (QR-Karte immer Spiegel, Schriftzug-Fuellung)
  const adCanvasAlways = adLayout === 'mycam' || adLayout === 'cuckold';
  const mirrorWanted =
    Boolean(adLayout) && (adPrefs.mode === 'mirror' || adCanvasAlways) && mirrorFailedFor !== (channel?.id || '');
  const playbackUrl = channel ? (mirrorWanted ? proxiedStreamUrl(channel.streamUrl) : channel.streamUrl) : '';

  // 2. HLS <video> LIFECYCLE (reuses mounted <video> across channel switches)
  // =========================================================================
  useEffect(() => {
    if (kind !== 'hls') return;
    const video = videoRef.current;
    return () => {
      if (video) {
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch {
          // ignore
        }
      }
    };
  }, [kind]);

  useEffect(() => {
    if (kind !== 'hls' || !channel) return;
    const video = videoRef.current;
    if (!video) return;

    // Release the main decoder completely while the preview wall is open.
    if (paused) {
      if (
        playbackUrl.startsWith('/api/live-tv/pluto/') &&
        video.seekable.length > 0 &&
        Number.isFinite(video.currentTime)
      ) {
        const end = video.seekable.end(video.seekable.length - 1);
        suspendedPlutoRef.current = {
          url: playbackUrl,
          lag: Math.max(0, end - video.currentTime),
          at: Date.now(),
        };
      }
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
      return;
    }

    let hls: Hls | null = null;
    let cancelled = false;
    let settled = false;
    let startupTimer: number | null = null;
    let startupRetries = 0;
    let startupRemaining = startupTimeoutMs;
    let startupArmedAt = 0;
    let onStartupVisibility: (() => void) | null = null;

    setHlsStatus('loading');
    setHlsBuffering(true);
    setHlsErrorMsg(null);
    setPlaybackRate(1);
    setBehindLiveSec(0);
    setHlsCueText('');
    setHlsHasTextTrack(false);

    const clearTimer = () => {
      if (startupTimer !== null) {
        window.clearTimeout(startupTimer);
        startupTimer = null;
      }
      if (onStartupVisibility) {
        document.removeEventListener('visibilitychange', onStartupVisibility);
        onStartupVisibility = null;
      }
    };

    // v24: Startzeit nur zaehlen, solange die Seite sichtbar ist
    const armStartupTimer = () => {
      if (startupTimer !== null) {
        window.clearTimeout(startupTimer);
        startupTimer = null;
      }
      if (cancelled || settled || document.visibilityState === 'hidden') return;
      startupArmedAt = Date.now();
      startupTimer = window.setTimeout(onStartupTimeout, Math.max(1000, startupRemaining));
    };
    const onStartupTimeout = () => {
      startupTimer = null;
      if (cancelled || settled || pausedRef.current) return;
      if (document.visibilityState === 'hidden') return;
      if (startupRetries < 1) {
        // v24: Einmal neu versuchen, bevor ein Sender als "reagiert nicht" gilt
        startupRetries += 1;
        startupRemaining = startupTimeoutMs;
        try {
          if (hls) {
            hls.stopLoad();
            hls.startLoad(-1);
          } else if (video.src) {
            const src = video.getAttribute('src') || video.src;
            video.src = src;
            video.load();
          }
          tryPlay();
        } catch {
          // ignore
        }
        armStartupTimer();
        return;
      }
      hls?.destroy();
      hls = null;
      hlsRef.current = null;
      markError('Stream reagiert nicht (Zeitüberschreitung).');
    };

    const tryPlay = () => {
      if (cancelled || pausedRef.current) return;
      video.play().catch(() => {});
    };

    const markPlaying = () => {
      if (cancelled) return;
      settled = true;
      clearTimer();
      setHlsBuffering(false);
      setHlsStatus('playing');
      onPlayingRef.current?.();
    };

    const markError = (msg: string) => {
      if (cancelled || settled) return;
      settled = true;
      clearTimer();
      setHlsBuffering(false);
      setHlsStatus('error');
      setHlsErrorMsg(msg);
      onFatalErrorRef.current?.(msg);
    };

    const onLoadedMetadata = () => {
      tryPlay();
    };
    const onVideoPlaying = () => markPlaying();
    const onCanPlay = () => {
      tryPlay();
      markPlaying();
    };
    const onWaiting = () => {
      if (!cancelled && !pausedRef.current) setHlsBuffering(true);
    };
    const onLoadStart = () => {
      if (!cancelled) setHlsBuffering(true);
    };
    const onVideoError = () => {
      markError(
        'Dieser Stream konnte im Browser nicht direkt gestartet werden (häufig wegen CORS-Schutz oder Geo-Sperre des Senders).'
      );
    };

    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('playing', onVideoPlaying);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('loadstart', onLoadStart);
    video.addEventListener('error', onVideoError);

    if (startupTimeoutMs > 0) {
      onStartupVisibility = () => {
        if (document.visibilityState === 'hidden') {
          if (startupTimer !== null) {
            window.clearTimeout(startupTimer);
            startupTimer = null;
            startupRemaining -= Date.now() - startupArmedAt;
          }
        } else {
          armStartupTimer();
        }
      };
      document.addEventListener('visibilitychange', onStartupVisibility);
      armStartupTimer();
    }

    // Prefer native Apple HLS on iOS/Safari FIRST (iOS 17.1+ reports Hls.isSupported()=true via ManagedMediaSource,
    // but native HLS is required for smooth iOS System-PiP and CORS-free playback of Pluto TV ES streams!)
    const isAppleSafari =
      typeof navigator !== 'undefined' &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent));
    const supportsNativeHls =
      isAppleSafari &&
      Boolean(
        video.canPlayType('application/vnd.apple.mpegurl') ||
          video.canPlayType('application/x-mpegURL')
      );

    if (supportsNativeHls) {
      video.src = playbackUrl;
      video.load();
      if (!pausedRef.current) {
        video.play().catch(() => {});
      }
    } else if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: !playbackUrl.startsWith('/api/live-tv/pluto/'),
        startLevel: 0,
        backBufferLength: 60,
        maxBufferLength: playbackUrl.startsWith('/api/live-tv/pluto/') ? 30 : 10,
        maxMaxBufferLength: playbackUrl.startsWith('/api/live-tv/pluto/') ? 45 : 20,
        manifestLoadingTimeOut: 6000,
        fragLoadingTimeOut: 8000,
      });
      hlsRef.current = hls;
      hls.loadSource(playbackUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        tryPlay();
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal && !cancelled) {
          const msg =
            data.type === Hls.ErrorTypes.NETWORK_ERROR
              ? 'Stream konnte nicht geladen werden (Sender offline, CORS-Schutz oder Geo-Sperre).'
              : 'Stream-Wiedergabefehler im Browser.';
          hls?.destroy();
          hls = null;
          hlsRef.current = null;
          markError(msg);
        }
      });
    } else {
      markError('Dein Browser unterstützt kein direktes HLS-Streaming.');
    }

    return () => {
      cancelled = true;
      clearTimer();
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('playing', onVideoPlaying);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('loadstart', onLoadStart);
      video.removeEventListener('error', onVideoError);
      if (hls) {
        hls.destroy();
      }
      hlsRef.current = null;
    };
  }, [kind, channel?.streamUrl, playbackUrl, mirrorWanted, startupTimeoutMs, isMini, paused]);

  // Pluto DVR: start once at 85% of the available window.
  const plutoDvrDoneRef = useRef<string | null>(null);
  const isPlutoDvr = kind === 'hls' && Boolean(channel?.streamUrl?.startsWith('/api/live-tv/pluto/'));
  useEffect(() => {
    plutoDvrDoneRef.current = null;
    if (!isPlutoDvr || !channel?.streamUrl || paused) return;
    const video = videoRef.current;
    if (!video) return;
    const loadKey = channel.streamUrl;
    const startedAt = Date.now();
    let loaded = false;
    let loadedAt = 0;

    const finish = () => {
      plutoDvrDoneRef.current = loadKey;
      cleanup();
    };
    const attempt = () => {
      if (plutoDvrDoneRef.current === loadKey) {
        cleanup();
        return;
      }
      if (!loaded || video.readyState < 2 || video.seekable.length === 0) return;
      // Give Safari and hls.js a moment to honor EXT-X-START themselves.
      if (Date.now() - loadedAt < 400) return;
      const start = video.seekable.start(0);
      const end = video.seekable.end(video.seekable.length - 1);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return;

      const saved = suspendedPlutoRef.current;
      if (saved && saved.url === loadKey) {
        suspendedPlutoRef.current = null;
        finish();
        const elapsed = (Date.now() - saved.at) / 1000;
        const lag = saved.lag <= 12 ? 6 : saved.lag + elapsed;
        const restored = end - lag;
        const target = restored >= start
          ? Math.max(start, Math.min(end - 3, restored))
          : start + (end - start) * 0.85;
        if (Math.abs(video.currentTime - target) > 8) {
          try {
            video.currentTime = target;
          } catch {
            // Keep the browser's default position.
          }
        }
        return;
      }
      suspendedPlutoRef.current = null;

      if (end - start < 45) {
        if (Date.now() - startedAt > 8000) finish();
        return;
      }
      const target = start + (end - start) * 0.85;
      finish();
      const tolerance = Math.max(8, (end - start) * 0.04);
      if (Math.abs(video.currentTime - target) > tolerance) {
        try {
          video.currentTime = target;
        } catch {
          // Keep the browser's default position.
        }
      }
    };
    const onLoaded = () => {
      loaded = true;
      loadedAt = Date.now();
    };
    // Native controls: treat a seek after the user interacted with the video as manual.
    let userInteracted = false;
    const onUserInteraction = () => {
      userInteracted = true;
    };
    const onSeeking = () => {
      if (userInteracted) {
        suspendedPlutoRef.current = null;
        finish();
      }
    };
    const timer = window.setInterval(attempt, 400);
    function cleanup() {
      window.clearInterval(timer);
      video?.removeEventListener('loadedmetadata', onLoaded);
      video?.removeEventListener('pointerdown', onUserInteraction);
      video?.removeEventListener('keydown', onUserInteraction);
      video?.removeEventListener('seeking', onSeeking);
    }
    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('pointerdown', onUserInteraction);
    video.addEventListener('keydown', onUserInteraction);
    video.addEventListener('seeking', onSeeking);
    return cleanup;
  }, [isPlutoDvr, channel?.streamUrl, paused]);

  // Pause/resume main HLS video when overlay (e.g. 8er-Live-Wall) is open
  useEffect(() => {
    if (kind !== 'hls') return;
    const video = videoRef.current;
    if (!video) return;
    if (paused) {
      try {
        video.pause();
      } catch {
        // ignore
      }
    } else if (hlsStatus !== 'error' && channel?.streamUrl) {
      video.play().catch(() => {});
    }
  }, [kind, paused, hlsStatus, channel?.streamUrl]);

  // HLS Live edge monitor (timeshift indicator)
  useEffect(() => {
    if (kind !== 'hls' || paused) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video) return;
      const hls = hlsRef.current;
      let liveEdge: number | null = null;
      if (isPlutoDvr && video.seekable.length > 0) {
        liveEdge = video.seekable.end(video.seekable.length - 1);
      } else if (hls && typeof hls.liveSyncPosition === 'number' && Number.isFinite(hls.liveSyncPosition)) {
        liveEdge = hls.liveSyncPosition;
      } else if (video.seekable && video.seekable.length > 0) {
        liveEdge = video.seekable.end(video.seekable.length - 1);
      }
      if (liveEdge !== null && Number.isFinite(video.currentTime)) {
        const diff = Math.max(0, Math.floor(liveEdge - video.currentTime));
        setBehindLiveSec((prev) => (prev === diff ? prev : diff));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [kind, isPlutoDvr, paused]);

  // HLS textTracks listener for ES/DE subtitles & Lernfeld
  useEffect(() => {
    if (kind !== 'hls') return;
    const video = videoRef.current;
    if (!video || !video.textTracks) return;

    const applyTracks = () => {
      const tracks = Array.from(video.textTracks);
      let matchedTrack: TextTrack | null = null;

      for (const track of tracks) {
        const lang = (track.language || '').toLowerCase();
        const label = (track.label || '').toLowerCase();
        const matchesEs = lang.startsWith('es') || lang.startsWith('spa') || label.includes('espa') || label.includes('span');
        const matchesDe = lang.startsWith('de') || lang.startsWith('ger') || label.includes('deut') || label.includes('germ');

        if (subLang === 'off') {
          track.mode = 'disabled';
        } else if ((subLang === 'es' && matchesEs) || (subLang === 'de' && matchesDe)) {
          matchedTrack = track;
          track.mode = (lernfeldOpen || cinemaRef.current) ? 'hidden' : 'showing';
        } else {
          track.mode = 'disabled';
        }
      }

      // If no language-matched track, fall back to first track if any exists
      if (!matchedTrack && subLang !== 'off' && tracks.length > 0) {
        matchedTrack = tracks[0];
        matchedTrack.mode = (lernfeldOpen || cinemaRef.current) ? 'hidden' : 'showing';
      }

      setHlsHasTextTrack(Boolean(matchedTrack));
      if (!matchedTrack) {
        setHlsCueText('');
      }
    };

    const onCueChange = (ev: Event) => {
      const track = ev.target as TextTrack | null;
      if (!track || !track.activeCues || track.activeCues.length === 0) {
        setHlsCueText('');
        return;
      }
      const texts: string[] = [];
      for (let i = 0; i < track.activeCues.length; i++) {
        const cue = track.activeCues[i] as VTTCue;
        if (cue?.text) texts.push(cue.text.replace(/<[^>]+>/g, '').trim());
      }
      setHlsCueText(texts.filter(Boolean).join(' '));
    };

    const bindTracks = () => {
      applyTracks();
      for (const track of Array.from(video.textTracks)) {
        track.removeEventListener('cuechange', onCueChange);
        track.addEventListener('cuechange', onCueChange);
      }
    };

    bindTracks();
    video.textTracks.addEventListener('addtrack', bindTracks);
    return () => {
      video.textTracks.removeEventListener('addtrack', bindTracks);
      for (const track of Array.from(video.textTracks)) {
        track.removeEventListener('cuechange', onCueChange);
      }
    };
  }, [kind, subLang, lernfeldOpen, hlsStatus, cinemaActive]);

  // =========================================================================
  // 3. UNIFIED CONTROL HANDLERS
  // =========================================================================
  const handleRewind5 = () => {
    if (kind === 'youtube') {
      const p = ytPlayerRef.current;
      if (p && ytReadyRef.current) {
        try {
          const cur = p.getCurrentTime();
          p.seekTo(Math.max(0, cur - 5), true);
        } catch {
          // ignore
        }
      }
    } else if (kind === 'hls') {
      const v = videoRef.current;
      if (v) {
        v.currentTime = Math.max(0, v.currentTime - 5);
      }
    }
  };

  const handleRestartFromZero = () => {
    if (kind === 'youtube') {
      const p = ytPlayerRef.current;
      if (p && ytReadyRef.current) {
        try {
          p.seekTo(0, true);
          p.playVideo();
        } catch {
          // ignore
        }
      }
      setResumedStartSec(0);
      if (mediaIdRef.current) {
        onRestartRef.current?.(mediaIdRef.current);
      }
    }
  };

  const handleSetSpeed = (targetRate: number) => {
    setSpeedNote(null);
    if (kind === 'youtube') {
      const p = ytPlayerRef.current;
      if (p && ytReadyRef.current) {
        try {
          const supported = p.getAvailablePlaybackRates?.() || [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
          let chosen = targetRate;
          if (!supported.includes(targetRate)) {
            // Snap to nearest supported YouTube rate
            chosen = supported.reduce((best, r) =>
              Math.abs(r - targetRate) < Math.abs(best - targetRate) ? r : best
            , supported[0] ?? 1);
            setSpeedNote(`YouTube: ${chosen}×`);
          }
          p.setPlaybackRate(chosen);
          setPlaybackRate(chosen);
        } catch {
          setPlaybackRate(targetRate);
        }
      } else {
        setPlaybackRate(targetRate);
      }
    } else if (kind === 'hls') {
      const v = videoRef.current;
      if (v) {
        v.playbackRate = targetRate;
        setPlaybackRate(targetRate);
      }
    }
  };

  const handleBackToLive = () => {
    const v = videoRef.current;
    if (!v) return;
    if (isPlutoDvr && channel?.streamUrl) plutoDvrDoneRef.current = channel.streamUrl;
    v.playbackRate = 1;
    setPlaybackRate(1);
    const hls = hlsRef.current;
    if (isPlutoDvr && v.seekable.length > 0) {
      const start = v.seekable.start(0);
      const end = v.seekable.end(v.seekable.length - 1);
      const target = Math.max(start, end - 5);
      if (target > v.currentTime || end - v.currentTime > 15) {
        v.currentTime = target;
      }
    } else if (hls && typeof hls.liveSyncPosition === 'number' && Number.isFinite(hls.liveSyncPosition)) {
      v.currentTime = hls.liveSyncPosition;
    } else if (v.seekable && v.seekable.length > 0) {
      v.currentTime = Math.max(0, v.seekable.end(v.seekable.length - 1) - 1);
    }
    setBehindLiveSec(0);
    v.play().catch(() => {});
  };

  const handleSystemPip = async () => {
    if (kind !== 'hls') {
      showPipNote('System-PiP geht bei Live-TV – für Filme nutze Mini / PiP');
      return;
    }
    const v = videoRef.current;
    if (!v) {
      showPipNote('System-PiP geht bei Live-TV – für Filme nutze Mini / PiP');
      return;
    }
    try {
      if (v.paused || v.readyState < 1) {
        await v.play().catch(() => {});
      }
      if (
        typeof v.webkitSetPresentationMode === 'function' &&
        (!v.webkitSupportsPresentationMode || v.webkitSupportsPresentationMode('picture-in-picture'))
      ) {
        const nextMode =
          v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
        v.webkitSetPresentationMode(nextMode);
        return;
      }
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture().catch(() => {});
        return;
      }
      if (typeof v.requestPictureInPicture === 'function') {
        await v.requestPictureInPicture();
        return;
      }
      showPipNote('System-PiP geht bei Live-TV – für Filme nutze Mini / PiP');
    } catch {
      showPipNote('System-PiP geht bei Live-TV – für Filme nutze Mini / PiP');
    }
  };

  const handleSelectSubLang = (lang: SubtitleLang) => {
    setSubLang(lang);
    if (lang !== 'off') {
      setLernfeldOpen(true);
    }
  };

  // Hint when a live channel carries no subtitle track
  useEffect(() => {
    if (kind !== 'hls' || subLang === 'off' || hlsStatus !== 'playing' || hlsHasTextTrack) return;
    const t1 = window.setTimeout(() => setSubHint('Dieser Sender sendet keine Untertitel-Spur'), 1500);
    const t2 = window.setTimeout(() => setSubHint(null), 4500);
    return () => { window.clearTimeout(t1); window.clearTimeout(t2); setSubHint(null); };
  }, [kind, subLang, hlsStatus, hlsHasTextTrack]);

  const cycleSubLang = () => {
    setSubLang((l) => (l === 'off' ? 'es' : l === 'es' ? 'de' : 'off'));
  };

  const isBehindLive = kind === 'hls' && (behindLiveSec > 4.5 || playbackRate !== 1);
  const canControlPlayback = kind === 'youtube' || kind === 'hls';

  // Build Lernfeld display lines
  const prevCue = activeCueIdx > 0 ? ytCues[activeCueIdx - 1]?.text : '';
  const currentCue = activeCueIdx >= 0 ? ytCues[activeCueIdx]?.text : '';
  const nextCue = activeCueIdx >= 0 && activeCueIdx + 1 < ytCues.length ? ytCues[activeCueIdx + 1]?.text : '';

  const miniStyle: React.CSSProperties | undefined = isMini && miniPos
    ? { left: `${miniPos.x}px`, top: `${miniPos.y}px` }
    : undefined;

  const playerWrapEl = (
      <div
        ref={miniWrapRef}
        className={`kfPlayerWrap ${isMini ? 'kfPlayerWrap--mini' : ''} ${cinemaActive ? 'kfPlayerWrap--cinema' : ''}`}
        style={miniStyle}
      >
        {isMini && (
          <div
            ref={miniBarRef}
            className="kfMiniBar"
            onPointerDown={onDragPointerDown}
            onPointerMove={onDragPointerMove}
            onPointerUp={onDragPointerUp}
            onPointerCancel={onDragPointerUp}
            title="Ziehen zum Verschieben"
          >
            <span className="kfMiniBar__grip" aria-hidden="true">⋮⋮ Ziehen</span>
            <span className="kfMiniBar__title">{title}</span>
            <button
              type="button"
              className="kfMiniBar__btn kfMiniBar__btn--expand"
              onClick={handleExpandMini}
              aria-label="Vergrößern"
              title="Groß anzeigen"
            >
              ⤢ Groß
            </button>
            <button
              type="button"
              className="kfMiniBar__btn kfMiniBar__btn--close"
              onClick={handleCloseMini}
              aria-label="Mini-Player schließen"
              title="Schließen"
            >
              ✕
            </button>
          </div>
        )}

        <div className="kfPlayerStage">
          {isPlutoDvr && !isMini && !paused && hlsStatus !== 'error' && (
            <PlutoLivePill videoRef={videoRef} onJump={handleBackToLive} />
          )}
          {subLang !== 'off' && !isMini && (
            (kind === 'youtube' && currentCue) || (kind === 'hls' && (cinemaActive || lernfeldOpen) && hlsCueText)
          ) && (
            <div className="kfSubtitleOverlay" aria-live="polite">
              <span>{kind === 'youtube' ? currentCue : hlsCueText}</span>
            </div>
          )}
          {subHint && <div className="kfSubHint" role="status">{subHint}</div>}
          {cinemaActive && (
            <div className="kfCinemaPill" role="toolbar" aria-label="Kino-Steuerung">
              <button type="button" onClick={cycleSubLang}>UT: {subLang === 'off' ? 'Aus' : subLang.toUpperCase()}</button>
              <button type="button" onClick={handleRewind5}>↺ -5s</button>
              <button type="button" onClick={() => setCinemaDismissed(true)} title="Zur Liste">✕ Liste</button>
            </div>
          )}
          {kind === 'youtube' && (
            <div ref={ytHostRef} className="kfPlayerStage__ytHost" />
          )}

          {kind === 'hls' && (
            <>
              <video
                ref={videoRef}
                crossOrigin={mirrorWanted ? 'anonymous' : undefined}
                className="kfPlayerStage__video"
                controls={false}
                playsInline
                autoPlay
                preload="auto"
                webkit-playsinline="true"
                x-webkit-airplay="allow"
              />
              {kind === 'hls' && (
                <AdCoverOverlay
                  videoRef={videoRef as unknown as { current: HTMLVideoElement | null }}
                  channel={channel}
                  mirrorFailed={mirrorFailedFor === (channel?.id || '')}
                  onMirrorProblem={() => setMirrorFailedFor(channel?.id || '')}
                />
              )}
              {!isMini && (
                <TapControls
                  videoRef={videoRef}
                  live={!isPlutoDvr}
                  adCover={Boolean(adLayout)}
                  adMode={adPrefs.mode}
                  adZoom={adPrefs.zoom}
                />
              )}
              {(hlsStatus === 'loading' || hlsBuffering) && hlsStatus !== 'error' && !paused && (
                <div className="kfPlayerStage__loadingBadge" aria-live="polite">
                  <span className="kfPlayerStage__loadingDot" />
                  <span>Verbinde…</span>
                </div>
              )}
              {hlsStatus === 'error' && channel && (
                <div className="livePlayerCard__overlay livePlayerCard__overlay--error">
                  <p>{hlsErrorMsg}</p>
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
            </>
          )}

          {kind === 'iframe' && embedUrl && (
            <iframe
              src={embedUrl}
              title={title}
              className="kfPlayerStage__iframe"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
            />
          )}
        </div>
      </div>
  );

  return (
    <div className="kfMiniHost">
      {/* Placeholder when popped out into floating mini-player */}
      {isMini && (
        <div className="kfMiniPlaceholder">
          <div className="kfMiniPlaceholder__info">
            <span className="kfMiniPlaceholder__dot" aria-hidden="true" />
            <span>Läuft im Mini-Player: <strong>{title}</strong></span>
          </div>
          <button type="button" className="kfMiniPlaceholder__btn" onClick={handleExpandMini}>
            ⤢ Zurück ins große Bild
          </button>
        </div>
      )}

      {/* Render floating Mini-Player via portal to document.body so no sticky/overflow ancestor traps it on iOS */}
      {isMini && typeof document !== 'undefined'
        ? createPortal(playerWrapEl, document.body)
        : playerWrapEl}

      {/* Unified iOS Media Control Bar (inline OR iOS Bottom-Sheet modal) */}
      {!isMini && controlsVisible && (() => {
        const controlBarEl = (
          <>
            <div className="kfControlBar" role="toolbar" aria-label="Player-Steuerung">
              <div className="kfControlBar__row">
                {canControlPlayback && (
                  <button
                    type="button"
                    className="kfCtrlBtn kfCtrlBtn--rewind"
                    onClick={handleRewind5}
                    title="5 Sekunden zurückspulen"
                  >
                    ↺ -5s
                  </button>
                )}

                {kind === 'youtube' && resumedStartSec >= 10 && (
                  <button
                    type="button"
                    className="kfCtrlBtn kfCtrlBtn--restart"
                    onClick={handleRestartFromZero}
                    title="Von 0:00 neu starten"
                  >
                    ↺ Von vorn
                  </button>
                )}

                {kind === 'hls' && (
                  <button
                    type="button"
                    className={`kfLivePill ${isBehindLive ? 'kfLivePill--behind' : 'kfLivePill--live'}`}
                    onClick={isBehindLive ? handleBackToLive : undefined}
                    title={isBehindLive ? 'Zurück zum aktuellen Live-Punkt (1×)' : 'Du bist live'}
                  >
                    {isBehindLive
                      ? `↺ Zurück zu Live${behindLiveSec > 5 ? ` (-${Math.round(behindLiveSec)}s)` : ''}`
                      : '● Live'}
                  </button>
                )}

                {canControlPlayback && (
                  <div className="kfSpeedGroup" aria-label="Wiedergabegeschwindigkeit">
                    <label className="kfSpeedSelectWrap">
                      <span className="kfSpeedLabel">Tempo</span>
                      <select
                        className="kfSpeedSelect"
                        value={playbackRate}
                        onChange={(e) => handleSetSpeed(Number(e.target.value))}
                        aria-label="Geschwindigkeit wählen"
                      >
                        {SPEED_OPTIONS.map((r) => (
                          <option key={r} value={r}>
                            {formatRate(r)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {speedNote && <span className="kfSpeedNote">{speedNote}</span>}
                  </div>
                )}

                <div className="kfPipGroup">
                  <button
                    type="button"
                    className="kfCtrlBtn kfCtrlBtn--pip"
                    onClick={() => {
                      toggleMini();
                      if (controlsAsSheet) onCloseControls?.();
                    }}
                    title="Als verschiebbares Bild-im-Bild schweben lassen"
                  >
                    🪟 Mini / PiP
                  </button>

                  {canControlPlayback && (
                    <button
                      type="button"
                      className="kfCtrlBtn kfCtrlBtn--syspip"
                      onClick={handleSystemPip}
                      title="System Bild-im-Bild (iPhone / Browser)"
                    >
                      📺 System-PiP
                    </button>
                  )}
                </div>
              </div>
              {pipNote && (
                <div className="kfPipNote" role="status">
                  ℹ️ {pipNote}
                </div>
              )}

              {canControlPlayback && (
                <div className="kfControlBar__row kfControlBar__row--subs">
                  <div className="kfSubPills" role="group" aria-label="Untertitel">
                    <span className="kfSubPills__label">UT:</span>
                    {(['off', 'es', 'de'] as SubtitleLang[]).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        className={`kfSubPill ${subLang === lang ? 'kfSubPill--active' : ''}`}
                        onClick={() => handleSelectSubLang(lang)}
                      >
                        {lang === 'off' ? 'Aus' : lang.toUpperCase()}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    className={`kfCtrlBtn ${lernfeldOpen ? 'kfCtrlBtn--active' : ''}`}
                    onClick={() => setLernfeldOpen((v) => !v)}
                  >
                    📖 Lernfeld {lernfeldOpen ? 'aus' : 'an'}
                  </button>
                </div>
              )}
            </div>

            {extraControls && (
              <div className="kfSheetExtraControls">{extraControls}</div>
            )}

            {lernfeldOpen && canControlPlayback && (
              <section className="kfLernfeld" aria-label="Untertitel-Lernfeld">
                <div className="kfLernfeld__header">
                  <div className="kfLernfeld__badgeGroup">
                    <span className="kfLernfeld__badge">
                      {subLang === 'off' ? 'LERNFELD' : subLang.toUpperCase()}
                    </span>
                    <span className="kfLernfeld__title">Untertitel-Lernfeld</span>
                  </div>
                  <div className="kfLernfeld__quick">
                    <button type="button" className="kfQuickBtn" onClick={handleRewind5}>
                      ↺ -5s
                    </button>
                    {[0.75, 0.85, 1].map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`kfQuickBtn ${Math.abs(playbackRate - r) < 0.03 ? 'kfQuickBtn--active' : ''}`}
                        onClick={() => handleSetSpeed(r)}
                      >
                        {formatRate(r)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="kfLernfeld__body">
                  {subLang === 'off' ? (
                    <p className="kfLernfeld__hint">
                      Wähle oben <strong>ES</strong> oder <strong>DE</strong>, um Untertitel im Lernfeld mitzulesen.
                    </p>
                  ) : kind === 'youtube' ? (
                    ytCuesStatus === 'loading' ? (
                      <p className="kfLernfeld__hint">⏳ Lade {subLang.toUpperCase()}-Untertitel…</p>
                    ) : ytCuesStatus === 'ready' && ytCues.length > 0 ? (
                      <div className="kfLernfeld__lines">
                        {prevCue && <p className="kfLernfeld__line kfLernfeld__line--muted">{prevCue}</p>}
                        <p className="kfLernfeld__line kfLernfeld__line--current">
                          {currentCue || '▶ Video starten, um Untertitel live mitzulesen…'}
                        </p>
                        {nextCue && <p className="kfLernfeld__line kfLernfeld__line--muted">{nextCue}</p>}
                      </div>
                    ) : (
                      <p className="kfLernfeld__hint">
                        YouTube-Untertitel ({subLang.toUpperCase()}) direkt im Video aktiv — dieser Stream liefert keinen separaten Text-Feed für das Lernfeld.
                      </p>
                    )
                  ) : hlsHasTextTrack ? (
                    <p className="kfLernfeld__line kfLernfeld__line--current">
                      {hlsCueText || `Warte auf nächste ${subLang.toUpperCase()}-Untertitelzeile im Live-Stream…`}
                    </p>
                  ) : (
                    <p className="kfLernfeld__hint">
                      Dieser Live-Stream sendet aktuell keine separaten {subLang.toUpperCase()}-WebVTT-Untertitel. Du kannst trotzdem mit 0.75× / 0.85× und ↺ -5s im Timeshift mithören.
                    </p>
                  )}
                </div>
              </section>
            )}
          </>
        );

        if (controlsAsSheet && typeof document !== 'undefined') {
          return createPortal(
            <div
              className="kfSheetBackdrop"
              role="dialog"
              aria-modal="true"
              aria-label="Player-Steuerung"
              onClick={() => onCloseControls?.()}
            >
              <div className="kfSheet" onClick={(e) => e.stopPropagation()}>
                <div className="kfSheet__handle" aria-hidden="true" />
                <div className="kfSheet__header">
                  <div className="kfSheet__titleWrap">
                    <span className="kfSheet__eyebrow">Steuerung</span>
                    <h3 className="kfSheet__title">{title}</h3>
                  </div>
                  <button
                    type="button"
                    className="kfSheet__close"
                    onClick={() => onCloseControls?.()}
                    aria-label="Steuerung schließen"
                  >
                    ✕
                  </button>
                </div>
                <div className="kfSheet__body">{controlBarEl}</div>
              </div>
            </div>,
            document.body
          );
        }

        return controlBarEl;
      })()}
    </div>
  );
}
