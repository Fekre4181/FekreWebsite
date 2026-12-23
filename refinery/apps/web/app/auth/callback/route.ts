import { type NextRequest, NextResponse } from "next/server";
import { hasSupabase, supabase } from "@/server/session";
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const ok = code && hasSupabase() && !(await (await supabase()).auth.exchangeCodeForSession(code)).error;
  return NextResponse.redirect(new URL(ok ? "/" : "/sign-in?problem=link", process.env.REFINERY_URL ?? request.nextUrl.origin));
}
