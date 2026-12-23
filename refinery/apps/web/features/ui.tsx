"use client";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import type { Result } from "@/server/actions";

const Say = createContext<(message: string, bad?: boolean) => void>(() => {});
export const useSay = () => useContext(Say);
/** One polite live region for the whole app. */
export function Notices({ children }: { children: ReactNode }) {
  const [note, setNote] = useState<{ message: string; bad: boolean; n: number } | null>(null);
  const say = useCallback((message: string, bad = false) => setNote((p) => ({ message, bad, n: (p?.n ?? 0) + 1 })), []);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), note.bad ? 9000 : 4000); return () => clearTimeout(t); }, [note]);
  return <Say.Provider value={say}>{children}<div className="notices" role="status" aria-live="polite">{note && <p key={note.n} className={note.bad ? "bad" : ""}>{note.message}{note.bad && <button className="quiet" onClick={() => setNote(null)}>Close</button>}</p>}</div></Say.Provider>;
}

/** Asks the server for fresh data: often while something is moving, now and then otherwise, never in a hidden tab. */
export function Live({ moving }: { moving: boolean }) {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) router.refresh(); }, moving ? 1500 : 20_000); return () => clearInterval(t); }, [moving, router]);
  return null;
}

export function useAct() {
  const say = useSay(), router = useRouter(), [busy, start] = useTransition();
  const act = useCallback((work: () => Promise<Result>, done?: string | ((r: Result & { ok: true }) => void), failed?: () => void) => start(async () => {
    const r = await work().catch((): Result => ({ ok: false, message: "The server did not answer, so nothing may have changed. Reload to check." }));
    if (!r.ok) { say(r.message, true); failed?.(); return; }
    if (typeof done === "string") say(done); else done?.(r);
    router.refresh();
  }), [say, router]);
  return { act, busy };
}
export function ActButton({ run, done, go, children, className, disabled, title }: { run: () => Promise<Result>; done?: string; /** where to go, with the new id at the end */ go?: string; children: ReactNode; className?: string; disabled?: boolean; title?: string }) {
  const { act, busy } = useAct(), router = useRouter();
  return <button type="button" className={className} title={title} disabled={disabled || busy} aria-busy={busy} onClick={() => act(run, go ? (r) => { if (done) router.prefetch(go); router.push(go + (r.id ?? "")); } : done)}>{children}</button>;
}

export function Dialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open && !ref.current?.open) ref.current?.showModal(); if (!open) ref.current?.close(); }, [open]);
  return <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-label={title}>{open && <div className="dialog"><h2>{title}</h2>{children}</div>}</dialog>;
}

export function NavLink({ href, icon, label, count }: { href: string; icon: ReactNode; label: string; count?: number }) {
  const path = usePathname(), here = href === "/" ? path === "/" : path.startsWith(href);
  return <Link href={href} aria-current={here ? "page" : undefined}>{icon}<span>{label}</span>{count ? <b aria-label={`${count} waiting`}>{count > 999 ? "999+" : count}</b> : null}</Link>;
}
