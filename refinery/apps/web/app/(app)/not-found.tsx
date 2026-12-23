import Link from "next/link";
export default function NotFound() { return <div className="empty tall"><h1>That isn’t here</h1><p>It may have been removed, or belong to another workspace.</p><Link className="button" href="/">Go home</Link></div>; }
