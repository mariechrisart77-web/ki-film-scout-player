import { useLayoutEffect } from 'react';

/**
 * v23 Dual-View: Solange die Kachelwand offen ist, bleibt der Hauptplayer
 * oben sichtbar (scharf, mit Ton). Die Wand beginnt direkt unter dem Player.
 */
export default function useDualWall(active: boolean, playerSelector: string): void {
  useLayoutEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const body = document.body;
    body.classList.add('kfDualWall');
    let raf = 0;

    const measure = () => {
      raf = 0;
      const candidates = [...document.querySelectorAll<HTMLElement>(playerSelector)].filter(
        (el) => el.getClientRects().length > 0 && !el.closest('.kfTabHiddenForMini')
      );
      const player = candidates[0];
      body.classList.toggle('kfDualWall--noPlayer', !player);
      let top = 0;
      if (player) {
        const rect = player.getBoundingClientRect();
        top = Math.max(0, Math.round(rect.bottom + 2));
      }
      // Nie mehr als ~62% des Bildschirms fuer den Player reservieren
      top = Math.min(top, Math.round(window.innerHeight * 0.62));
      body.style.setProperty('--kf-dual-top', top + 'px');
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(measure);
    };

    measure();
    const t1 = window.setTimeout(measure, 120);
    const t2 = window.setTimeout(measure, 600);
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    window.addEventListener('scroll', schedule, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    document.querySelectorAll<HTMLElement>(playerSelector).forEach((el) => ro?.observe(el));

    return () => {
      body.classList.remove('kfDualWall', 'kfDualWall--noPlayer');
      body.style.removeProperty('--kf-dual-top');
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
      window.removeEventListener('scroll', schedule);
      ro?.disconnect();
    };
  }, [active, playerSelector]);
}
