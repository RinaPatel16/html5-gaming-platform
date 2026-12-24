import type { Metadata } from 'next';
import { SecurityReportForm } from '@/components/SecurityReportForm';
import { alt } from '@/lib/locale-server';
export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Report a security problem', description: 'How to report a security vulnerability responsibly.', alternates: await alt('/security') };
}
export default function Page() {
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <h1>Report a security problem</h1>
      <p>If you think you have found a security problem on this site, please tell us privately first. We will look at every report and fix confirmed problems as quickly as we can.</p>
      <h2>Please</h2>
      <ul>
        <li>Only test against your own accounts and data.</li>
        <li>Don&apos;t access, change or delete other people&apos;s data, and stop if you see any.</li>
        <li>Don&apos;t run denial-of-service, spam or social-engineering tests.</li>
        <li>Give us reasonable time to fix the problem before you talk about it publicly.</li>
      </ul>
      <h2>Our promise</h2>
      <p>If you follow these rules in good faith, we will not take legal action against you for your research, we will keep you updated if you leave a way to contact you, and we will credit you if you want. We do not have a paid bug bounty yet; we will announce one here if that changes.</p>
      <SecurityReportForm />
      <p className="small muted">Machine-readable details: <a href="/.well-known/security.txt">/.well-known/security.txt</a></p>
    </div>
  );
}
