// Joyloop platform script for Construct 3.
// Add this file and h5-sdk-v1.mjs to your project's Scripts folder, and set this file's purpose to "Main script".
// Project properties > Advanced: set "Use worker" to No, because the SDK talks to the platform page through the window.
import { H5Game } from "./h5-sdk-v1.mjs";

const sdk = new H5Game();
let runtime = null, session = null;

function deliver() {
  if (!runtime || !session) return;
  const p = session; session = null;
  sdk.ready(["pause", "score"]);
  // Make an event sheet function called "JoyloopRun" with two parameters (seed: number, mode: string).
  runtime.callFunction("JoyloopRun", p.seed >>> 0, p.mode);
}

sdk.on("init", (p) => { session = p; deliver(); });
sdk.on("restart", (p) => { if (runtime) runtime.callFunction("JoyloopRun", p.seed >>> 0, p.mode); });
sdk.on("pause", () => { if (runtime) runtime.timeScale = 0; sdk.paused(); });
sdk.on("resume", () => { if (runtime) runtime.timeScale = 1; sdk.resumed(); });

// Call these from "Run JavaScript" (script) actions in your event sheets, for example: joyloop.score(runtime.globalVars.Score)
globalThis.joyloop = {
  start: () => sdk.start(),
  score: (score) => sdk.score(score),
  gameOver: (score, durationMs) => sdk.gameOver({ score, durationMs }),
};

runOnStartup(async (r) => { runtime = r; deliver(); });
