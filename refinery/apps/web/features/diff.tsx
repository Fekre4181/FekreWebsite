import type { Value } from "@refinery/contracts";
import type { ProposalView } from "@/server/queries";

export const label = (k: string) => { const s = k.replaceAll("_", " "); return s[0]!.toUpperCase() + s.slice(1); };
const shown = (v: Value | undefined) => (v == null || v === "" ? <i>empty</i> : String(v));
type Like = Pick<ProposalView, "op" | "target" | "before" | "after"> & { evidence?: ProposalView["evidence"] };

/** The change itself, old and new. Values come from the CRM and are only ever rendered as text. */
export function Diff({ p }: { p: Like }) {
  const keys = Object.keys(p.after), lost = p.op === "merge" ? (p.evidence ?? []).filter((e) => e.label === "Lost") : [];
  return (
    <dl className="diff">
      {p.op === "merge" && p.target.keeps && <div><dt>Keeps</dt><dd><ins>{p.target.keeps}</ins></dd></div>}
      {p.op === "merge" && <div><dt>Merges in</dt><dd>{(p.target.names ?? p.target.merge_ids ?? []).map((n, i) => <del key={i}>{n}</del>)}</dd></div>}
      {keys.map((k) => <div key={k}><dt>{label(k)}</dt><dd><del>{shown(p.before[k])}</del><span className="to" aria-label="becomes">→</span><ins>{p.op === "associate" ? p.target.name ?? shown(p.after[k]) : shown(p.after[k])}</ins></dd></div>)}
      {lost.length > 0 && <div><dt>Lost</dt><dd>{lost.map((e, i) => <span key={i}>{e.value}</span>)}</dd></div>}
    </dl>
  );
}
export const verb = (p: Pick<ProposalView, "op" | "after" | "name">) => (p.op === "merge" ? `Merge duplicates of ${p.name}` : p.op === "associate" ? `Link ${p.name}` : Object.keys(p.after).length === 1 ? `Update ${label(Object.keys(p.after)[0]!).toLowerCase()} for ${p.name}` : `Update ${p.name}`);
export const riskWord = (n: number) => (n < 20 ? "Low" : n < 45 ? "Moderate" : n < 70 ? "High" : "Severe");
export const Risk = ({ score }: { score: number }) => <span className={`risk r-${riskWord(score).toLowerCase()}`}><svg viewBox="0 0 12 12" aria-hidden="true">{[0, 1, 2].map((i) => <rect key={i} x={i * 4.5} y={8 - i * 4} width="3" height={4 + i * 4} rx="1" className={score >= [0, 20, 45][i]! ? "on" : ""} />)}</svg>{riskWord(score)} risk</span>;
