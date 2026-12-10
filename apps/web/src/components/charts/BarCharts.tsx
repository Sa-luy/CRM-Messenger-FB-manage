import { useState } from 'react';
import { niceMax, useWidth } from './useWidth';

/** Horizontal bars, one series (one color), value printed at the bar end. */
export function HBarList({ rows, color = '#257de0', unit = '' }: { rows: { label: string; value: number; dot?: string }[]; color?: string; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <div className="muted small pad">Chưa có dữ liệu</div>;
  return (
    <div className="hbars">
      {rows.map((r) => (
        <div className="hbar" key={r.label} title={`${r.label}: ${r.value}${unit}`}>
          <span className="hbar-label">{r.dot && <i style={{ background: r.dot }} />}{r.label}</span>
          <span className="hbar-track"><span style={{ width: `${(r.value / max) * 100}%`, background: color }} /></span>
          <b className="hbar-v">{r.value}{unit}</b>
        </div>
      ))}
    </div>
  );
}

/** Vertical columns, one series; hover shows the value. */
export function ColumnChart({ data, color = '#257de0', height = 240, label }: { data: { label: string; value: number }[]; color?: string; height?: number; label: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 36, r: 8, t: 10, b: 26 };
  const iw = w - pad.l - pad.r, ih = height - pad.t - pad.b;
  const max = niceMax(Math.max(1, ...data.map((d) => d.value)));
  const slot = iw / Math.max(1, data.length);
  const bw = Math.max(3, Math.min(48, slot - 2));
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(iw / 48))));
  return (
    <div className="viz" ref={ref}>
      <svg width={w} height={height} role="img" aria-label={label}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * max)).map((t) => (
          <g key={t}><line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} className="viz-grid" /><text x={pad.l - 6} y={y(t) + 4} className="viz-tick" textAnchor="end">{t}</text></g>
        ))}
        {data.map((d, i) => {
          const cx = pad.l + slot * i + slot / 2, h = Math.max(d.value ? 2 : 0, ih - (y(d.value) - pad.t));
          return (
            <g key={i} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill="transparent" />
              <path d={`M${cx - bw / 2},${pad.t + ih} v${-Math.max(0, h - 4)} q0,-4 4,-4 h${bw - 8} q4,0 4,4 v${Math.max(0, h - 4)} z`}
                fill={color} opacity={hover === null || hover === i ? 1 : 0.55} style={{ display: h ? undefined : 'none' }} />
              {(i % every === 0 || (i === data.length - 1 && (data.length - 1) % every >= every * 0.6)) && <text x={cx} y={height - 8} className="viz-tick" textAnchor="middle">{d.label}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="viz-tip" style={{ left: Math.min(Math.max(pad.l + slot * hover + slot / 2 - 60, 0), w - 130), top: 0 }}>
          <b>{data[hover].label}</b><div><strong>{data[hover].value}</strong> {label}</div>
        </div>
      )}
    </div>
  );
}

/** One whole split into parts: a 100% segmented bar + legend rows with count and %. */
export function SplitBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div className="split">
      <div className="split-bar">
        {total === 0 ? <span style={{ flex: 1, background: 'var(--line-soft)' }} /> :
          parts.filter((p) => p.value).map((p) => <span key={p.label} title={`${p.label}: ${p.value}`} style={{ flex: p.value, background: p.color }} />)}
      </div>
      <div className="split-legend">
        {parts.map((p) => (
          <div key={p.label}><i style={{ background: p.color }} /><span>{p.label}</span><b>{p.value}</b><em>{total ? Math.round((p.value / total) * 100) : 0}%</em></div>
        ))}
      </div>
    </div>
  );
}
