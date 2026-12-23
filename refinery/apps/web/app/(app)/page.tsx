import { Flow, LineChart, show } from "@refinery/ui";
import Link from "next/link";
import { ago, num, plural, RUN } from "@/features/time";
import { ActButton } from "@/features/ui";
import { resolveIncident, startRun } from "@/server/actions";
import { goals, measures, openIncidents, problems, runs, shell } from "@/server/queries";
import { asViewer, viewer } from "@/server/session";

export default async function Home({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const v = await viewer(), { m } = await searchParams;
  const d = await asViewer(async (sql, v) => ({ ms: await measures(sql, v), ps: await problems(sql, v), run: (await runs(sql, v, { limit: 8 })), gs: await goals(sql, v), s: await shell(sql, v), incidents: await openIncidents(sql, v),
    conn: (await sql<{ provider: string }[]>`select provider from app.connections where org_id = ${v.orgId} limit 1`)[0] }));
  if (!d.conn) return <div className="empty tall"><h1>Connect a CRM to begin</h1><p>Refinery needs read access to find out what is wrong. The HubSpot and Salesforce connectors are not built yet; their tasks are in BUILD.md. Run <code>pnpm dev</code> to use the simulated CRM.</p></div>;
  const known = d.ms.filter((x) => x.value !== null);
  if (!known.length) return <div className="empty tall"><h1>Reading your CRM for the first time</h1><p>Numbers appear here as soon as the first measurement is done.</p></div>;

  const picked = known.find((x) => x.id === m) ?? known.reduce((a, b) => (b.value! < a.value! && b.fixable ? b : a), known.find((x) => x.fixable) ?? known[0]!), goal = d.gs.find((g) => g.metric === picked.id && g.status !== "paused");
  const total = d.ps.reduce((n, p) => n + p.open + p.proposed, 0), manual = d.ps.filter((p) => !p.fixable).reduce((n, p) => n + p.open, 0), last = d.run[0];
  const moved = known.filter((x) => x.weekAgo !== null).map((x) => ({ x, by: x.value! - x.weekAgo! })).sort((a, b) => Math.abs(b.by) - Math.abs(a.by))[0];
  return (
    <div className="page">
      <header className="lead">
        <h1>{total === 0 ? "Nothing looks wrong in your CRM." : `${plural(total, "problem")} in your CRM.`} {d.s.pending ? `${plural(d.s.pending, "fix", "fixes")} ${d.s.pending === 1 ? "is" : "are"} waiting for you.` : d.s.ready ? `${plural(d.s.ready, "approved fix", "approved fixes")} ready to apply.` : total ? "None can be fixed without someone’s knowledge." : ""}</h1>
        <p className="voice">{moved && Math.abs(moved.by) >= 0.1 ? `The biggest move this week: ${moved.x.title.toLowerCase()}, ${moved.by > 0 ? "up" : "down"} ${Math.abs(moved.by).toFixed(1)} points. ` : ""}{manual > 0 ? `${plural(manual, "problem")} on deals ${manual === 1 ? "needs its owner" : "need their owners"}, because only they know the answer.` : ""}</p>
        <div className="actions">{d.s.pending > 0 || d.s.ready > 0 ? <Link className="button primary" href="/review">{d.s.pending ? `Review ${num(d.s.pending)} ${d.s.pending === 1 ? "change" : "changes"}` : "Apply approved changes"}</Link> : null}{v.can.operate && <ActButton run={startRun.bind(null, null)} go="/runs/" disabled={d.s.kill_switch}>Check the CRM now</ActButton>}{known[0]!.asOf && <span className="caption">Measured {ago(known.map((x) => x.asOf!).sort().at(-1)!)}</span>}</div>
      </header>
      {d.incidents.map((i) => <div key={i.id} className="strip bad"><p><strong>{i.title}</strong> Opened {ago(i.at)}. <Link href="/history">See which</Link></p>{v.can.operate && <ActButton run={resolveIncident.bind(null, i.id)} done="Marked as resolved">Mark resolved</ActButton>}</div>)}
      <section className="split" aria-label="Health">
        <div className="card pad"><LineChart chart={{ title: picked.title, subtitle: `${num(picked.good)} of ${num(picked.total)}. ${d.conn.provider === "fake" ? "Simulated history. " : ""}${picked.definition}`, form: "line", unit: "percent", x: picked.points.map((p) => p.at), series: [{ name: picked.title, values: picked.points.map((p) => p.value) }],
          annotations: d.run.filter((r) => Date.parse(r.at) >= Date.parse(picked.points[0]!.at)).slice(0, 6).map((r) => ({ x: r.at, label: `Run: ${r.title}` })), source: "metric_points" }} goal={goal?.target} /></div>
        <ul className="measures">{known.map((x) => { const by = x.weekAgo === null ? null : x.value! - x.weekAgo, g = d.gs.find((g) => g.metric === x.id); return <li key={x.id}><Link href={`/?m=${x.id}`} scroll={false} aria-current={x.id === picked.id ? "true" : undefined}><span>{x.title}</span><strong>{show(x.value, "percent")}</strong><Meter value={x.value!} goal={g?.target} /><em>{by === null || Math.abs(by) < 0.05 ? "Steady this week" : `${by > 0 ? "Up" : "Down"} ${Math.abs(by).toFixed(1)} this week`}</em></Link></li>; })}</ul>
      </section>
      {d.ps.length > 0 && <section><h2>What is wrong</h2><ul className="lines">{d.ps.map((p) => <li key={p.detector}><Link href={`/problems/${p.detector}`}><span className="grow"><strong>{p.title}</strong><span>{p.why}</span></span><span className="num big">{num(p.open + p.proposed)}</span><span className={p.proposed ? "state ok" : "state"}>{p.proposed ? `${num(p.proposed)} with a fix` : "Needs a person"}</span></Link></li>)}</ul></section>}
      {last && <section><div className="between"><h2>Latest run</h2><Link href={`/runs/${last.id}`}>{last.title}, {RUN[last.status]?.toLowerCase()} {ago(last.at)}</Link></div><Flow counts={last.counts} live={last.moving} /></section>}
    </div>
  );
}
function Meter({ value, goal }: { value: number; goal?: number }) {
  return <span className="meter" aria-hidden="true"><i style={{ width: `${value}%` }} />{goal !== undefined && <b style={{ left: `${goal}%` }} />}</span>;
}
