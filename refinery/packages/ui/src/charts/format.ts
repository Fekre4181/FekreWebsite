import type { ChartSpec } from "@refinery/contracts";
const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const day = (t: number) => dates.format(t);
export function show(v: number | null, unit: ChartSpec["unit"], ticks?: number[]): string {
  if (v === null) return "No data";
  const step = ticks && ticks.length > 1 ? Math.abs(ticks[1]! - ticks[0]!) : 0, digits = ticks ? (step < 1 ? 1 : 0) : unit === "percent" ? (v === 100 || v === 0 ? 0 : 1) : 0;
  const n = v.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return unit === "percent" ? `${n}%` : unit === "usd" ? `$${n}` : unit === "days" ? `${n} d` : n;
}
/** Four or five round numbers that cover the data and stay inside what is possible. */
export function niceTicks(min: number, max: number, [floor, ceil]: [number, number]): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  const pad = (max - min) * 0.15 || Math.max(1, Math.abs(max) * 0.05);
  const lo = Math.max(floor, min - pad), hi = Math.min(ceil, max + pad), raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let t = Math.floor(lo / step + 1e-9) * step; ; t += step) { out.push(Number(t.toFixed(6))); if (t >= hi - 1e-9 || out.length > 12) break; }
  return out;
}
