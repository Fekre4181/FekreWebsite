import type { CrmRecord, FieldSpec, Props } from "@refinery/contracts";
import { describe, expect, it } from "vitest";
import { context, detectors, fixers, keysOf, metrics, scoreRisk } from "./index";
import { countryCode } from "./normalisers/country/index";
import { registry as normalisers } from "./normalisers/registry.gen";

const field = (name: string, type: FieldSpec["type"], more = {}): [string, FieldSpec] => [name, { name, label: name, type, options: [], required: false, writable: true, critical: false, ...more }];
const fields = new Map([field("first_name", "text"), field("last_name", "text"), field("email", "email", { critical: true }), field("phone", "phone"), field("country", "picklist"),
  field("domain", "url"), field("amount", "money"), field("close_date", "date"), field("next_step", "text"), field("stage", "picklist"), field("title", "text")]);
let n = 0;
const rec = (objectType: string, props: Props): CrmRecord => ({ id: `r${++n}`, connectionId: "c", objectType, externalId: String(1000 + n), props, sourceUpdatedAt: null });
function on(r: CrmRecord, links: CrmRecord[] = [], others: CrmRecord[] = []) {
  const keys = new Map<string, CrmRecord[]>();
  for (const o of [r, ...others]) for (const k of keysOf(o)) keys.set(`${k.kind}:${k.value}`, [...(keys.get(`${k.kind}:${k.value}`) ?? []), o]);
  const ctx = context(new Date("2026-06-15T12:00:00Z"), fields, { links: new Map([[r.id, links]]), keys });
  return {
    ctx, finds: (id: string) => detectors.find((d) => d.id === id)!.detect(r, ctx),
    fixes: (id: string) => detectors.find((d) => d.id === id)!.detect(r, ctx).flatMap((f) => fixers.find((x) => x.detector === id)?.fix(f, ctx) ?? []),
  };
}
const norm = (id: string, value: string, props: Props = {}) => { const r = normalisers.find((x) => x.id === id)!.normalise(value, rec("contact", props)); return r.ok ? r.value : null; };

describe("normalisers", () => {
  it.each([["phone", "(415) 555-0142", { country: "USA" }, "+14155550142"], ["phone", "020 7946 0123", { country: "UK" }, "+442079460123"], ["phone", "020 7946 0123", {}, null], ["phone", "+44 20 7946 0123", {}, "+442079460123"], ["phone", "555-0142", { country: "US" }, null],
    ["person-name", "DANA", {}, "Dana"], ["person-name", "McKAY", {}, "McKAY"], ["person-name", "MCKAY", {}, null], ["person-name", "de la Cruz", {}, "de la Cruz"], ["person-name", "jean-luc", {}, "Jean-Luc"],
    ["domain", "https://www.Northstar.example/about", {}, "northstar.example"], ["email", " Dana@X.example", {}, "dana@x.example"], ["email", "dana at x", {}, null], ["country", "United States", {}, "US"], ["country", "Atlantis", {}, null]] as const)("%s: %s", (id, value, props, want) => {
    expect(norm(id, value, props)).toBe(want);
  });
  it("gives the same answer when run twice", () => {
    for (const [id, v] of [["phone", "+14155550142"], ["person-name", "Dana"], ["domain", "northstar.example"], ["country", "GB"]] as const) expect(norm(id, v)).toBe(v);
  });
  it("knows today's countries only", () => {
    expect(["UK", "uk", "Germany", "DE", "gb"].map(countryCode)).toEqual(["GB", "GB", "DE", "DE", "GB"]);
    expect(["DD", "SU", "ZZ", "XX"].map(countryCode)).toEqual([null, null, null, null]);
  });
});

describe("fixes", () => {
  it("puts every badly formatted field of a record in one proposal, and leaves the rest out", () => {
    const [p] = on(rec("contact", { first_name: "DANA", last_name: "Ortiz", country: "USA", phone: "(415) 555-0142", email: "d@x.example" })).fixes("value-nonstandard");
    expect(p).toMatchObject({ op: "update_fields", before: { first_name: "DANA", country: "USA", phone: "(415) 555-0142" }, after: { first_name: "Dana", country: "US", phone: "+14155550142" } });
  });
  it("links a contact only when exactly one company has the domain", () => {
    const c = () => rec("contact", { email: "a@acme.example" }), co = () => rec("company", { name: "Acme", domain: "acme.example" });
    const one = co();
    expect(on(c(), [], [one]).fixes("orphan-contact")).toMatchObject([{ op: "associate", after: { company: one.externalId } }]);
    expect(on(c(), [], [co(), co()]).fixes("orphan-contact")).toEqual([]);
    expect(on(c()).fixes("orphan-contact")).toEqual([]);
    expect(on(c(), [one]).finds("orphan-contact")).toEqual([]);
  });
  it("fills a company's domain only when its people agree", () => {
    const at = (d: string) => rec("contact", { email: `x@${d}` });
    expect(on(rec("company", { name: "A" }), [at("a.example"), at("a.example"), at("gmail.com")]).fixes("company-no-domain")).toMatchObject([{ after: { domain: "a.example" } }]);
    expect(on(rec("company", { name: "A" }), [at("a.example"), at("b.example")]).fixes("company-no-domain")).toEqual([]);
    expect(on(rec("company", { name: "A" }), [at("a.example")]).fixes("company-no-domain")).toEqual([]);
  });
  it("reports a duplicate once, keeps the older record, fills its gaps and names what is lost", () => {
    const old = rec("contact", { first_name: "Dana", last_name: "Ortiz", email: "D@x.example ", phone: null, title: "CFO", created_on: "2024-01-01" });
    const twin = rec("contact", { first_name: "Dana", last_name: "ORTIZ", email: "d@x.example", phone: "+14155550142", title: "VP", created_on: "2025-01-01" });
    expect(on(twin, [], [old]).finds("duplicate-exact-email")).toEqual([]);
    const [p] = on(old, [], [twin]).fixes("duplicate-exact-email");
    expect(p).toMatchObject({ op: "merge", externalId: old.externalId, target: { merge_ids: [twin.externalId] }, before: { phone: null }, after: { phone: "+14155550142" } });
    expect(p!.evidence).toContainEqual({ label: "Lost", value: "title: VP" });
  });
  it("does not merge two people who share a mailbox", () => {
    const a = rec("contact", { last_name: "Ortiz", email: "sales@x.example" }), b = rec("contact", { last_name: "Bell", email: "sales@x.example" });
    expect([...on(a, [], [b]).fixes("duplicate-exact-email"), ...on(b, [], [a]).fixes("duplicate-exact-email")]).toEqual([]);
  });
  it("never invents an amount, a date or a next step", () => {
    const d = on(rec("deal", { stage: "demo", amount: null, close_date: "2026-06-14", next_step: "" }));
    for (const id of ["deal-no-amount", "deal-close-past", "deal-no-next-step", "deal-no-contact"]) { expect(d.finds(id), id).toHaveLength(1); expect(d.fixes(id), id).toEqual([]); }
    expect(on(rec("deal", { stage: "closed_lost" })).finds("deal-no-amount")).toEqual([]);
    expect(on(rec("deal", { stage: "demo", close_date: "2026-06-15" })).finds("deal-close-past")).toEqual([]);
  });
});

describe("risk", () => {
  it("adds up as BUILD.md 8.3 says", () => {
    const r = rec("contact", { email: "a@gmial.com", last_name: "X", first_name: "Y" }), w = on(r, [rec("deal", { stage: "demo" })]);
    const [p] = w.fixes("email-typo-domain");
    // 5 update + 20 critical + 10 overwrite + 10 open deal + 0.07 x 40
    expect(scoreRisk(p!, r, w.ctx, "full")).toEqual({ score: 48, reversibility: "full", reasons: ["Changes email, which other systems rely on", "Replaces a value that is already there", "The record has an open deal"] });
    expect(scoreRisk({ ...p!, op: "merge", after: {}, confidence: 1 }, rec("contact", {}), w.ctx, "none").score).toBe(75);
  });
});

it("every metric names detectors that exist", () => {
  for (const m of metrics) for (const d of m.helpedBy) expect(detectors.map((x) => x.id)).toContain(d);
});
