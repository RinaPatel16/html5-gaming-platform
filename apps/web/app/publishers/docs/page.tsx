import type { Metadata } from 'next';
import Link from 'next/link';
import { SITE_URL, API_URL } from '@/lib/config';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Publisher integration guide', description: 'How to embed Joyloop games, call the partner API, check webhook signatures and use the sandbox.', alternates: await alt('/publishers/docs') };
}

/** Partner documentation (MKT-009). */
export default function PublisherDocs() {
  return (
    <article className="stack prose">
      <h1>Publisher integration guide</h1>
      <p>This guide covers the four ways to offer Joyloop games: embeds, the partner API, webhooks and QR launch codes. Start in the <Link href="/publishers">publisher portal</Link>.</p>

      <h2>1. Sandbox first</h2>
      <p>New publisher accounts can use everything in sandbox mode straight away: sandbox keys (30 requests a minute), up to 3 games, and embeds on <code>http://localhost</code> only. Once we verify your business, create live keys (120 requests a minute) and add your real sites.</p>

      <h2>2. Embed a game or your list</h2>
      <p>Add your site to <em>Sites allowed to embed</em>. Browsers refuse the embed on any other site.</p>
      <pre><code>{`<iframe src="${SITE_URL}/embed/YOUR-NAME/GAME-SLUG"
        width="800" height="600" title="Game title"
        allow="fullscreen; gamepad; autoplay"></iframe>`}</code></pre>
      <p>Your whole list: <code>{SITE_URL}/embed/YOUR-NAME</code>. Embedded games run in practice mode, show no ads and need no sign-in.</p>

      <h2>3. Partner API</h2>
      <p>Call it from your server with a secret key in the <code>X-Api-Key</code> header. Never put a secret key in a web page or app.</p>
      <pre><code>{`curl -H "X-Api-Key: jl_live_…" ${API_URL}/api/v1/partner/v1/games?limit=50`}</code></pre>
      <ul>
        <li><code>GET /partner/v1/games</code> (scope <code>catalogue:read</code>): the games you offer. Filters: <code>language</code>, <code>updatedSince</code> (ISO time), <code>limit</code>, <code>offset</code>.</li>
        <li><code>GET /partner/v1/games/&#123;slug&#125;</code>: one game with description, how to play and controls.</li>
        <li><code>GET /partner/v1/analytics?days=30</code> (scope <code>analytics:read</code>): daily embed loads, games started and QR launches.</li>
      </ul>
      <p>Each game lists its devices, controls, languages, age rating, accessibility features, size, territories it may be offered in, and its embed and launch addresses. Over the limit you get <code>429</code> with <code>Retry-After</code>. Respect the territories: offer a game only where it is allowed.</p>

      <h2>4. Webhooks</h2>
      <p>Events: <code>game.added</code> (a new game is available), <code>game.updated</code> and <code>game.removed</code> (for games you offer), and <code>test</code>. We retry failed deliveries up to 5 times with growing gaps, and pause a webhook after 20 failures in a row. Only https addresses on the public internet are accepted.</p>
      <p>Check every delivery: the <code>Joyloop-Signature</code> header is <code>t=TIMESTAMP, v1=HEX</code>, where HEX is the HMAC-SHA256 of <code>TIMESTAMP.BODY</code> with your signing secret. Refuse old timestamps.</p>
      <pre><code>{`const [, t, v1] = /^t=(\\d+), v1=([0-9a-f]{64})$/.exec(req.headers['joyloop-signature']);
const ok = crypto.timingSafeEqual(Buffer.from(v1, 'hex'),
  crypto.createHmac('sha256', SECRET).update(\`\${t}.\${rawBody}\`).digest());
if (!ok || Date.now() / 1000 - Number(t) > 300) return res.status(400).end();`}</code></pre>

      <h2>5. QR instant launch, TV and kiosk</h2>
      <p>Each game you offer has a QR code in the portal. It opens <code>{SITE_URL}/launch/YOUR-NAME/GAME-SLUG</code>, which starts the game and counts a launch. For big screens use <Link href="/tv">TV mode</Link> (remote and keyboard friendly) or <Link href="/kiosk">kiosk mode</Link> (touch, no sign-in, returns to the start after 3 idle minutes; add <code>?collection=SLUG</code> to show one collection).</p>

      <h2>Rules</h2>
      <ul>
        <li>Only games whose rights allow distribution can be offered. If rights change, the game leaves your list and you get <code>game.removed</code>.</li>
        <li>No real-money gaming, betting or paid random rewards around the games.</li>
        <li>Do not change, wrap in ads, or rebrand the games. The publisher terms are a draft until legal review.</li>
      </ul>
    </article>
  );
}
