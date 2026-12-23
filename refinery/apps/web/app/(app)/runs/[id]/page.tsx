import { Flow } from "@refinery/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ago, plural, RUN } from "@/features/time";
import { proposals, runs } from "@/server/queries";
import { asViewer } from "@/server/session";
export const metadata = { title: "Run" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const d = await asViewer(async (sql, v) => { const [run] = await runs(sql, v, { id: id.data }); return run && { run, waiting: (await sql<{ n: number }[]>`select count(*) as n from app.proposals where run_id = ${run.id} and status = 'pending'`)[0]!.n }; });
  if (!d) notFound();
  const { run, waiting } = d, c = run.counts;
  return (
    <div className="page">
      <header className="lead"><p className="crumb"><Link href="/goals">Goals</Link></p><h1>{run.title}</h1>
        <p className="voice">{!run.finishedAt ? "Reading the latest changes from the CRM, then checking every record in scope." : c.found === 0 ? `Checked ${plural(c.checked, "record")} and found nothing wrong.` : `Checked ${plural(c.checked, "record")} and found ${plural(c.found, "problem")}. ${c.proposed ? `${plural(c.proposed, "problem")} had a clear fix.` : "None had a fix I could stand behind."}`}{run.stopReason ? ` ${run.stopReason}.` : ""}</p>
        <div className="actions">{waiting > 0 && <Link className="button primary" href="/review">Review {plural(waiting, "change")}</Link>}<span className="caption">{RUN[run.status]} · started {ago(run.at)}{run.trigger === "schedule" ? " on schedule" : ""} · {run.spent > 0 ? `$${run.spent.toFixed(2)} of $${run.budget.toFixed(2)} spent` : "no model was used"}</span></div></header>
      <Flow counts={c} live={run.moving} />
      <section><h2>What happened</h2><ol className="steps">{run.steps.map((s) => <li key={s.id} className={s.kind === "error" ? "bad" : ""}><code>{s.agent}</code><span>{s.summary}</span></li>)}{!run.finishedAt && <li><span className="spin" aria-hidden="true" /> <span>Working</span></li>}</ol></section>
      {run.plan && <section><details><summary>The plan</summary><dl className="facts"><div><dt>Looks for</dt><dd>{run.plan.detectors.map((x) => <code key={x}>{x}</code>)}</dd></div><div><dt>Records</dt><dd>{plural(run.plan.expectedRecords, "record")}</dd></div><div><dt>Stops when</dt><dd>{run.plan.stopWhen}</dd></div></dl></details></section>}
    </div>
  );
}
