import { useEffect, useState } from 'react';

/**
 * v24: Zustand des Hauptplayers, damit Kachel-Vorschauen ihm nie Bandbreite wegnehmen.
 * Vorschauen starten erst, wenn der Hauptplayer laeuft, und pausieren, solange er puffert.
 */
type MainState = { mounted: boolean; playing: boolean; buffering: boolean };

let state: MainState = { mounted: false, playing: false, buffering: false };
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export function setMainPlayerMounted(mounted: boolean): void {
  state = mounted ? { ...state, mounted: true } : { mounted: false, playing: false, buffering: false };
  emit();
}

export function setMainPlayerPlaying(playing: boolean): void {
  if (state.playing === playing) return;
  state = { ...state, playing };
  emit();
}

export function setMainPlayerBuffering(buffering: boolean): void {
  if (state.buffering === buffering) return;
  state = { ...state, buffering };
  emit();
}

export function previewsAllowedNow(): boolean {
  if (!state.mounted) return true;
  return state.playing && !state.buffering;
}

export function usePreviewsAllowed(): boolean {
  const [allowed, setAllowed] = useState<boolean>(() => previewsAllowedNow());
  useEffect(() => {
    let timer: number | null = null;
    const update = () => {
      const next = previewsAllowedNow();
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (next) {
        // Kurz warten, damit kurzes Nachpuffern nicht staendig Vorschauen neu startet
        timer = window.setTimeout(() => {
          timer = null;
          setAllowed(previewsAllowedNow());
        }, 800);
      } else {
        setAllowed(false);
      }
    };
    listeners.add(update);
    update();
    // Sicherheitsnetz: falls der Hauptplayer nie startet, Vorschauen nach 25 s trotzdem erlauben
    const safety = window.setTimeout(() => {
      if (!state.playing) {
        state = { ...state, mounted: false };
        emit();
      }
    }, 25000);
    return () => {
      listeners.delete(update);
      if (timer !== null) window.clearTimeout(timer);
      window.clearTimeout(safety);
    };
  }, []);
  return allowed;
}
