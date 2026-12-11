import Link from 'next/link';
export default function NotFound() {
  return (
    <div className="card" style={{ maxWidth: 520 }}>
      <h1>Page not found</h1>
      <p>That page doesn&apos;t exist or the game is no longer available.</p>
      <div className="row"><Link className="btn" href="/games">Browse games</Link><Link className="btn secondary" href="/surprise">Surprise me</Link></div>
    </div>
  );
}
