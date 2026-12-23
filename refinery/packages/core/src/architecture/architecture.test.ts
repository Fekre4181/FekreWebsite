import { Blueprint, type Writer } from "@refinery/contracts";
import { describe, expect, it } from "vitest";
import { architectureChecks, diagnose } from "./index";

const f = (object: string, field: string, more = {}) => ({ object, field, label: field, type: "text" as const, options: [], required: false, custom: false, filled: 0.5, usedBy: [], ...more });
const w = (id: string, app: string, reads: string[], writes: string[], more: Partial<Writer> = {}): Writer => ({ id, name: id, app, kind: "automation", active: true, owner: null, reads: reads.map((field) => ({ object: "contact", field })), writes: writes.map((field) => ({ object: "contact", field, mode: "overwrite", value: null })), errors30d: 0, ...more });
const plan = (more: Partial<Blueprint> = {}): Blueprint => Blueprint.parse({ readAt: "2026-06-15T12:00:00Z", parts: ["fields", "writers", "history", "overlaps"], objects: [], fields: [], writers: [], masters: [], flips: [], overlaps: [], links: [], pipelines: [], people: [], ...more });
const only = (b: Blueprint, id: string) => architectureChecks.find((c) => c.id === id)!.check(b);

describe("two systems overwrite one field", () => {
  const writers = [w("sync", "marketing", [], ["phone"], { kind: "integration" }), w("clean", "crm", [], ["phone"])];
  it("asks who owns it when nobody has said, and is surer once values were seen changing back", () => {
    const [a] = only(plan({ writers }), "write-conflict");
    expect(a).toMatchObject({ severity: "medium", confidence: 0.7, remedy: { ask: "Which system should be right about phone: crm or marketing?" } });
    expect(only(plan({ writers, flips: [{ object: "contact", field: "phone", records: 41, writers: [] }] }), "write-conflict")[0]).toMatchObject({ severity: "high", confidence: 0.95 });
  });
  it("tells only the others to stop when there is an owner", () => {
    const [c] = only(plan({ writers, masters: [{ object: "contact", field: "phone", app: "crm" }] }), "write-conflict");
    expect(c!.remedy.ask).toBeNull(); expect(c!.remedy.steps.map((s) => s.do)).toEqual(['Set "sync" to fill phone only when it is empty']);
  });
  it("says nothing about one system, a paused writer, or one that only fills gaps", () => {
    const gaps = { ...writers[0]!, writes: [{ object: "contact", field: "phone", mode: "fill_empty" as const, value: null }] };
    for (const other of [w("b", "crm", [], ["phone"]), { ...writers[0]!, active: false }, gaps]) expect(only(plan({ writers: [writers[1]!, other] }), "write-conflict")).toEqual([]);
  });
});

describe("automations that set each other off", () => {
  it("finds a loop once, whatever order it is read in, and through three steps", () => {
    const three = [w("a", "crm", ["x"], ["y"]), w("b", "crm", ["y"], ["z"]), w("c", "crm", ["z"], ["x"])];
    for (const writers of [three, three.toReversed()]) expect(only(plan({ writers }), "write-loop").map((c) => c.key)).toEqual(["write-loop:a+b+c"]);
  });
  it("finds one that sets itself off, and leaves a chain alone", () => {
    expect(only(plan({ writers: [w("a", "crm", ["x"], ["x"])] }), "write-loop")[0]!.headline).toBe('"a" sets itself off');
    expect(only(plan({ writers: [w("a", "crm", ["x"], ["y"]), w("b", "crm", ["y"], ["z"])] }), "write-loop")).toEqual([]);
  });
});

describe("two fields for the same thing", () => {
  const fields = [f("deal", "next_step_c", { custom: true, filled: 0.9, usedBy: ["Forecast"] }), f("deal", "next_step")];
  const overlap = (both: number, agree: number) => [{ object: "deal", a: "next_step_c", b: "next_step", both, agree }];
  it("keeps the standard field, and lists everything that must move", () => {
    const [c] = only(plan({ fields, overlaps: overlap(200, 0.96) }), "duplicate-fields");
    expect(c!.remedy.summary).toBe("Keep next_step and retire next_step_c."); expect(c!.remedy.steps[1]!.do).toBe('Point "Forecast" at next_step'); expect(c!.remedy.ask).toContain("8 records");
  });
  it("needs enough records and enough agreement", () => { for (const o of [overlap(19, 1), overlap(200, 0.89)]) expect(only(plan({ fields, overlaps: o }), "duplicate-fields")).toEqual([]); });
});

describe("diagnosis", () => {
  const writers = [w("sync", "marketing", ["x"], ["phone"]), w("clean", "crm", ["phone"], ["phone", "x"])];
  it("puts the cause with the most problems behind it first, and counts a shared problem once in the total", () => {
    const d = diagnose(plan({ writers }), [{ detector: "value-nonstandard", object: "contact", field: "phone", count: 90 }, { detector: "value-nonstandard", object: "company", field: "phone", count: 7 }, { detector: "deal-close-past", object: "deal", field: null, count: 5 }]);
    expect(d.causes.length).toBeGreaterThan(1); expect(d.causes.filter((c) => c.mayExplain === 90).length).toBeGreaterThan(1);
    expect(d).toMatchObject({ symptoms: 102, mayExplain: 90 });
  });
  it("names what it could not check instead of calling it fine", () => {
    const d = diagnose(plan({ parts: ["fields"], writers }), []);
    expect(d.causes).toEqual([]); expect(d.notChecked).toContainEqual({ check: "write-loop", missing: ["writers"] });
  });
});
