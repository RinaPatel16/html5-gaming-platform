// Stand-in for Unity's framework script. Unity merges .jslib plugins into this file; the kit's Joyloop.jslib is put in
// place of the marker below, exactly as shipped.
var unityFramework = (function () {
  var LibraryManager = { library: {} };
  function mergeInto(target, source) { for (var k in source) target[k] = source[k]; }
  /*JSLIB*/
  var lib = LibraryManager.library;
  // Stands in for the JoyloopPlatform C# component and a game that uses it.
  var csharp = {
    OnPlatformInit: function (arg) { var p = arg.split(':'); if (!/^\d+$/.test(p[0]) || !p[1]) throw new Error('bad run ' + arg); lib.JoyloopStart(); lib.JoyloopScore(3); },
    OnPlatformRestart: function (arg) { csharp.OnPlatformInit(arg); },
    OnPlatformPause: function () { lib.JoyloopPaused(); },
    OnPlatformResume: function () { lib.JoyloopResumed(); }
  };
  return {
    env: lib,
    boot: function (instance) {
      // Start() of the component runs on a later frame and calls JoyloopInit through WebAssembly.
      setTimeout(function () { instance.exports.main(); }, 50);
      return { SendMessage: function (obj, method, arg) { if (obj !== 'JoyloopPlatform' || !csharp[method]) throw new Error('SendMessage: no ' + obj + '.' + method); csharp[method](arg); } };
    }
  };
})();
