// Joyloop platform calls for Unity WebGL. Unity merges this file into the build's framework script.
// The SDK itself is created early by TemplateData/joyloop.js (part of the Joyloop WebGL template).
mergeInto(LibraryManager.library, {
  JoyloopInit: function () { window.joyloop.connect(); },
  JoyloopStart: function () { window.joyloop.sdk.start(); },
  JoyloopScore: function (score) { window.joyloop.sdk.score(score); },
  JoyloopGameOver: function (score, durationMs) { window.joyloop.sdk.gameOver({ score: score, durationMs: durationMs }); },
  JoyloopPaused: function () { window.joyloop.sdk.paused(); },
  JoyloopResumed: function () { window.joyloop.sdk.resumed(); }
});
