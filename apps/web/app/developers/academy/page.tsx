import type { Metadata } from 'next';
import { GAMES_ORIGIN } from '@/lib/config';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Developer academy', description: 'How to make an HTML5 game for the platform: starter games for JavaScript and Phaser, the SDK, the rules, and guides for Construct and Unity.', alternates: await alt('/developers/academy') };
}

const Code = ({ children }: { children: string }) => <pre style={{ overflowX: 'auto', background: 'var(--panel, #11182a)', padding: 12, borderRadius: 8 }}><code>{children}</code></pre>;

/** Developer academy (DEV-014): tutorials and examples. The two starters are certified by the automated tests; the Construct and Unity guides are not tested with those tools yet and say so. */
export default function Page() {
  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <h1>Developer academy</h1>
      <p>Everything you need to put an HTML5 game on the platform. Start from a working example, test it in the <a href="/developers/inspector">SDK inspector</a>, then upload it in the <a href="/developers">developer portal</a>.</p>
      <nav aria-label="On this page"><ul><li><a href="#start">1. Start from an example</a></li><li><a href="#rules">2. The rules every build follows</a></li><li><a href="#sdk">3. The SDK</a></li><li><a href="#phaser">4. Phaser</a></li><li><a href="#construct">5. Construct</a></li><li><a href="#unity">6. Unity WebGL</a></li><li><a href="#release">7. Review and release</a></li></ul></nav>

      <section id="start" aria-labelledby="a-start"><h2 id="a-start">1. Start from an example</h2>
        <p>Both examples are a complete 20-second game (Star Catch). They pass our file checks and browser certification exactly as you download them; our automated tests check that on every change.</p>
        <ul>
          <li><a href={`${GAMES_ORIGIN}/starters/plain-js.zip`} data-testid="starter-plain">Plain JavaScript starter (.zip, about 6 KB)</a></li>
          <li><a href={`${GAMES_ORIGIN}/starters/phaser.zip`} data-testid="starter-phaser">Phaser 3 starter (.zip, includes Phaser 3.90, MIT licence)</a></li>
        </ul>
        <p>To try one before changing anything, paste <code>{`${GAMES_ORIGIN}/starters/plain-js/index.html`}</code> into the SDK inspector. To work on it, unzip it, serve the folder (for example <code>npx serve .</code>) and load <code>http://localhost:3000/index.html</code> in the inspector.</p>
      </section>

      <section id="rules" aria-labelledby="a-rules"><h2 id="a-rules">2. The rules every build follows</h2>
        <ul>
          <li>A .zip with <code>index.html</code> at the top (one wrapping folder is fine). Up to 25 MB zipped, 500 files, 100 MB unpacked.</li>
          <li>Everything is inside the zip: <strong>no scripts or requests to other sites</strong>. Copy libraries, fonts and the SDK into the build.</li>
          <li>Web files only: HTML, JavaScript, CSS, JSON, images, audio, video, fonts, WebAssembly and data files. No executables, archives or hidden files.</li>
          <li>Add <code>thumb.svg</code>, <code>thumb.png</code>, <code>thumb.webp</code> or <code>thumb.jpg</code> (4:3) for your game card.</li>
          <li>Fit a 360 px wide phone screen, pause when asked, and don&apos;t log errors. Certification checks these in a real browser.</li>
          <li>Use the seed the platform gives you for anything random, so a run can be checked.</li>
          <li>No gambling, real-money play, loot boxes or paid random rewards. Say honestly whether you used AI tools; players see it.</li>
        </ul>
      </section>

      <section id="sdk" aria-labelledby="a-sdk"><h2 id="a-sdk">3. The SDK</h2>
        <p>Download <a href={`${GAMES_ORIGIN}/sdk/h5-sdk-v1.js`}>h5-sdk-v1.js</a>, put it in your build (for example as <code>sdk/h5-sdk-v1.js</code>) and load it before your game. It works on its own too: opened outside the platform it starts a practice session by itself, so your game has one code path.</p>
        <Code>{`const sdk = new JoyloopSDK.H5Game();

sdk.on('init', (p) => startRun(p.seed, p.mode));   // a session starts: p.seed, p.mode, p.muted, p.locale
sdk.on('restart', (p) => startRun(p.seed, p.mode));
sdk.on('pause', () => { pauseEverything(); sdk.paused(); });
sdk.on('resume', () => { resumeEverything(); sdk.resumed(); });
sdk.on('settings', (s) => setMuted(s.muted));

sdk.ready(['pause', 'score', 'touch']);   // what your game supports
sdk.start();                              // a run begins
sdk.score(120);                           // live score (optional)
sdk.gameOver({ score: 120, durationMs: 45000 });   // the run ends`}</Code>
        <h3>Platform services</h3>
        <p>Declare <code>identity</code> or <code>data</code> in <code>ready()</code> first. Your game never sees the player&apos;s account or the platform&apos;s keys.</p>
        <Code>{`// Who is playing: a signed token for this game only. Send it to your own server and check it there
// with POST /api/v1/dev-api/identity/verify and your server key. playerId is different in every game.
const me = await sdk.identity();          // { token, playerId, name, guest }

// Small values kept for this player and this game: 50 keys, 4 KB each, 64 KB in all.
await sdk.data.set('progress', { level: 3 });
const progress = await sdk.data.get('progress');

// Two-player relay rooms (declare 'multiplayer'): send moves with sdk.move(n), draw the state from
// sdk.on('room', state). When the game ends, both players report the result; it counts only if they agree.
await sdk.reportResult(0);                 // seat 0 won (1 = seat 1, -1 = draw)`}</Code>
      </section>

      <section id="phaser" aria-labelledby="a-phaser"><h2 id="a-phaser">4. Phaser</h2>
        <p>Copy <code>phaser.min.js</code> into the build (the starter has it in <code>lib/</code>). Create the game inside <code>sdk.on(&apos;init&apos;)</code>, use <code>new Phaser.Math.RandomDataGenerator([String(seed)])</code> for randomness, and set <code>autoFocus: false</code>: the game runs in a frame and must not grab focus before the player taps. Pause with <code>game.loop.sleep()</code> and resume with <code>game.loop.wake()</code>.</p>
      </section>

      <section id="construct" aria-labelledby="a-construct"><h2 id="a-construct">5. Construct</h2>
        <p className="notice">This guide follows the SDK; we have not yet tested it with a Construct export.</p>
        <p>Add <code>h5-sdk-v1.js</code> to the project&apos;s Scripts folder and set its purpose to &quot;Imports for events&quot; (or load it from your main script). In your main script create the SDK once, call <code>sdk.ready([...])</code> when the first layout starts and call <code>sdk.start()</code>, <code>sdk.score()</code> and <code>sdk.gameOver()</code> from &quot;Run JavaScript&quot; actions in your event sheets. Export with <strong>Web (HTML5)</strong> and zip the exported folder. Turn off any option that loads files from other sites.</p>
      </section>

      <section id="unity" aria-labelledby="a-unity"><h2 id="a-unity">6. Unity WebGL</h2>
        <p className="notice">This guide follows the SDK; we have not yet tested it with a Unity build.</p>
        <p>In Player Settings, set Publishing Settings &gt; Compression Format to <strong>Disabled</strong> (the platform does not serve .br or .gz files). Add the SDK script to the WebGL template&apos;s <code>index.html</code>, and a <code>.jslib</code> plugin so C# can call it:</p>
        <Code>{`// Assets/Plugins/WebGL/Platform.jslib
mergeInto(LibraryManager.library, {
  PlatformReady: function () { window.platformSdk = new JoyloopSDK.H5Game(); window.platformSdk.ready(['pause', 'score']); },
  PlatformStart: function () { window.platformSdk.start(); },
  PlatformGameOver: function (score, ms) { window.platformSdk.gameOver({ score: score, durationMs: ms }); }
});`}</Code>
        <p>Declare them in C# with <code>[DllImport(&quot;__Internal&quot;)]</code>. Unity builds are often large: the limit is 25 MB zipped and 15 MB loaded before the game is ready.</p>
      </section>

      <section id="release" aria-labelledby="a-release"><h2 id="a-release">7. Review and release</h2>
        <ol>
          <li>Upload the zip. File checks run straight away.</li>
          <li>Run certification: your game is opened in a real browser, on a desktop and a 360 px screen.</li>
          <li>Submit for review. A person checks rights, content and controls; you get clear reasons if something needs changing, and you can appeal.</li>
          <li>Preview it, share playtest links, or run an audience test with players who opted in.</li>
          <li>Release to 5%, 25%, 50% or everyone. If loads start failing, a staged release stops by itself, and you can roll back in one step.</li>
        </ol>
      </section>
    </div>
  );
}
