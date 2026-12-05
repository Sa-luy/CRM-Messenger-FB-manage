import { useState } from 'react';
import { niceMax, useWidth } from './useWidth';

export interface Series { key: string; label: string; color: string }

/** Multi-series line chart, one y-axis, crosshair tooltip listing every series at that x. */
export function LineChart({ data, series, height = 260 }: { data: Record<string, any>[]; series: Series[]; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 36, r: 12, t: 12, b: 28 };
  const iw = w - pad.l - pad.r, ih = height - pad.t - pad.b;
  const max = niceMax(Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0))));
  const x = (i: number) => pad.l + (data.length <= 1 ? iw / 2 : (i * iw) / (data.length - 1));
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * max));
  const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(iw / 56))));

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const r = (e.currentTarget as SVGRectElement).getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (data.length - 1));
    setHover(Math.min(data.length - 1, Math.max(0, i)));
  }

  return (
    <div className="viz" ref={ref}>
      <div className="viz-legend">
        {series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}
      </div>
      <svg width={w} height={height} role="img" aria-label={series.map((s) => s.label).join(', ')}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} className="viz-grid" />
            <text x={pad.l - 6} y={y(t) + 4} className="viz-tick" textAnchor="end">{t}</text>
          </g>
        ))}
        {data.map((d, i) => (i % every === 0 || (i === data.length - 1 && (data.length - 1) % every >= every * 0.6)) && (
          <text key={i} x={x(i)} y={height - 8} className="viz-tick" textAnchor="middle">{d.label}</text>
        ))}
        {series.map((s) => (
          <polyline key={s.key} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"
            points={data.map((d, i) => `${x(i)},${y(Number(d[s.key]) || 0)}`).join(' ')} />
        ))}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} className="viz-cross" />
            {series.map((s) => <circle key={s.key} cx={x(hover)} cy={y(Number(data[hover][s.key]) || 0)} r={4.5} fill={s.color} stroke="#fff" strokeWidth={2} />)}
          </g>
        )}
        <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
      </svg>
      {hover !== null && (
        <div className="viz-tip" style={{ left: Math.min(Math.max(x(hover) - 70, 0), w - 150), top: pad.t }}>
          <b>{data[hover].label}</b>
          {series.map((s) => <div key={s.key}><i style={{ background: s.color }} /><strong>{data[hover][s.key] ?? 0}</strong> {s.label}</div>)}
        </div>
      )}
    </div>
  );
}
