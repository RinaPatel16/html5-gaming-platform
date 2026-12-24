// Star Catch for Phaser 3: the same starter as the plain JavaScript one, using a Phaser scene.
// Platform calls are marked with "SDK:".
var sdk = new JoyloopSDK.H5Game(); // SDK
var session = null;

class Play extends Phaser.Scene {
  constructor() { super('play'); }
  create() {
    this.score = 0; this.left = 20; this.startedAt = performance.now(); this.over = false;
    this.rng = new Phaser.Math.RandomDataGenerator([String(session.seed)]); // the platform's seed, so runs can be checked
    this.hud = this.add.text(12, 8, '', { fontFamily: 'system-ui, sans-serif', fontSize: '18px', color: '#ffffff' });
    this.star = this.add.star(0, 0, 5, 14, 30, 0xffd24a).setInteractive({ useHandCursor: true });
    this.star.on('pointerdown', () => { if (this.over) return; this.score++; sdk.score(this.score); this.moveStar(); this.updateHud(); }); // SDK: live score
    this.time.addEvent({ delay: 1000, loop: true, callback: () => { if (this.over) return; this.left--; this.updateHud(); if (this.left <= 0) this.finish(); } });
    this.moveStar(); this.updateHud();
    sdk.start(); // SDK
  }
  moveStar() { const w = this.scale.width, h = this.scale.height; this.star.setPosition(this.rng.between(40, w - 40), this.rng.between(60, h - 40)); }
  updateHud() { this.hud.setText('Score: ' + this.score + ' · ' + this.left + ' s'); }
  finish() { this.over = true; sdk.gameOver({ score: this.score, durationMs: Math.round(performance.now() - this.startedAt) }); } // SDK
}

var game = null;
sdk.on('init', function (p) {
  session = p;
  if (!game) sdk.ready(['pause', 'score', 'touch']); // SDK: once the session exists
  if (!game) game = new Phaser.Game({ type: Phaser.AUTO, backgroundColor: '#0b1020', scale: { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' }, scene: [Play], audio: { noAudio: true },
    autoFocus: false }); // the game runs in a frame: don't grab focus before the player taps
  else game.scene.start('play');
});
sdk.on('restart', function (p) { session = p; if (game) game.scene.start('play'); });
sdk.on('pause', function () { if (game) game.loop.sleep(); sdk.paused(); });   // SDK: pause everything, including timers
sdk.on('resume', function () { if (game) game.loop.wake(); sdk.resumed(); });
