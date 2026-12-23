import { Diff, verb } from "@/features/diff";
import { ago } from "@/features/time";
import { Undo } from "@/features/undo";
import { changes, type ChangeView } from "@/server/queries";
import { asViewer, viewer } from "@/server/session";
export const metadata = { title: "History" };
const state = (c: ChangeView): [string, string] => {
  if (c.undo) return c.undo.status === "succeeded" ? ["Undone", ""] : c.undo.status === null || c.undo.status === "started" ? ["Undoing", ""] : ["Could not undo", "bad"];
  if (c.proposalStatus === "verified") return ["Verified", "ok"];
  if (c.proposalStatus === "applied") return ["Applied, checking soon", ""];
  if (c.status === "started") return ["Writing", ""];
  return c.status === "succeeded" ? ["Did not stay", "bad"] : ["Failed", "bad"];
};
export default async function Page() {
  const v = await viewer(), list = await asViewer(changes);
  return (
    <div className="page narrow">
      <header className="lead"><h1>History</h1><p className="voice">Every change Refinery made in the CRM, who approved it, and whether it stayed.</p></header>
      {list.length === 0 ? <div className="empty"><h2>No changes yet</h2><p>Approve a fix and apply it, and it shows up here with a way back.</p></div> : (
        <ol className="queue">{list.map((c) => { const [word, tone] = state(c); return <li key={c.id} className="card open"><article>
          <header><h2>{verb(c)}</h2><span className={`state ${tone}`}>{word}</span></header><Diff p={c} />
          {c.undo && <p className="caption">{c.undo.by} asked to undo this: “{c.undo.reason}”{c.undo.message ? ` ${c.undo.message}` : ""}</p>}
          {!c.undo && c.message && c.proposalStatus === "failed" && <p className="problem">{c.message}</p>}
          <footer><span className="caption">Approved by {c.approvedBy.join(" and ")} · {ago(c.at)}</span><span className="gap" />{c.canUndo && v.can.decide && <Undo c={c} />}</footer>
        </article></li>; })}</ol>)}
      {list.length === 200 && <p className="caption">Showing the latest 200.</p>}
    </div>
  );
}
