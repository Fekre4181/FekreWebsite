const full = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
/** Rendered on the server only, so the words never disagree with the browser's clock. */
export function ago(iso: string): string {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${full.format(new Date(iso))} UTC`;
}
export const num = (n: number) => n.toLocaleString("en-GB");
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const RUN: Record<string, string> = { queued: "Waiting to start", planning: "Planning", running: "Checking", waiting: "Waiting", succeeded: "Done", stopped: "Stopped", failed: "Partly failed" };
