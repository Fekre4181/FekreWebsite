import { Review } from "@/features/review";
import { plural } from "@/features/time";
import { proposals } from "@/server/queries";
import { asViewer, viewer } from "@/server/session";
export const metadata = { title: "Review" };
export default async function Page() {
  const v = await viewer(), d = await asViewer(async (sql, v) => ({ pending: await proposals(sql, v, "pending"), ready: await proposals(sql, v, "approved") }));
  return <div className="page narrow"><header className="lead"><h1>{d.pending.length ? `${plural(d.pending.length, "change")} ${d.pending.length === 1 ? "needs" : "need"} a decision` : "Review"}</h1></header><Review pending={d.pending} ready={d.ready} canDecide={v.can.decide} /></div>;
}
