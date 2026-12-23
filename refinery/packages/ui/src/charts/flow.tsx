export interface FlowCounts { checked: number; found: number; proposed: number; approved: number; applied: number; verified: number; rejected: number; undone: number }
const STAGES = [["checked", "Checked"], ["found", "Problems found"], ["proposed", "Fix proposed"], ["approved", "Approved"], ["applied", "Applied"], ["verified", "Verified"]] as const;

/** BUILD.md 9.6. Band height follows the count from "found" on. "Checked" is far larger, so it is cut off and says so. */
export function Flow({ counts, live }: { counts: FlowCounts; live?: boolean }) {
  const top = Math.max(counts.found, 1), h = (n: number) => (n === 0 ? 0 : Math.max(2, (n / top) * 64)), W = 100;
  const bars = STAGES.map(([k]) => (k === "checked" ? 64 : h(counts[k])));
  const aside = [counts.found - counts.proposed > 0 && `${(counts.found - counts.proposed).toLocaleString("en-GB")} need a person's knowledge`, counts.rejected > 0 && `${counts.rejected.toLocaleString("en-GB")} rejected`, counts.undone > 0 && `${counts.undone.toLocaleString("en-GB")} undone`].filter(Boolean);
  return (
    <figure className={`flow${live ? " live" : ""}`} aria-label={STAGES.map(([k, l]) => `${l} ${counts[k]}`).join(", ")}>
      <svg viewBox={`0 0 ${W * STAGES.length} 64`} preserveAspectRatio="none" aria-hidden="true">
        {bars.map((b, i) => { const next = bars[i + 1] ?? b, y = (v: number) => 32 - v / 2, x = i * W, k = STAGES[i]![0];
          return b === 0 ? null : <g key={k} className={`f${i}`}><rect x={x} y={y(b)} width={W * 0.62} height={b} />
            {i < bars.length - 1 && next > 0 && <path className="join" d={`M${x + W * 0.62},${y(b)}C${x + W * 0.8},${y(b)} ${x + W * 0.8},${y(next)} ${x + W},${y(next)}L${x + W},${y(next) + next}C${x + W * 0.8},${y(next) + next} ${x + W * 0.8},${y(b) + b} ${x + W * 0.62},${y(b) + b}Z`} />}</g>; })}
        {counts.checked > counts.found && <path className="cut" d="M66,-2 L74,20 L66,42 L74,66" />}
      </svg>
      <ol>{STAGES.map(([k, l]) => <li key={k}><strong>{counts[k].toLocaleString("en-GB")}</strong><span>{l}</span></li>)}</ol>
      <figcaption className="caption">{[...aside, counts.checked > counts.found ? "“Checked” is not drawn to scale" : null].filter(Boolean).join(" · ")}</figcaption>
    </figure>
  );
}
