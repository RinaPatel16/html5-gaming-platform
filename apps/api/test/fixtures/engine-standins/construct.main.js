// Stand-in for the Construct runtime: it starts after the page has loaded, reads the project data, starts a worker,
// then imports the project's main script (the kit's joyloop.js, as shipped) and runs its runOnStartup callbacks.
const startup = [];
globalThis.runOnStartup = (f) => startup.push(f);
addEventListener('load', async () => {
  await new Promise((r) => setTimeout(r, 300));
  const data = await (await fetch('data.json')).json();
  const worker = new Worker('workermain.js');
  await new Promise((r) => { worker.onmessage = r; worker.postMessage('ping'); });
  await import(new URL(data.mainScript, document.baseURI).href);
  const runtime = {
    globalVars: { Score: 0 }, timeScale: 1,
    // The event sheet function JoyloopRun(seed, mode): starts the run and reports a score.
    callFunction(name, seed, mode) {
      if (name !== 'JoyloopRun' || typeof seed !== 'number' || typeof mode !== 'string') throw new Error('bad call ' + name);
      globalThis.joyloop.start(); runtime.globalVars.Score = 5; globalThis.joyloop.score(runtime.globalVars.Score);
    },
  };
  for (const f of startup) await f(runtime);
});
