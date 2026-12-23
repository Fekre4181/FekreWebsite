"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createGoal } from "@/server/actions";
import type { Measure } from "@/server/queries";
import { useAct } from "./ui";
export function GoalForm({ measures }: { measures: Pick<Measure, "id" | "title" | "definition" | "value" | "fixable">[] }) {
  const [open, setOpen] = useState(false), [metric, setMetric] = useState(measures[0]!.id), { act, busy } = useAct(), router = useRouter(), m = measures.find((x) => x.id === metric)!;
  if (!open) return <button className="primary" onClick={() => setOpen(true)}>New goal</button>;
  return (
    <form className="card pad stack" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); act(() => createGoal({ title: String(f.get("title")), metric, target: Number(f.get("target")), start: true }), (r) => { setOpen(false); router.push(`/runs/${r.id}`); }); }}>
      <label>What should improve?<select value={metric} onChange={(e) => setMetric(e.target.value)}>{measures.map((x) => <option key={x.id} value={x.id}>{x.title}{x.value === null ? "" : ` (now ${x.value.toFixed(1)}%)`}</option>)}</select></label>
      <p className="caption">{m.definition}{m.fixable ? "" : " Refinery can find these but not fix them: only the owner knows the right value."}</p>
      <div className="pair"><label>Name<input key={metric} name="title" defaultValue={m.title} required maxLength={200} /></label><label>Target, percent<input key={`${metric}t`} name="target" type="number" min={1} max={100} step="0.1" defaultValue={Math.min(99, Math.ceil(m.value ?? 90) + 2)} required /></label></div>
      <footer><button type="button" className="quiet" onClick={() => setOpen(false)}>Cancel</button><button className="primary" disabled={busy}>Create and check now</button></footer>
    </form>
  );
}
