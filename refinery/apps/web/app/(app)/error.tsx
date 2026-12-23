"use client";
export default function Failed({ reset }: { error: Error; reset: () => void }) {
  return <div className="empty tall" role="alert"><h1>This page could not load</h1><p>The database did not answer. Nothing in your CRM is affected.</p><button className="primary" onClick={reset}>Try again</button></div>;
}
