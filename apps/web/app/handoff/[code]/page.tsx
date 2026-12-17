import type { Metadata } from 'next';
import { Redeem } from './Redeem';

export const metadata: Metadata = { title: 'Continue playing', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <Redeem code={code} />;
}
