"use client";
import type { Value } from "@refinery/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { approve, edit, reject, release } from "@/server/actions";
import type { ProposalView } from "@/server/queries";
import { Diff, label, Risk, riskWord, verb } from "./diff";
import { Dialog, useAct } from "./ui";

const PAGE = 30, BATCH = 500;
const sure = (c: number) => (c >= 0.97 ? "Clear evidence" : c >= 0.9 ? "Strong evidence" : "Some doubt");

export function Review({ pending, ready, canDecide }: { pending: ProposalView[]; ready: ProposalView[]; canDecide: boolean }) {
  const [kind, setKind] = useState("All"), [gone, setGone] = useState<ReadonlySet<string>>(new Set()), [at, setAt] = useState<string | null>(null), [limit, setLimit] = useState(PAGE);
  const [mode, setMode] = useState<"reject" | "edit" | "confirm" | null>(null), [batch, setBatch] = useState(false), [keys, setKeys] = useState(false);
  const { act, busy } = useAct(), list = useRef<HTMLOListElement>(null);
  const live = useMemo(() => pending.filter((p) => !gone.has(p.hash) && !p.decidedByMe), [pending, gone]);
  const kinds = useMemo(() => [...Map.groupBy(live, (p) => p.kind)].map(([k, ps]) => [k, ps.length] as const).sort((a, b) => b[1] - a[1]), [live]);
  const active = kind === "All" || kinds.some(([k]) => k === kind) ? kind : "All";
  const shown = active === "All" ? live : live.filter((p) => p.kind === active);
  const index = Math.max(0, shown.findIndex((p) => p.id === at)), focus = shown[index];
  const batchable = shown.filter((p) => p.reversibility === "full").slice(0, BATCH);
  const others = pending.filter((p) => p.decidedByMe && !gone.has(p.hash)).length;

  const go = useCallback((i: number) => {
    const p = shown[Math.min(Math.max(i, 0), shown.length - 1)];
    if (!p) return;
    setAt(p.id); setMode(null); setLimit((l) => Math.max(l, i + 5));
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-id="${p.id}"]`)?.scrollIntoView({ block: "nearest" }));
  }, [shown]);
  /** The card leaves at once and comes back if the server says no. */
  const decided = useCallback((ps: ProposalView[], work: () => ReturnType<typeof approve>, done: string) => {
    const next = shown.find((p, i) => i > index && !ps.includes(p)) ?? shown.find((p) => !ps.includes(p));
    setGone((g) => new Set([...g, ...ps.map((p) => p.hash)])); setAt(next?.id ?? null); setMode(null); setBatch(false);
    act(work, done, () => setGone((g) => new Set([...g].filter((h) => !ps.some((p) => p.hash === h)))));
  }, [act, shown, index]);
  const yes = useCallback((p: ProposalView, sureOfIt = false) => {
    if (p.reversibility === "none" && !sureOfIt) return setMode("confirm");
    decided([p], () => approve([{ id: p.id, hash: p.hash }]), p.needs - p.has > 1 ? "Approved. It needs one more person." : "Approved");
  }, [decided]);

  useEffect(() => {
    const press = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, dialog, [role=application]")) return;
      const k = e.key.toLowerCase();
      if (k === "j") go(index + 1); else if (k === "k") go(index - 1); else if (k === "?") setKeys(true);
      else if (k === "escape") setMode(null);
      else if (focus && canDecide && !e.repeat) { if (k === "a") yes(focus); else if (k === "r") setMode("reject"); else if (k === "e" && focus.op === "update_fields") setMode("edit"); else return; } else return;
      e.preventDefault();
    };
    addEventListener("keydown", press); return () => removeEventListener("keydown", press);
  }, [go, index, focus, yes, canDecide]);

  return (<>
    {ready.length > 0 && <Ready ready={ready} canDecide={canDecide} />}
    {live.length === 0 ? <div className="empty"><h2>Nothing needs you</h2><p>{others ? `${others} of your approvals are waiting for a second person.` : "New proposals appear here when a check finds something it can fix."}</p></div> : (<>
      <div className="bar">
        <div role="tablist" aria-label="Kind of change" className="tabs">{[["All", live.length] as const, ...kinds].map(([k, n]) => <button key={k} role="tab" aria-selected={k === active} onClick={() => { setKind(k); setAt(null); setLimit(PAGE); }}>{k} <span>{n}</span></button>)}</div>
        {canDecide && batchable.length > 1 && active !== "All" && <button onClick={() => setBatch(true)}>Approve {batchable.length === shown.length ? "all " : ""}{batchable.length}…</button>}
        <button className="quiet keys" onClick={() => setKeys(true)}>Keys <kbd>?</kbd></button>
      </div>
      {!canDecide && <p className="note">You can read these. An approver, admin or owner decides.</p>}
      <ol className="queue" ref={list}>{shown.slice(0, limit).map((p, i) => (
        <li key={p.id} data-id={p.id} className={p === focus ? "card open" : "card"} aria-current={p === focus || undefined}>
          {p !== focus ? <button className="row" onClick={() => go(i)}><span className="what">{verb(p)}</span><Summary p={p} /><Risk score={p.risk} /></button> : (
            <article>
              <header><h2>{verb(p)}</h2><Risk score={p.risk} /></header>
              {mode === "edit" ? <Edit p={p} onCancel={() => setMode(null)} onSave={(after) => { setMode(null); act(() => edit(p.id, p.hash, after), (r) => setAt(r.id ?? null)); }} /> : <Diff p={p} />}
              <p className="voice">{p.rationale}</p>
              {p.reversibility === "none" && <p className="warning"><Warn /> {p.provider} can’t undo a merge.</p>}
              {p.needs > 1 && <p className="caption">{p.has} of {p.needs} approvals</p>}
              <details><summary>{sure(p.confidence)}</summary><dl className="facts">{p.evidence.filter((e) => e.label !== "Lost").map((e, n) => <div key={n}><dt>{e.label}</dt><dd>{e.value}</dd></div>)}<div><dt>Confidence</dt><dd>{Math.round(p.confidence * 100)}%</dd></div>
                <div><dt>Risk</dt><dd>{p.risk} of 100. {p.reasons.join(". ") || "Fills or tidies a value that nothing else depends on"}.</dd></div><div><dt>Record</dt><dd><code>{p.objectType} {p.externalId}</code></dd></div></dl></details>
              {canDecide && mode === "reject" && <form className="inline" onSubmit={(e) => { e.preventDefault(); const why = String(new FormData(e.currentTarget).get("why")); decided([p], () => reject(p.id, p.hash, why), "Rejected. It won't be proposed again."); }}><label>Why not? <span className="caption">Optional</span><input name="why" autoFocus maxLength={300} onKeyDown={(e) => { if (e.key === "Escape") setMode(null); }} /></label><button className="danger">Reject</button><button type="button" className="quiet" onClick={() => setMode(null)}>Cancel</button></form>}
              {canDecide && mode === "confirm" && <div className="inline"><p>This stays merged. Compare both records first if you’re not sure.</p><button className="danger" autoFocus onClick={() => yes(p, true)}>Merge permanently</button><button className="quiet" onClick={() => setMode(null)}>Cancel</button></div>}
              {canDecide && mode === null && <footer><button onClick={() => setMode("reject")}>Reject <kbd>R</kbd></button>{p.op === "update_fields" && <button onClick={() => setMode("edit")}>Edit <kbd>E</kbd></button>}<button className="primary" onClick={() => yes(p)}>Approve <kbd>A</kbd></button></footer>}
            </article>)}
        </li>))}</ol>
      {shown.length > limit && <button className="wide" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}</button>}
    </>)}
    <Dialog open={batch} onClose={() => setBatch(false)} title={`Approve ${batchable.length} changes?`}>
      <p>All are “{active}” changes that can be undone. The riskiest is {riskWord(batchable[0]?.risk ?? 0).toLowerCase()} risk:</p>
      {batchable[0] && <div className="sample"><strong>{verb(batchable[0])}</strong><Diff p={batchable[0]} /></div>}
      {shown.length > batchable.length && <p className="caption">{shown.length - batchable.length} others are left for you to decide one by one.</p>}
      <footer><button onClick={() => setBatch(false)}>Cancel</button><button className="primary" disabled={busy} onClick={() => { const ps = batchable; decided(ps, () => approve(ps.map((p) => ({ id: p.id, hash: p.hash }))), `${ps.length} approved`); }}>Approve {batchable.length}</button></footer>
    </Dialog>
    <Dialog open={keys} onClose={() => setKeys(false)} title="Keys"><dl className="facts">{[["J", "Next"], ["K", "Previous"], ["A", "Approve"], ["E", "Edit"], ["R", "Reject"], ["Esc", "Cancel"]].map(([k, d]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>)}</dl></Dialog>
  </>);
}
const Warn = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.200 14.500 13.500h-13zM8 6.500v3.200M8 11.600v.1" /></svg>;

function Summary({ p }: { p: ProposalView }) {
  const [k] = Object.keys(p.after);
  if (p.op === "merge") return <span className="sum">{(p.target.merge_ids?.length ?? 1) + 1} records with one email address</span>;
  if (!k) return null;
  const more = Object.keys(p.after).length - 1;
  return <span className="sum"><del>{p.before[k] == null ? "empty" : String(p.before[k])}</del> → {p.op === "associate" ? p.target.name : String(p.after[k])}{more > 0 && <em> +{more}</em>}</span>;
}
function Edit({ p, onSave, onCancel }: { p: ProposalView; onSave: (after: Record<string, Value>) => void; onCancel: () => void }) {
  return (
    <form className="edit" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); onSave(Object.fromEntries(Object.entries(p.after).map(([k, was]) => { const v = String(f.get(k) ?? "").trim(); return [k, v === "" ? null : typeof was === "number" && Number.isFinite(Number(v)) ? Number(v) : v]; }))); }}>
      {Object.entries(p.after).map(([k, v], i) => <label key={k}>{label(k)} <span className="caption">now {p.before[k] == null ? "empty" : String(p.before[k])}</span><input name={k} defaultValue={v == null ? "" : String(v)} autoFocus={i === 0} onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }} /></label>)}
      <footer><button type="button" className="quiet" onClick={onCancel}>Cancel</button><button className="primary">Save as a new proposal</button></footer>
    </form>
  );
}
function Ready({ ready, canDecide }: { ready: ProposalView[]; canDecide: boolean }) {
  const { act, busy } = useAct(), waiting = ready.filter((p) => !p.released), n = waiting.length, blocked = waiting.find((p) => p.statusReason);
  if (!n) return <p className="strip" role="status"><span className="spin" aria-hidden="true" /> Writing {ready.length} {ready.length === 1 ? "change" : "changes"} to the CRM…</p>;
  return <div className="strip"><p><strong>{n} approved {n === 1 ? "change is" : "changes are"} ready.</strong> {blocked?.statusReason ?? "Nothing reaches the CRM until you apply it."}</p>{canDecide && <button className="primary" disabled={busy} onClick={() => act(() => release(waiting.slice(0, BATCH).map((p) => p.id)), `Applying ${Math.min(n, BATCH)} ${n === 1 ? "change" : "changes"}`)}>Apply {Math.min(n, BATCH)} {n === 1 ? "change" : "changes"}</button>}</div>;
}
