// Chat without a model: a fixed set of requests, answered from the same tools.
import type { Block } from "@refinery/contracts";
import { pct, type Shown, views, type Workspace } from "./tools";

const say = (markdown: string): Block => ({ type: "text", markdown });
const cards = (s: Shown, max = 9) => Object.values(s.blocks).slice(0, max);
const TOPICS: [RegExp, string][] = [[/duplicat|merge|twice/, "unique-contacts"], [/phone|format|standard|countr|normali|clean/, "standard-values"], [/orphan|link|no company|without a company/, "contact-linked"],
  [/domain/, "company-domain"], [/reach|email|bounce/, "contact-reachable"], [/deal|forecast|pipeline|amount|next step|close date/, "deal-ready"]];

export async function answerCommand(w: Workspace, question: string): Promise<Block[]> {
  const q = question.toLowerCase(), topic = TOPICS.find(([re]) => re.test(q))?.[1];
  if (/approv|review|wait|decid|pending|needs? me|for me/.test(q)) {
    const s = await views.waiting(w), n = (s.data as { waiting: number }).waiting;
    return n ? [say(`${n === 1 ? "One change is" : `${n} changes are`} waiting for you, riskiest first. I can't approve them; that is your button.`), ...cards(s)] : [say("Nothing is waiting for a decision.")];
  }
  if (topic && /fix|clean|improve|goal|get|make|sort|want|reduce|merge/.test(q)) {
    const m = (await w.metrics()).find((x) => x.id === topic)!;
    if (!m.fixable) return [say(`${m.title} is at ${m.value === null ? "no value yet" : pct(m.value)}. I can find these, but only the deal owner knows the right answer, so there is nothing safe for me to propose.`), ...cards(await views.trend(w, topic))];
    const target = Math.min(99, Math.max(95, Math.ceil(m.value ?? 0) + 1));
    return [say(`${m.title} is at ${m.value === null ? "no value yet" : pct(m.value)}. Here is a goal to raise it. Nothing starts until you create it, and nothing is written until you approve it.`), ...cards(await views.draftGoal(w, topic, target))];
  }
  if (topic) { const m = (await w.metrics()).find((x) => x.id === topic)!; return [say(`${m.title}: ${m.value === null ? "not measured yet" : `${pct(m.value)}, or ${m.good.toLocaleString("en")} of ${m.total.toLocaleString("en")}`}. ${m.definition}`), ...cards(await views.trend(w, topic))]; }
  if (/wrong|problem|issue|found|broken/.test(q)) { const s = await views.problems(w); return Object.keys(s.blocks).length ? [say("Here is what I found in the CRM. Where it says a fix is ready, it is waiting in Review."), ...cards(s)] : [say("No open problems. Run a check to look again.")]; }
  if (/\brun|swarm|what are you doing/.test(q)) { const s = await views.run(w); return s.data ? [say("This is the latest run."), ...cards(s)] : [say("No run yet. Create a goal and I'll start one.")]; }
  if (/health|how|status|score|overview/.test(q)) return [say("This is where the data stands now."), ...cards(await views.health(w))];
  return [{ type: "problem", title: "I only understand a few requests while no model is connected", next: 'Try "What is wrong?", "What needs me?", "How are we doing?" or "Fix the phone numbers". To have real conversations, connect a model as described in the README.' }];
}
