"use client";
import type { ChartSpec } from "@refinery/contracts";
import { type KeyboardEvent, type PointerEvent, useId, useState, useRef, useLayoutEffect } from "react";
import { day, niceTicks, show } from "./format";

const H = 262, PAD = { top: 16, right: 60, bottom: 26, left: 44 };

/** One or more series over time, with one y axis. Every point can be reached by pointer, by keyboard and as a table. */
export function LineChart({ chart, goal, height = H }: { chart: ChartSpec; goal?: number; height?: number }) {
  const [width, setWidth] = useState(640), [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false);
  const box = useRef<HTMLDivElement>(null), id = useId();
  useLayoutEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) => setWidth(Math.max(260, e!.contentRect.width)));
    o.observe(box.current); return () => o.disconnect();
  }, [table]);

  const series = chart.series[0]!, times = chart.x.map((x) => Date.parse(x)), n = times.length;
  const present = series.values.filter((v): v is number => v !== null);
  const ticks = niceTicks(Math.min(...present, goal ?? Infinity), Math.max(...present, goal ?? -Infinity), chart.unit === "percent" ? [0, 100] : [0, Infinity]);
  const [lo, hi] = [ticks[0]!, ticks.at(-1)!], [t0, t1] = [times[0]!, times[n - 1]!];
  const right = width - PAD.right, bottom = height - PAD.bottom;
  const px = (t: number) => PAD.left + ((t - t0) / (t1 - t0 || 1)) * (right - PAD.left), py = (v: number) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - PAD.top);
  let pen = "M"; const d = series.values.map((v, i) => { if (v === null) { pen = "M"; return ""; } const s = `${pen}${px(times[i]!).toFixed(1)},${py(v).toFixed(1)}`; pen = "L"; return s; }).join("");
  const last = series.values.findLastIndex((v) => v !== null), focus = at ?? null;

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left; let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(px(times[i]!) - x) < Math.abs(px(times[best]!) - x)) best = i;
    setAt(best);
  };
  const key = (e: KeyboardEvent) => {
    const to = { ArrowLeft: Math.max(0, (at ?? n) - 1), ArrowRight: Math.min(n - 1, (at ?? -1) + 1), Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); setAt(to); } else if (e.key === "Escape") setAt(null);
  };
  const labels = [...new Set([0, 1, 2, 3].map((i) => t0 + ((t1 - t0) * i) / 3))];

  return (
    <figure className="chart" aria-labelledby={id}>
      <figcaption>
        <div><h3 id={id}>{chart.title}</h3>{chart.subtitle && <p className="caption">{chart.subtitle}</p>}</div>
        <button type="button" className="quiet" onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</button>
      </figcaption>
      {table ? (
        <div className="chart-table" tabIndex={0}><table><thead><tr><th>Date</th><th className="num">{series.name}</th></tr></thead>
          <tbody>{chart.x.map((x, i) => <tr key={x}><td>{day(times[i]!)}</td><td className="num">{show(series.values[i] ?? null, chart.unit)}</td></tr>).reverse()}</tbody></table></div>
      ) : (
        <div ref={box} className="plot">
          <svg width={width} height={height} role="application" tabIndex={0} aria-roledescription="line chart" aria-label={`${chart.title}, latest ${show(series.values[last] ?? null, chart.unit)}. Use the arrow keys to read each point.`}
            onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
            {ticks.map((t) => <g key={t}><line x1={PAD.left} x2={right} y1={py(t)} y2={py(t)} className="grid" /><text x={PAD.left - 8} y={py(t) + 4} textAnchor="end">{show(t, chart.unit, ticks)}</text></g>)}
            {labels.map((t, i) => <text key={t} x={px(t)} y={height - 6} textAnchor={i === 0 ? "start" : i === labels.length - 1 ? "end" : "middle"}>{day(t)}</text>)}
            {goal !== undefined && <g><line x1={PAD.left} x2={right} y1={py(goal)} y2={py(goal)} className="goal" /><text x={right + 6} y={py(goal) + 4}>Goal {show(goal, chart.unit, [goal, goal + 1])}</text></g>}
            {chart.annotations.map((a) => <line key={a.x + a.label} x1={px(Date.parse(a.x))} x2={px(Date.parse(a.x))} y1={bottom} y2={bottom + 6} className="run-tick"><title>{a.label}</title></line>)}
            <path d={d} className="series" />
            {last >= 0 && <><circle cx={px(times[last]!)} cy={py(series.values[last]!)} r={4} className="dot" />
              {(goal === undefined || Math.abs(py(goal) - py(series.values[last]!)) > 14) && <text x={right + 6} y={py(series.values[last]!) + 4} className="strong">{show(series.values[last]!, chart.unit)}</text>}</>}
            {focus !== null && <line x1={px(times[focus]!)} x2={px(times[focus]!)} y1={PAD.top} y2={bottom} className="cross" />}
            {focus !== null && series.values[focus] != null && <circle cx={px(times[focus]!)} cy={py(series.values[focus]!)} r={5} className="dot" />}
          </svg>
          {focus !== null && <div className="tip" role="status" style={{ left: Math.min(Math.max(px(times[focus]!), 70), width - 70) }}><strong>{show(series.values[focus] ?? null, chart.unit)}</strong><span>{day(times[focus]!)}</span></div>}
        </div>
      )}
    </figure>
  );
}
