import type { ReactNode } from "react";
import { Chat } from "@/features/chat";
import { Stop } from "@/features/settings";
import { Live, NavLink, Notices } from "@/features/ui";
import { signOut } from "@/server/actions";
import { shell, who } from "@/server/queries";
import { asViewer, viewer } from "@/server/session";

const I = ({ d }: { d: string }) => <svg viewBox="0 0 16 16" aria-hidden="true"><path d={d} /></svg>;
export default async function App({ children }: { children: ReactNode }) {
  const v = await viewer(), s = await asViewer(shell), name = who(v.claims.email ?? null);
  return (
    <Notices>
      <a className="skip" href="#main">Skip to content</a>
      <div className="app">
        <nav className="rail" aria-label="Main">
          <span className="logo" title={v.orgName}><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M7 9h18M9.500 15h13M12.500 21h7" /></svg></span>
          <NavLink href="/" label="Home" icon={<I d="M2.500 7.500 8 3l5.500 4.500V13h-11z" />} />
          <NavLink href="/review" label="Review" count={s.pending} icon={<I d="m3 8.500 3 3 7-7" />} />
          <NavLink href="/goals" label="Goals" icon={<I d="M4 14V2.500M4 3h8l-2 2.700L12 8.500H4" />} />
          <NavLink href="/history" label="History" icon={<I d="M3 8a5 5 0 1 0 1.700-3.750L3 5.800M3 2.500v3.300h3.300M8 5.500V8l1.800 1.200" />} />
          <NavLink href="/settings" label="Settings" icon={<I d="M2.500 5h6M12 5h1.500M2.500 11H4M7.500 11h6M10.200 3.300v3.400M5.800 9.300v3.400" />} />
          <span className="gap" />
          <Stop stopped={s.kill_switch} admin={v.can.admin} rail />
          <form action={signOut}><button title={`${v.claims.email}, ${v.role}. Sign out`} className="me"><b aria-hidden="true">{name[0]}</b><span>Sign out</span></button></form>
        </nav>
        <Chat name={name} full={process.env.REFINERY_CHAT === "model" || Boolean(process.env.REFINERY_MODEL_DEEP)} />
        <main id="main" tabIndex={-1}>
          {s.kill_switch && <p className="banner" role="status"><strong>Agents are stopped.</strong> Nothing is checked or written until an admin starts them again.</p>}
          {children}
        </main>
      </div>
      <Live moving={s.moving && !s.kill_switch} />
    </Notices>
  );
}
