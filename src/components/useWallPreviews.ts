import { useEffect, useState } from 'react';

export function wallPreviewLimit(): number {
  if (typeof window === "undefined") return 5;
  const ua = navigator.userAgent;
  if (/iPhone|iPod/i.test(ua) || window.innerWidth < 700) return 4;
  const tablet =
    /iPad|iPhone|iPod|Android/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return tablet ? 8 : 12;
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/** One observer for the whole wall. Only the top visible tiles may play. */
export default function useWallPreviews(
  root: HTMLDivElement | null,
  itemsKey: string,
  unlimited = false
): Set<string> {
  const [active, setActive] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!root) return;
    const elements = [...root.querySelectorAll<HTMLElement>('[data-wall-id]')];
    const index = new Map<Element, number>();
    elements.forEach((el, i) => index.set(el, i));
    const visible = new Map<Element, number>();
    let timer: number | null = null;
    let limit = unlimited ? Infinity : wallPreviewLimit();

    const update = (next: Set<string>) => {
      setActive((prev) => (sameSet(prev, next) ? prev : next));
    };

    const select = () => {
      timer = null;
      // At the end of the list the user cannot scroll the last rows to the top.
      const atBottom =
        !unlimited &&
        root.scrollTop > 0 &&
        root.scrollHeight - root.clientHeight - root.scrollTop <= 8;
      const candidates = [...visible.entries()].sort((a, b) => {
        // Prefer substantially visible tiles over a thin sliver at the edge.
        const aFull = a[1] >= 0.5 ? 0 : 1;
        const bFull = b[1] >= 0.5 ? 0 : 1;
        if (aFull !== bFull) return aFull - bFull;
        const diff = (index.get(a[0]) ?? 0) - (index.get(b[0]) ?? 0);
        return atBottom ? -diff : diff;
      });
      const next = new Set<string>();
      for (const [el] of candidates) {
        if (next.size >= limit) break;
        const id = (el as HTMLElement).dataset.wallId;
        if (id !== undefined) next.add(id);
      }
      update(next);
    };

    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(select, 200);
    };

    const prune = () => {
      const ids = new Set<string>();
      for (const el of visible.keys()) {
        const id = (el as HTMLElement).dataset.wallId;
        if (id !== undefined) ids.add(id);
      }
      setActive((prev) => {
        const kept = [...prev].filter((id) => ids.has(id)).slice(0, limit);
        if (kept.length === prev.size) return prev;
        return new Set(kept);
      });
    };

    setActive(new Set());

    if (typeof IntersectionObserver === 'undefined') {
      elements.slice(0, Number.isFinite(limit) ? limit : elements.length).forEach((el) => visible.set(el, 1));
      select();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > 0) {
            visible.set(entry.target, entry.intersectionRatio);
          } else {
            visible.delete(entry.target);
          }
        }
        prune();
        schedule();
      },
      { root, rootMargin: '0px', threshold: [0, 0.5] }
    );
    elements.forEach((el) => observer.observe(el));

    const onScroll = () => schedule();
    const onResize = () => {
      limit = unlimited ? Infinity : wallPreviewLimit();
      prune();
      schedule();
    };
    root.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);

    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
      root.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [root, itemsKey, unlimited]);

  return active;
}
