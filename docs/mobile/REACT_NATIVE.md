# React Native readiness (PRF-006)

Joyloop has no native app yet. This note records what is ready for a React Native shell built on
`react-native-webview`, and what was tested. Building and publishing an app (store accounts, review, signing) needs
the owner's approval.

## The site in a WebView

- The portal is a normal responsive site and PWA; the app loads it in one WebView.
- `components/NativeShell.tsx` detects `window.ReactNativeWebView` and posts JSON messages to the app:
  `{ protocol: 'joyloop-app/1', type: 'route', path, title }` on every page change and `{ type: 'score', game }` when a
  score is saved, so the app can show its own back button and share sheet. It also sets `html[data-native]`.
- Games still run in the sandboxed iframe on the separate games origin, as in a browser.

Recommended WebView settings: `javaScriptEnabled`, `domStorageEnabled`, `allowsInlineMediaPlayback`,
`mediaPlaybackRequiresUserAction={false}` (game sound starts only after a tap anyway), `setSupportMultipleWindows={false}`,
`allowsBackForwardNavigationGestures` on iOS, and `onShouldStartLoadWithRequest` that opens links to other sites in the
system browser. Sign-in uses first-party cookies on the site's own domain, so no third-party cookie setting is needed.

## A single game in an app

`node scripts/export.mjs <game> --bridge=react-native` (in games/) builds a game that talks to the app directly:
events go out through `window.ReactNativeWebView.postMessage` as `{ protocol: 'joyloop-bridge/1', event, data }` and the
app sends `{ protocol: 'joyloop-bridge/1', command: 'pause' | 'resume' | 'mute' | 'unmute' }` back with `postMessage`.
Saves stay on the device.

## What was tested

- SDK unit test: the React Native bridge sends events and accepts commands (packages/sdk/test/bridge.test.ts).
- E2E: the portal in an Android WebView user agent on a phone-sized screen, with a stand-in `ReactNativeWebView`,
  sends route and score messages and plays a game (tests/e2e/portal.spec.ts, "React Native WebView").
- Not tested: a real device or emulator running a React Native app (none in this environment).
