import { useEffect, useRef, useState } from 'react';

/** Width of a container, kept current with ResizeObserver (charts draw in real pixels, no stretched text). */
export function useWidth<T extends HTMLElement>(initial = 600) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Validated categorical order (dataviz reference palette, light mode). Assigned by series, never cycled. */
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600'];

/** Axis max that splits into 4 equal, round integer steps (0, s, 2s, 3s, 4s). */
export function niceMax(v: number) {
  const raw = Math.max(1, Math.ceil(v / 4));
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((x) => x >= raw)!;
  return step * 4;
}
