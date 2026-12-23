import { redirect } from "next/navigation";
import { signInAsPerson, signInWithEmail, signInWithGoogle } from "@/server/actions";
import { who } from "@/server/queries";
import { claims, devPeople, hasSupabase } from "@/server/session";

export const metadata = { title: "Sign in" };
const PROBLEMS: Record<string, string> = { google: "Google sign-in is not set up for this project yet.", email: "That doesn't look like an email address.", link: "That link has expired or was already used. Ask for a new one." };
export default async function SignIn({ searchParams }: { searchParams: Promise<{ problem?: string; sent?: string }> }) {
  if (await claims()) redirect("/");
  const { problem, sent } = await searchParams, people = devPeople();
  return (
    <main className="alone">
      <p className="mark">Refinery</p>
      <h1>{people.length ? "Who are you today?" : "Sign in"}</h1>
      {people.length > 0 ? (<>
        <p className="lede">This is a local demo. Each person has a different role, so you can see what each one is allowed to do.</p>
        <ul className="people">{people.map((p) => <li key={p.id}><form action={signInAsPerson}><input type="hidden" name="id" value={p.id} /><button><strong>{who(p.email)}</strong><span>{p.about}</span><em>{p.role}</em></button></form></li>)}</ul>
      </>) : hasSupabase() ? (<>
        {problem && <p role="alert" className="problem">{PROBLEMS[problem] ?? "Sign-in did not finish. Try again."}</p>}
        {sent && <p role="status" className="note">If that address can sign in, a link is on its way.</p>}
        <form action={signInWithGoogle}><button className="primary wide">Continue with Google</button></form>
        <form action={signInWithEmail} className="stack"><label>Work email<input name="email" type="email" required autoComplete="email" /></label><button className="wide">Email me a link</button></form>
      </>) : <p className="problem">Sign-in is not configured. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY, or run <code>pnpm dev</code> for the local demo.</p>}
    </main>
  );
}
