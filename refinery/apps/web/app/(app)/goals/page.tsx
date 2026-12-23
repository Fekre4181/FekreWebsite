import { show } from "@refinery/ui";
import Link from "next/link";
import { GoalForm } from "@/features/goal-form";
import { ago, RUN } from "@/features/time";
import { ActButton } from "@/features/ui";
import { setGoalStatus, startRun } from "@/server/actions";
import { goals, measures, shell } from "@/server/queries";
import { asViewer, viewer } from "@/server/session";
export const metadata = { title: "Goals" };
export default async function Page() {
  const v = await viewer(), d = await asViewer(async (sql, v) => ({ gs: await goals(sql, v), ms: await measures(sql, v), s: await shell(sql, v) }));
  return (
    <div className="page narrow">
      <header className="lead"><h1>Goals</h1><p className="voice">A goal is a number you want to hold. Refinery measures it, looks for what is holding it back, and proposes fixes. After its first run, it checks again every day.</p>{v.can.operate && d.ms.length > 0 && <GoalForm measures={d.ms.map(({ id, title, definition, value, fixable }) => ({ id, title, definition, value, fixable }))} />}</header>
      {d.gs.length === 0 && <div className="empty"><h2>No goals yet</h2><p>Start with the measure that annoys your team most.</p></div>}
      <ul className="goals">{d.gs.map((g) => { const m = d.ms.find((x) => x.id === g.metric), value = m?.value ?? null; return (
        <li key={g.id} className="card pad">
          <div className="between"><h2>{g.title}</h2><span className={`state ${g.status === "met" ? "ok" : ""}`}>{g.status === "met" ? "Met" : g.status === "paused" ? "Paused" : value === null ? "Not measured" : `${(g.target - value).toFixed(1)} points to go`}</span></div>
          <p className="goal-line"><strong>{show(value, "percent")}</strong> <span>now, goal {show(g.target, "percent")}</span></p>
          <span className="meter tall" role="img" aria-label={`${show(value, "percent")} of a ${g.target}% goal`}><i style={{ width: `${value ?? 0}%` }} /><b style={{ left: `${g.target}%` }} /></span>
          <p className="caption">{m?.title}. {m?.definition}</p>
          <footer>{g.lastRun ? <Link href={`/runs/${g.lastRun.id}`}>{RUN[g.lastRun.status]}, {ago(g.lastRun.at)}</Link> : <span className="caption">Not checked yet</span>}<span className="gap" />
            {v.can.operate && (g.status === "paused" ? <ActButton run={setGoalStatus.bind(null, g.id, "active")} done="Goal resumed">Resume</ActButton> : <ActButton className="quiet" run={setGoalStatus.bind(null, g.id, "paused")} done="Goal paused">Pause</ActButton>)}
            {v.can.operate && g.status !== "paused" && <ActButton run={startRun.bind(null, g.id)} go="/runs/" disabled={d.s.kill_switch}>Check now</ActButton>}</footer>
        </li>); })}</ul>
    </div>
  );
}
