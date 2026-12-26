import type { Metadata } from 'next';
import { GAMES_ORIGIN } from '@/lib/config';
import { alt } from '@/lib/locale-server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: 'Developer academy', description: 'How to make an HTML5 game for the platform: starter games for JavaScript and Phaser, the SDK, the rules, and guides for Construct and Unity.', alternates: await alt('/developers/academy') };
}

const Code = ({ children }: { children: string }) => <pre style={{ overflowX: 'auto', background: 'var(--panel, #11182a)', padding: 12, borderRadius: 8 }}><code>{children}</code></pre>;

/** Developer academy (DEV-014): tutorials and examples. The two starters are certified by the automated tests; the Construct and Unity kits are certified in stand-in builds, not yet in real exports, and the page says so. */
export default function Page() {
  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <h1>Developer academy</h1>
      <p>Everything you need to put an HTML5 game on the platform. Start from a working example, test it in the <a href="/developers/inspector">SDK inspector</a>, then upload it in the <a href="/developers">developer portal</a>.</p>
      <nav aria-label="On this page"><ul><li><a href="#start">1. Start from an example</a></li><li><a href="#rules">2. The rules every build follows</a></li><li><a href="#sdk">3. The SDK</a></li><li><a href="#phaser">4. Phaser</a></li><li><a href="#construct">5. Construct 3</a></li><li><a href="#unity">6. Unity WebGL</a></li><li><a href="#release">7. Review and release</a></li></ul></nav>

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
        <p>Download <a href={`${GAMES_ORIGIN}/sdk/h5-sdk-v1.js`}>h5-sdk-v1.js</a>, put it in your build (for example as <code>sdk/h5-sdk-v1.js</code>) and load it before your game. It works on its own too: opened outside the platform it starts a practice session by itself, so your game has one code path. For engines whose scripts are modules, use <a href={`${GAMES_ORIGIN}/sdk/h5-sdk-v1.mjs`}>h5-sdk-v1.mjs</a> and <code>{'import { H5Game } from "./h5-sdk-v1.mjs"'}</code>. Create the SDK as early as you can; if your engine starts after the page has loaded, the SDK asks the platform for the session again, so nothing is missed.</p>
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

      <section id="construct" aria-labelledby="a-construct"><h2 id="a-construct">5. Construct 3</h2>
        <p className="notice">Tested with a stand-in build that loads the same way as a Construct export (its scripts start after the page has loaded, as modules). Not yet tested with a project exported from Construct.</p>
        <p>Download the <a href={`${GAMES_ORIGIN}/starters/construct-kit.zip`} data-testid="kit-construct">Construct kit (.zip)</a>. It has <code>joyloop.js</code> and the SDK as a module, <code>h5-sdk-v1.mjs</code>.</p>
        <ol>
          <li>Add both files to the project&apos;s Scripts folder and set the purpose of <code>joyloop.js</code> to <strong>Main script</strong>.</li>
          <li>Project properties &gt; Advanced: set <strong>Use worker</strong> to <strong>No</strong>. In a worker there is no page window, and the SDK needs it to talk to the platform.</li>
          <li>Make an event sheet function <code>JoyloopRun</code> with parameters <code>seed</code> (number) and <code>mode</code> (string), and start your run there. Use the seed for anything random.</li>
          <li>In script actions, call <code>joyloop.start()</code>, <code>joyloop.score(runtime.globalVars.Score)</code> and <code>joyloop.gameOver(score, durationMs)</code>. Pausing sets the time scale to 0 for you.</li>
          <li>Export with <strong>Web (HTML5)</strong>, zip the exported folder and upload it.</li>
        </ol>
      </section>

      <section id="unity" aria-labelledby="a-unity"><h2 id="a-unity">6. Unity WebGL (2020.1 or later)</h2>
        <p className="notice">Tested with a stand-in build that has the same files and loading steps as a Unity export (a loader, a framework script started from a blob: address, a data file and WebAssembly). Not yet tested with a build made in the Unity Editor.</p>
        <p>Download the <a href={`${GAMES_ORIGIN}/starters/unity-kit.zip`} data-testid="kit-unity">Unity kit (.zip)</a>. It has a WebGL template with the SDK, a <code>.jslib</code> plugin and a <code>JoyloopPlatform</code> component.</p>
        <ol>
          <li>Copy the kit&apos;s <code>Assets</code> folder into your project, and choose the <strong>Joyloop</strong> WebGL template in Player Settings.</li>
          <li>Publishing Settings: <strong>Compression Format: Disabled</strong> and <strong>Decompression Fallback</strong> off. The platform serves files as they are and does not take .unityweb, .br or .gz files.</li>
          <li>Add the <code>JoyloopPlatform</code> component to one object in your first scene. Start a run when <code>RunRequested(seed, mode)</code> fires, and call <code>RunStarted()</code>, <code>ReportScore(score)</code> and <code>GameOver(score, durationMs)</code>. Pausing sets the time scale to 0 and pauses audio for you.</li>
          <li>Build, zip the build folder and upload it. Keep it under 25 MB zipped and 15 MB loaded before the game is ready.</li>
        </ol>
        <p>Why a template: the games site runs only script files from your build, so Unity&apos;s default template (which has a script written inside the page) won&apos;t start. The Joyloop template uses script files only, and creates the SDK before Unity loads, so the session is not missed.</p>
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
