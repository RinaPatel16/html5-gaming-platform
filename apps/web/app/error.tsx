'use client';
export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="card" role="alert" style={{ maxWidth: 520 }}>
      <h1>Something went wrong</h1>
      <p>We couldn&apos;t load this page. It&apos;s probably temporary.</p>
      <button className="btn" onClick={reset}>Try again</button>
    </div>
  );
}
