import type { Metadata } from 'next';
import Link from 'next/link';
import { getJson } from '@/lib/server-api';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Performance Lab', description: 'How big each game is to download and, once there is enough real data, how fast it loads for players.', alternates: await alt('/performance') };
}
export const revalidate = 300;

interface Row { slug: string; title: string; downloadBytes: number | null; loads7d: number; avgLoadMs: number | null; successRate: number | null }

/** Performance Lab (INN-013): measured numbers only. Load times appear once a game has enough real loads. */
export default async function Page() {
  let data: { minLoads: number; items: Row[] } | null = null;
  try { data = await getJson('/performance', 300); } catch { data = null; }
  return (
    <>
      <h1>Performance Lab</h1>
      <p className="muted">Download size is measured when each game is built. Load time and success rate come from real players&apos; anonymous load reports over the last 7 days, and only appear once a game has at least {data?.minLoads ?? 20} loads. Nothing here is estimated.</p>
      {!data ? <div className="notice warn" role="alert">Performance data is unavailable right now.</div> : (
        <div style={{ overflowX: "auto" }}><table className="table">
          <caption className="sr-only">Game performance</caption>
          <thead><tr><th scope="col">Game</th><th scope="col">Download</th><th scope="col">Loads (7 days)</th><th scope="col">Average load</th><th scope="col">Loaded successfully</th></tr></thead>
          <tbody>{data.items.map((r) => (
            <tr key={r.slug}>
              <th scope="row"><Link href={`/game/${r.slug}`}>{r.title}</Link></th>
              <td>{r.downloadBytes === null ? '—' : `${(r.downloadBytes / 1024).toFixed(1)} KB`}</td>
              <td>{r.loads7d}</td>
              <td>{r.avgLoadMs === null ? 'Not enough data' : `${r.avgLoadMs} ms`}</td>
              <td>{r.successRate === null ? 'Not enough data' : `${r.successRate}%`}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      <p className="small">Our page-speed budget and test results are in the <Link href="/roadmap">roadmap</Link>.</p>
    </>
  );
}
