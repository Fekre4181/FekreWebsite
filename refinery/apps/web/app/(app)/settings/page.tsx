import { Autonomy, Stop, Toggle } from "@/features/settings";
import { num } from "@/features/time";
import { settings, who } from "@/server/queries";
import { asViewer, viewer } from "@/server/session";
export const metadata = { title: "Settings" };
export default async function Page() {
  const v = await viewer(), s = await asViewer(settings);
  return (
    <div className="page narrow">
      <header className="lead"><h1>Settings</h1><p className="voice">{v.orgName}. You are {v.role === "viewer" || v.role === "approver" || v.role === "operator" ? `${v.role === "viewer" ? "a" : "an"} ${v.role}, so you can read these; an owner or admin can change them.` : `an ${v.role}.`}</p></header>
      <section><h2>How far agents may go</h2><Autonomy level={s.autonomy_ceiling} admin={v.can.admin} /><p className="caption">A goal can be stricter than this, never looser. New goals start at “Propose”.</p></section>
      <section><h2>CRM</h2><ul className="lines plain">{s.connections.map((c) => <li key={c.id}><span className="grow"><strong>{c.display_name}</strong><span>{c.status === "active" ? "Connected" : c.status} · {num(c.records)} records{c.environment === "sandbox" ? " · sandbox" : ""}</span></span><span className="caption">Allow writing</span><Toggle on={c.write_enabled} disabled={!v.can.admin} label={`Writing to ${c.display_name}`} what={{ kind: "writes", id: c.id }} /></li>)}{s.connections.length === 0 && <li><span className="grow">No CRM is connected.</span></li>}</ul></section>
      <section><h2>Approvals</h2><ul className="lines plain"><li><span className="grow"><strong>Two people for severe or permanent changes</strong><span>Applies to proposals made from now on.</span></span><Toggle on={s.two_person_rule} disabled={!v.can.admin} label="Two-person rule" what={{ kind: "two_person" }} /></li></ul></section>
      <section><h2>People</h2><ul className="lines plain">{s.people.map((p) => <li key={p.user_id}><span className="grow"><strong>{who(p.email)}{p.user_id === v.claims.sub ? " (you)" : ""}</strong><span>{p.email}</span></span><span>{p.role[0]!.toUpperCase() + p.role.slice(1)}</span></li>)}</ul></section>
      <section><h2>Model spending this month</h2><p>${s.spent.toFixed(2)} of ${num(s.monthly_budget_usd)}</p></section>
      <section><h2>Emergency stop</h2><Stop stopped={s.kill_switch} admin={v.can.admin} /></section>
    </div>
  );
}
