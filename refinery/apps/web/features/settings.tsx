"use client";
import { useState } from "react";
import { setSetting, setWrites } from "@/server/actions";
import { Dialog, useAct } from "./ui";

export function Stop({ stopped, admin, rail }: { stopped: boolean; admin: boolean; rail?: boolean }) {
  const [open, setOpen] = useState(false), { act, busy } = useAct(), flip = () => { setOpen(false); act(() => setSetting({ key: "kill_switch", value: !stopped }), stopped ? "Agents can work again" : "Agents are stopped"); };
  return (<><button className={rail ? "stop" : stopped ? "primary" : "danger"} onClick={() => setOpen(true)}>{rail && <svg viewBox="0 0 16 16" aria-hidden="true">{stopped ? <path d="M5 3.500v9l7-4.500z" /> : <rect x="4" y="4" width="8" height="8" rx="1" />}</svg>}<span>{rail ? (stopped ? "Start" : "Stop") : stopped ? "Let agents work again" : "Stop all agents"}</span></button>
    <Dialog open={open} onClose={() => setOpen(false)} title={stopped ? "Let agents work again?" : "Stop all agents?"}>
      <p>{stopped ? "Waiting work continues where it left off, including changes that were approved and not yet written." : "Checks pause and nothing more is written to the CRM. A write already in progress finishes. You can still read, chat and undo."}</p>
      {!admin && <p className="note">Only an owner or admin can do this.</p>}
      <footer><button onClick={() => setOpen(false)}>Cancel</button><button className={stopped ? "primary" : "danger"} disabled={!admin || busy} onClick={flip}>{stopped ? "Start agents" : "Stop agents"}</button></footer>
    </Dialog></>);
}
const LEVELS = [["Observe", "Finds and measures. Proposes nothing."], ["Propose", "Prepares fixes. A person approves, then presses Apply."], ["Act after approval", "An approved fix is written straight away."], ["Act inside a policy", "Low-risk, undoable fixes that a policy covers are written without asking. Everything else still waits."]] as const;
export function Autonomy({ level, admin }: { level: number; admin: boolean }) {
  const { act, busy } = useAct();
  return <fieldset className="levels" disabled={!admin || busy}><legend className="sr">How far agents may go</legend>{LEVELS.map(([name, what], i) => <label key={name}><input type="radio" name="level" checked={i === level} onChange={() => act(() => setSetting({ key: "autonomy_ceiling", value: i }), `Set to “${name}”`)} /><span><strong>{name}</strong>{what}</span></label>)}</fieldset>;
}
export function Toggle({ on, disabled, label, what }: { on: boolean; disabled: boolean; label: string; what: { kind: "two_person" } | { kind: "writes"; id: string } }) {
  const { act, busy } = useAct();
  return <button role="switch" aria-checked={on} aria-label={label} className="switch" disabled={disabled || busy} onClick={() => act(() => (what.kind === "writes" ? setWrites(what.id, !on) : setSetting({ key: "two_person_rule", value: !on })), `${label}: ${on ? "off" : "on"}`)}><i /></button>;
}
