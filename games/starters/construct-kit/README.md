# Joyloop kit for Construct 3

1. Add `joyloop.js` and `h5-sdk-v1.mjs` (both in this kit) to the project's Scripts folder.
   Set the purpose of `joyloop.js` to **Main script**.
2. Project properties > Advanced: set **Use worker** to **No**.
3. Make an event sheet function `JoyloopRun` with parameters `seed` (number) and `mode` (string). Start your run there,
   and use the seed for anything random.
4. In script actions call `joyloop.start()`, `joyloop.score(score)` and `joyloop.gameOver(score, durationMs)`.
5. Export with **Web (HTML5)**, zip the exported folder and upload it in the developer portal.

The kit has been tested with stand-in builds that load the same way as a Construct export (the script starts after the
page has loaded, as a module), not yet with a build exported from Construct.
