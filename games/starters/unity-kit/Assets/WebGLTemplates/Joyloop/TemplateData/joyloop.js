// Joyloop WebGL template script. It creates the SDK straight away, so the session from the platform is
// never missed while Unity is still loading, then passes it to the JoyloopPlatform component once that
// component calls JoyloopInit() from its Start().
(function () {
  var canvas = document.getElementById('unity-canvas');
  var d = canvas.dataset;
  var sdk = new JoyloopSDK.H5Game();
  var unity = null, connected = false, session = null, started = false, queue = [];

  function flush() {
    if (!unity || !connected) return;
    if (session) { sdk.ready(['pause', 'score']); session = null; }
    queue.splice(0).forEach(function (m) { unity.SendMessage('JoyloopPlatform', m[0], m[1]); });
  }
  function toUnity(method, arg) { queue.push([method, arg]); flush(); }
  function run(p) { return (p.seed >>> 0) + ':' + p.mode; }

  sdk.on('init', function (p) { session = p; started = true; toUnity('OnPlatformInit', run(p)); });
  sdk.on('restart', function (p) { toUnity('OnPlatformRestart', run(p)); });
  sdk.on('pause', function () { toUnity('OnPlatformPause', ''); });
  sdk.on('resume', function () { toUnity('OnPlatformResume', ''); });

  window.joyloop = { sdk: sdk, connect: function () { connected = true; flush(); } };

  var loader = document.createElement('script');
  loader.src = d.loader;
  loader.onload = function () {
    createUnityInstance(canvas, {
      dataUrl: d.data, frameworkUrl: d.framework, codeUrl: d.code, streamingAssetsUrl: 'StreamingAssets',
      companyName: d.company, productName: d.product, productVersion: d.version
    }, function (progress) {
      if (started) sdk.loading(progress); // the platform takes messages once the session exists
    }).then(function (instance) { unity = instance; flush(); })
      .catch(function (e) { console.error('Unity did not start:', e); sdk.error('unity-load', String(e).slice(0, 180), true); });
  };
  document.body.appendChild(loader);
})();
