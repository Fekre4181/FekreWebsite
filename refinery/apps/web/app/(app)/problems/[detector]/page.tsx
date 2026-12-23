import { detectors, fixers } from "@refinery/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { plural } from "@/features/time";
import { examples } from "@/server/queries";
import { asViewer } from "@/server/session";
export default async function Page({ params }: { params: Promise<{ detector: string }> }) {
  const { detector } = await params, d = detectors.find((x) => x.id === detector);
  if (!d) notFound();
  const rows = await asViewer((sql, v) => examples(sql, v, d.id)), open = rows.filter((r) => r.open).length, can = fixers.some((f) => f.detector === d.id);
  return (
    <div className="page narrow">
      <header className="lead"><p className="crumb"><Link href="/">Home</Link></p><h1>{d.title}</h1><p className="voice">{d.why} {!can ? "Refinery won’t guess the answer, so these are for the record’s owner." : open ? `${plural(open, "record")} had no fix clear enough to propose.` : ""}</p></header>
      {rows.length === 0 ? <div className="empty"><h2>None left</h2></div> : <div className="card scroll"><table><thead><tr><th>Record</th><th>What we saw</th><th>Status</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{r.name}</td><td>{r.evidence.map((e) => `${e.label}: ${e.value}`).join(" · ")}</td><td>{r.open ? "Needs a person" : <Link href="/review">Fix proposed</Link>}</td></tr>)}</tbody></table></div>}
      {rows.length === 200 && <p className="caption">Showing the first 200.</p>}
    </div>
  );
}
