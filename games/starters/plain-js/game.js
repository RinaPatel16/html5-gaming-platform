// Star Catch: a complete starter game for the platform SDK. Tap the star before it moves.
// Every platform call is marked with "SDK:" so you can find them in your own game.
(function () {
  var sdk = new JoyloopSDK.H5Game(); // SDK: reads ?host= from the address and talks only to the platform.
  var canvas = document.getElementById('c'), ctx = canvas.getContext('2d');
  var scoreEl = document.getElementById('score'), timeEl = document.getElementById('time');
  var state = { running: false, paused: false, score: 0, left: 20, star: { x: 0, y: 0, r: 28 }, startedAt: 0, rng: null };

  // A small seeded random generator: the platform gives every run a seed, so a run can be checked later.
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function resize() { canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio; }
  function moveStar() { var s = state.star, m = s.r * devicePixelRatio * 1.5; s.x = m + state.rng() * (canvas.width - 2 * m); s.y = m + state.rng() * (canvas.height - 2 * m); }
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    var s = state.star, r = s.r * devicePixelRatio;
    ctx.fillStyle = '#ffd24a'; ctx.beginPath();
    for (var i = 0; i < 10; i++) { var a = Math.PI / 5 * i - Math.PI / 2, d = i % 2 ? r * 0.45 : r; ctx.lineTo(s.x + Math.cos(a) * d, s.y + Math.sin(a) * d); }
    ctx.fill();
  }
  function start(p) {
    state.rng = mulberry32(p.seed); state.score = 0; state.left = 20; state.running = true; state.paused = false; state.startedAt = performance.now();
    scoreEl.textContent = '0'; moveStar(); draw();
    sdk.start(); // SDK: the run has begun.
  }
  function end() {
    state.running = false;
    sdk.gameOver({ score: state.score, durationMs: Math.round(performance.now() - state.startedAt) }); // SDK: final score; the platform decides what counts.
  }

  canvas.addEventListener('pointerdown', function (e) {
    if (!state.running || state.paused) return;
    var s = state.star, dx = e.clientX * devicePixelRatio - s.x, dy = e.clientY * devicePixelRatio - s.y;
    if (dx * dx + dy * dy <= Math.pow(s.r * devicePixelRatio * 1.3, 2)) { state.score++; scoreEl.textContent = state.score; sdk.score(state.score); moveStar(); draw(); } // SDK: live score
  });
  setInterval(function () {
    if (!state.running || state.paused) return;
    state.left--; timeEl.textContent = state.left;
    if (state.left <= 0) end();
  }, 1000);

  var announced = false;
  sdk.on('init', function (p) {                                       // SDK: the platform starts a session (or the SDK does, when you open the file on its own).
    if (!announced) { sdk.ready(['pause', 'score', 'touch']); announced = true; } // SDK: say what the game supports, once the session exists.
    resize(); start(p);
  });
  sdk.on('restart', function (p) { start(p); });
  sdk.on('pause', function () { state.paused = true; sdk.paused(); });   // SDK: the tab was hidden or an ad is playing.
  sdk.on('resume', function () { state.paused = false; sdk.resumed(); });
  addEventListener('resize', function () { resize(); draw(); });
  resize();
})();
