"use client";
import { useState } from "react";
import { undo } from "@/server/actions";
import type { ChangeView } from "@/server/queries";
import { Diff } from "./diff";
import { Dialog, useAct } from "./ui";
export function Undo({ c }: { c: ChangeView }) {
  const [open, setOpen] = useState(false), { act, busy } = useAct();
  return (<><button onClick={() => setOpen(true)} aria-label={`Undo the change to ${c.name}`}>Undo</button>
    <Dialog open={open} onClose={() => setOpen(false)} title={`Undo the change to ${c.name}?`}>
      <Diff p={{ op: c.op === "associate" ? "update_fields" : c.op, target: c.target, before: c.op === "associate" ? { company: c.target.name ?? null } : c.after, after: c.before }} />
      <p>This puts the old value back in the CRM. It doesn’t recall emails or workflows that the change set off.</p>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); const why = String(new FormData(e.currentTarget).get("why")); act(() => undo(c.id, why), "Undoing it now"); setOpen(false); }}><label>Why?<input name="why" required maxLength={300} autoFocus /></label><footer><button type="button" onClick={() => setOpen(false)}>Cancel</button><button className="primary" disabled={busy}>Undo</button></footer></form>
    </Dialog></>);
}
