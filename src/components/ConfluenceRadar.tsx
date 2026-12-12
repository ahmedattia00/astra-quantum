import type { Lang, QuantFactorScore } from '../types/market';
import { tDict } from '../lib/i18n';

interface ConfluenceRadarProps {
  factors: QuantFactorScore[];
  conviction: number;
  lang: Lang;
}

export function ConfluenceRadar({ factors, conviction, lang }: ConfluenceRadarProps) {
  const t = tDict(lang);
  const size = 240;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 82;
  const rings = [25, 50, 75, 100];

  const labelMap: Record<QuantFactorScore['id'], string> = {
    trend: t.trend,
    momentum: t.momentum,
    orderflow: t.orderflow,
    volatility: t.volatility,
    cycle: t.cycle,
    structure: t.structureAxis,
  };

  const getPoint = (index: number, pct: number) => {
    const angle = (Math.PI * 2 * index) / factors.length - Math.PI / 2;
    const r = (pct / 100) * maxR;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const dataPolygon = factors
    .map((f, i) => {
      const p = getPoint(i, f.score);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between pb-3 border-b border-slate-800/80">
        <h3 className="text-sm font-semibold text-slate-100">{t.radarTitle}</h3>
        <span className="font-mono-num text-xs text-cyan-400">{conviction}%</span>
      </div>

      <div className="flex justify-center py-3">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="w-full max-w-[232px] h-auto overflow-visible"
          role="img"
          aria-label={t.radarTitle}
        >
          {/* Concentric calibration polygons */}
          {rings.map((ring) => {
            const pts = factors
              .map((_, i) => {
                const p = getPoint(i, ring);
                return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
              })
              .join(' ');
            return (
              <polygon
                key={ring}
                points={pts}
                fill="none"
                stroke={ring === 100 ? '#334155' : '#1E293B'}
                strokeWidth={ring === 100 ? 1 : 0.75}
              />
            );
          })}

          {/* Radial axes */}
          {factors.map((f, i) => {
            const p = getPoint(i, 100);
            const lp = getPoint(i, 126);
            return (
              <g key={f.id}>
                <line
                  x1={cx}
                  y1={cy}
                  x2={p.x}
                  y2={p.y}
                  stroke="#1E293B"
                  strokeWidth={0.75}
                />
                <text
                  x={lp.x}
                  y={lp.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="fill-slate-400 text-[9px] font-medium"
                >
                  {labelMap[f.id]}
                </text>
              </g>
            );
          })}

          {/* Calibrated data polygon */}
          <polygon
            points={dataPolygon}
            fill="rgba(6, 182, 212, 0.16)"
            stroke="#06B6D4"
            strokeWidth={1.75}
          />

          {/* Data vertices */}
          {factors.map((f, i) => {
            const p = getPoint(i, f.score);
            return (
              <circle
                key={f.id}
                cx={p.x}
                cy={p.y}
                r={3}
                fill={f.bias >= 0 ? '#10B981' : '#EF4444'}
                stroke="#07090E"
                strokeWidth={1.2}
              />
            );
          })}
        </svg>
      </div>

      {/* Factor telemetry list */}
      <div className="divide-y divide-slate-800/60 border-t border-slate-800/80">
        {factors.map((f) => {
          const isPos = f.bias >= 0;
          return (
            <div key={f.id} className="flex items-center justify-between gap-2 py-2 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-slate-200">{labelMap[f.id]}</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {lang === 'ar' ? f.detailAr : f.detailEn}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 font-mono-num">
                <span className={isPos ? 'text-emerald-400' : 'text-rose-400'}>
                  {isPos ? '+' : ''}
                  {f.bias}
                </span>
                <span className="text-slate-500">/</span>
                <span className="text-slate-200 w-7 text-end">{f.score}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
