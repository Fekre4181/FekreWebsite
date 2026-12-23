import { redirect } from "next/navigation";
import { createOrg, signOut } from "@/server/actions";
import { claims } from "@/server/session";
export const metadata = { title: "Create a workspace" };
export default async function Welcome({ searchParams }: { searchParams: Promise<{ problem?: string }> }) {
  const me = await claims();
  if (!me) redirect("/sign-in");
  return (
    <main className="alone">
      <p className="mark">Refinery</p><h1>Name your workspace</h1>
      <p className="lede">Usually the company name. You become its owner. If a colleague already has one, ask them to invite {me.email ?? "you"} instead.</p>
      <form action={createOrg} className="stack"><label>Workspace name<input name="name" required maxLength={120} autoComplete="organization" /></label>
        {(await searchParams).problem && <p role="alert" className="problem">Give the workspace a name of up to 120 characters.</p>}<button className="primary wide">Create workspace</button></form>
      <form action={signOut}><button className="quiet">Sign out</button></form>
    </main>
  );
}
