"use client";
import type { Block } from "@refinery/contracts";
import { LineChart, show } from "@refinery/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { STARTERS } from "@refinery/agents/copilot/starters.ts";
import { createGoal, sendMessage } from "@/server/actions";
import { useAct } from "./ui";

interface Data { id: string | null; messages: { id: number; role: "user" | "assistant"; blocks: Block[] }[]; waiting: string[]; runs: Record<string, string> }

const EMPTY: Data = { id: null, messages: [], waiting: [], runs: {} };

export function Chat({ name, full }: { name: string; full: boolean }) {
  const [data, setData] = useState<Data | null>(null), [draft, setDraft] = useState(""), [sent, setSent] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null), [open, setOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null), id = useRef<string | null>(null), input = useRef<HTMLTextAreaElement>(null);
  const load = useCallback(async (c: string) => {
    const r = await fetch(`/api/chat?c=${c}`).catch(() => null);
    if (!r?.ok) return setProblem("I can't reach the server. I'll keep trying.");
    const d = (await r.json()) as Data; setProblem(null); id.current = d.id; setData(d); setSent(null);
  }, []);
  useEffect(() => { void load("latest"); }, [load]);
  const waiting = sent !== null || data?.messages.at(-1)?.role === "user";
  useEffect(() => { if (!data?.id && !id.current) return; const t = setInterval(() => { if (!document.hidden && id.current) void load(id.current); }, waiting ? 700 : 8000); return () => clearInterval(t); }, [waiting, data?.id, load]);
  const count = data?.messages.length ?? 0;
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [count, sent, open]);

  async function send(text: string) {
    const t = text.trim();
    if (!t || waiting) return;
    setSent(t); setDraft(""); setProblem(null);
    const r = await sendMessage(id.current, t);
    if (!r.ok) { setSent(null); setDraft(t); setProblem(r.message); return; }
    id.current = r.id!; await load(r.id!);
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void send(draft); };
  const key = (e: KeyboardEvent) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); } };
  return (<>
    <button className="ask" onClick={() => { setOpen(!open); setTimeout(() => input.current?.focus(), 50); }} aria-expanded={open}>{open ? "Close" : "Ask Refinery"}</button>
    <section className={`chat${open ? " open" : ""}`} aria-label="Conversation">
      <header><h2>Conversation</h2>{count > 0 && <button className="quiet" onClick={() => { id.current = null; setData(EMPTY); input.current?.focus(); }}>New</button>}</header>
      <div className="talk" aria-live="polite">
        {data && count === 0 && !sent && <div className="hello"><p className="voice">Hello {name}. Ask me about the CRM, or tell me what you want to improve. I look things up and prepare fixes; you decide what happens.</p>{!full && <p className="caption">No model is connected, so I understand a few set requests.</p>}</div>}
        {data?.messages.map((m) => <div key={m.id} className={m.role}>{m.blocks.map((b, i) => <Show key={i} b={b} data={data} mine={m.role === "user"} />)}</div>)}
        {sent && !data?.messages.some((m) => m.role === "user" && m.id === data.messages.at(-1)?.id && m.blocks[0]?.type === "text" && m.blocks[0].markdown === sent) && <div className="user"><p>{sent}</p></div>}
        {waiting && <p className="thinking"><span className="spin" aria-hidden="true" /> Looking at your data</p>}
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div ref={end} />
      </div>
      {count === 0 && !sent && <div className="starters">{STARTERS.map((s) => <button key={s} onClick={() => void send(s)}>{s}</button>)}</div>}
      <form onSubmit={submit}><label className="sr" htmlFor="ask">Message</label><textarea id="ask" ref={input} rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={key} placeholder="Ask, or say what to improve" maxLength={4000} /><button className="primary" disabled={!draft.trim() || waiting} aria-label="Send"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.500 7.500 8 3l4.500 4.500" /></svg></button></form>
    </section>
  </>);
}

function Show({ b, data, mine }: { b: Block; data: Data; mine: boolean }) {
  switch (b.type) {
    // Plain text on purpose: nothing a model or a CRM record writes becomes markup or a link.
    case "text": return b.markdown.split(/\n{2,}/).map((p, i) => <p key={i} className={mine ? "" : "voice"}>{p}</p>);
    case "metric": { const up = b.delta !== null && Math.abs(b.delta) >= 0.05; return <div className="tile"><span>{b.metric}</span><strong>{show(b.value, b.unit)}</strong><em className={!up ? "" : (b.delta! > 0) === (b.better === "up") ? "good" : "warn"}>{b.delta === null ? "" : up ? `${b.delta! > 0 ? "up" : "down"} ${Math.abs(b.delta!).toFixed(1)} this week` : "steady this week"}</em></div>; }
    case "chart": return <div className="card pad"><LineChart chart={b.chart} height={160} /></div>;
    case "table": return <div className="card scroll"><table><thead><tr>{b.columns.map((c) => <th key={c.key} className={c.numeric ? "num" : ""}>{c.label}</th>)}</tr></thead><tbody>{b.rows.map((r, i) => <tr key={i}>{b.columns.map((c) => <td key={c.key} className={c.numeric ? "num" : ""}>{typeof r[c.key] === "number" ? (r[c.key] as number).toLocaleString("en-GB") : String(r[c.key] ?? "")}</td>)}</tr>)}</tbody></table></div>;
    case "batch": case "proposal": { const n = (b.type === "batch" ? b.proposalIds : [b.proposalId]).filter((x) => data.waiting.includes(x)).length; return <div className="card pad row2"><span>{n ? `${n} still waiting for a decision` : "All decided"}</span>{n > 0 && <Link className="button primary" href="/review">Review</Link>}</div>; }
    case "run": return <div className="card pad row2"><span>Run {data.runs[b.runId] ?? "unknown"}</span><Link className="button" href={`/runs/${b.runId}`}>Open</Link></div>;
    case "goal_draft": return <GoalDraft b={b} />;
    case "problem": return <div className="card pad"><strong>{b.title}</strong><p>{b.next}</p></div>;
    default: return <p className="caption">This answer has a part this version can’t show.</p>;
  }
}
function GoalDraft({ b }: { b: Extract<Block, { type: "goal_draft" }> }) {
  const { act, busy } = useAct(), router = useRouter(), [target, setTarget] = useState(b.target), [made, setMade] = useState<string | null>(null);
  const title = b.title.replace(/ at \d+(\.\d+)?%$/, "");
  return <div className="card pad"><strong>{title}</strong><label className="target">Target <input type="number" min={1} max={100} value={target} onChange={(e) => setTarget(Number(e.target.value))} disabled={!!made} /> %</label>
    {made ? <Link className="button" href={`/runs/${made}`}>Open the run</Link> : <button className="primary" disabled={busy} onClick={() => act(() => createGoal({ title: `${title} at ${target}%`, metric: b.metric, target, start: true }), (r) => { setMade(r.id!); router.push(`/runs/${r.id}`); })}>Create goal and check now</button>}</div>;
}
