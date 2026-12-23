// A believable, wrong-in-the-usual-ways CRM. Same seed, same data.
// Every person, company and number is invented; domains end in .example.
import { readFile } from "node:fs/promises";
import type { Props } from "@refinery/contracts";
import type postgres from "postgres";
import { STAGES } from "./fields";

function random(seed: number) { // mulberry32
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const A = "Northstar Halden Brightwell Cobalt Juniper Meridian Foxglove Larkspur Ironwood Tidewater Quillon Ashford Peregrine Calder Winslow Vantage Orchard Redfern Sable Kestrel".split(" ");
const B = "Logistics Health Systems Foods Analytics Robotics Energy Supply Labs Media".split(" ");
const FIRST = "Dana Priya Marcus Elena Tomas Aisha Owen Mei Lucia Henrik Noor Samuel Ines Kofi Greta Rafael Yuki Clara Dev Nadia Pavel Rosa Emil Zara".split(" ");
const LAST = "Ortiz Raman Bell Fischer Novak Khan Price Lin Moretti Dahl Haddad Boateng Alvarez Weber Costa Sato Meyer Patel Ivanov Quinn Larsen Reyes Okafor Stone".split(" ");
const TITLES = ["VP Operations", "Head of IT", "Procurement Manager", "CFO", "Director of Sales", "Plant Manager", "Data Lead"];
const COUNTRY_WORDS: Record<string, string[]> = { US: ["USA", "United States", "U.S.", "us"], GB: ["UK", "United Kingdom", "England"], DE: ["Germany", "Deutschland"] };

export async function installFakeCrm(admin: postgres.Sql) {
  await admin.unsafe(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
}

export async function seedFakeCrm(admin: postgres.Sql, account: string, opts: { companies?: number; seed?: number; now?: Date } = {}) {
  await installFakeCrm(admin);
  const [had] = await admin`select 1 from fake_crm.records where account = ${account} limit 1`;
  if (had) return;
  const rnd = random(opts.seed ?? 7), now = opts.now ?? new Date();
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const day = (offset: number) => new Date(now.getTime() + offset * 864e5).toISOString().slice(0, 10);
  const digits = (n: number) => String(Math.floor(rnd() * 10 ** n)).padStart(n, "0");
  const records: { object_type: string; external_id: string; props: Props }[] = [];
  const links: { from_type: string; from_id: string; to_type: string; to_id: string }[] = [];
  let next = 1000; const id = () => String(++next);
  const link = (from_type: string, from_id: string, to_type: string, to_id: string) => links.push({ from_type, from_id, to_type, to_id });

  const phone = (country: string) => {
    const tidy = rnd() < 0.35;
    if (country === "GB") { const n = `7946 0${digits(3)}`; return tidy ? `+4420${n.replace(" ", "")}` : pick([`020 ${n}`, `(020) ${n}`, `+44 (0)20 ${n}`]); }
    if (country === "DE") { const n = digits(6); return tidy ? `+4930${n}` : pick([`030 ${n}`, `030/${n}`]); }
    const [area, n] = [pick(["415", "212", "312", "617", "206"]), digits(2)];
    return tidy ? `+1${area}55501${n}` : pick([`(${area}) 555-01${n}`, `${area}.555.01${n}`, `${area}-555-01${n}`, `1 ${area} 555 01${n}`]);
  };
  const messyCountry = (c: string) => (rnd() < 0.7 ? c : pick(COUNTRY_WORDS[c]!));

  const count = opts.companies ?? 90;
  for (let i = 0; i < count; i++) {
    const name = `${A[i % A.length]} ${B[(Math.floor(i / A.length) * 3 + i) % B.length]}`;
    const domain = `${name.toLowerCase().replace(/\W/g, "")}.example`;
    const country = pick(["US", "US", "US", "GB", "DE"]), company = id();
    records.push({ object_type: "company", external_id: company, props: {
      name, domain: rnd() < 0.86 ? domain : null, country: messyCountry(country), phone: rnd() < 0.7 ? phone(country) : null,
      employees: rnd() < 0.8 ? Math.round(20 * 2 ** (rnd() * 7)) : null, created_on: day(-900 + i * 5) } });
    const people: string[] = [];
    for (let k = 0, n = 2 + Math.floor(rnd() * 5); k < n; k++) {
      const [first, last] = [pick(FIRST), pick(LAST)], contact = id();
      const shout = rnd();
      let email: string | null = `${first}.${last}${k}@${domain}`.toLowerCase();
      if (rnd() < 0.03) email = `${first}${last}${digits(2)}@${pick(["gmial.com", "hotmial.com", "outlok.com"])}`.toLowerCase();
      else if (rnd() < 0.06) email = null;
      else if (rnd() < 0.08) email = ` ${email[0]!.toUpperCase()}${email.slice(1)}`;
      const props: Props = {
        first_name: shout < 0.07 ? first.toUpperCase() : shout < 0.12 ? first.toLowerCase() : first, last_name: shout < 0.07 ? last.toUpperCase() : shout < 0.12 ? last.toLowerCase() : last,
        email, phone: rnd() < 0.75 ? phone(country) : null, country: messyCountry(country), title: rnd() < 0.8 ? pick(TITLES) : null, created_on: day(-800 + Math.floor(rnd() * 760)) };
      records.push({ object_type: "contact", external_id: contact, props });
      people.push(contact);
      if (rnd() < 0.84) link("contact", contact, "company", company);
      if (email && rnd() < 0.06) { // the same person, entered twice
        const twin = id();
        records.push({ object_type: "contact", external_id: twin, props: { ...props, email: email.trim().toLowerCase(), phone: rnd() < 0.5 ? null : props.phone!, title: null, created_on: day(-30) } });
        if (rnd() < 0.5) link("contact", twin, "company", company);
      }
    }
    for (let k = 0, n = Math.floor(rnd() * 4); k < n; k++) {
      const deal = id(), stage = pick(STAGES), closed = stage.startsWith("closed");
      records.push({ object_type: "deal", external_id: deal, props: {
        name: `${name} ${pick(["renewal", "expansion", "pilot", "new business"])}`, amount: rnd() < 0.85 ? String(Math.round(4 + rnd() * 90) * 1000) : null, stage,
        close_date: closed ? day(-Math.ceil(rnd() * 120)) : day(Math.round(rnd() * 100) - (rnd() < 0.25 ? 110 : 0)),
        next_step: closed || rnd() < 0.3 ? null : pick(["Send revised quote", "Security review", "Call with finance", "Confirm rollout date"]),
        owner: pick(["Priya", "Marcus", "Elena"]), created_on: day(-200 + Math.floor(rnd() * 190)) } });
      link("deal", deal, "company", company);
      if (rnd() < 0.78) link("deal", deal, "contact", pick(people));
    }
  }
  const rows = records.map((r) => ({ account, ...r, props: r.props }));
  for (let i = 0; i < rows.length; i += 500)
    await admin`insert into fake_crm.records ${admin(rows.slice(i, i + 500).map((r) => ({ ...r, props: admin.json(r.props) })) as never)}`;
  for (let i = 0; i < links.length; i += 1000)
    await admin`insert into fake_crm.links ${admin(links.slice(i, i + 1000).map((l) => ({ account, ...l })))}`;
}
