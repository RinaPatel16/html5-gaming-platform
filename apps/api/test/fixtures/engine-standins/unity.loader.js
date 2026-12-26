// Stand-in for Unity's loader: the same browser steps, none of Unity's code.
window.createUnityInstance = function (canvas, config, onProgress) {
  onProgress(0.1);
  return fetch(config.frameworkUrl).then(function (r) { return r.text(); }).then(function (src) {
    return new Promise(function (ok, no) {
      var s = document.createElement('script');
      s.src = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      s.onload = ok; s.onerror = function () { no(new Error('framework script blocked')); };
      document.body.appendChild(s);
    });
  }).then(function () { return fetch(config.dataUrl); }).then(function (r) { return r.arrayBuffer(); }).then(function (data) {
    if (data.byteLength !== 4096) throw new Error('data file damaged');
    onProgress(0.6);
    return WebAssembly.instantiateStreaming(fetch(config.codeUrl), { env: unityFramework.env });
  }).then(function (w) { onProgress(1); return unityFramework.boot(w.instance); });
};
