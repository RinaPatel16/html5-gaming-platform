/**
 * Prism Breaker — original brick-breaker with prism bricks that split light into extra points.
 * Fixed-timestep physics (pure functions) so the simulation is unit-testable.
 * Scores are plausibility-checked against the maximum possible for the levels reached.
 */
export const PB_W = 480;
export const PB_H = 640;
export const PB_COLS = 8;
export const PB_BRICK_H = 22;
export const PB_TOP = 80;
export const PB_PADDLE_Y = PB_H - 48;
export const PB_BALL_R = 7;
export const PB_DT = 1 / 120;

/** Level layouts: digits are brick hit-points, P = prism (1 hp, worth 50), . = empty. Original designs. */
export const PB_LEVELS: string[][] = [
  ['11111111', '11111111', '1..PP..1', '11111111'],
  ['2.2.2.2.', '.1P1.1P1', '2.2.2.2.', '.1.1.1.1', '22222222'],
  ['P......P', '.2....2.', '..3PP3..', '.2....2.', 'P......P', '11111111'],
  ['33333333', '2P2P2P2P', '11111111', '1.1.1.1.', '.P.P.P.P'],
];

export interface Brick { x: number; y: number; w: number; h: number; hp: number; prism: boolean }
export interface Ball { x: number; y: number; vx: number; vy: number }
export interface PBState { level: number; bricks: Brick[]; ball: Ball; paddleX: number; paddleW: number; score: number; lives: number; launched: boolean; over: boolean; won: boolean }

export function brickValue(b: Pick<Brick, 'prism'>): number { return b.prism ? 50 : 10; }

/** Builds a level's bricks; a player-made level (STU-011) passes its own rows. */
export function buildLevel(level: number, custom?: string[]): Brick[] {
  const rows = custom ?? PB_LEVELS[level % PB_LEVELS.length]!;
  const w = PB_W / PB_COLS;
  const bricks: Brick[] = [];
  rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === '.') return;
      bricks.push({ x: c * w + 2, y: PB_TOP + r * (PB_BRICK_H + 4), w: w - 4, h: PB_BRICK_H, hp: ch === 'P' ? 1 : Number(ch), prism: ch === 'P' });
    });
  });
  return bricks;
}

/** Max points available in a level: each brick pays once when destroyed, +10 per extra hp hit. */
export function levelMaxScore(level: number): number {
  return buildLevel(level).reduce((s, b) => s + brickValue(b) + (b.hp - 1) * 10, 0) + 100; // +100 clear bonus
}

export function createPB(level = 0, score = 0, lives = 3, custom?: string[]): PBState {
  return { level, bricks: buildLevel(level, custom), ball: { x: PB_W / 2, y: PB_PADDLE_Y - 12, vx: 0, vy: 0 }, paddleX: PB_W / 2, paddleW: 84, score, lives, launched: false, over: false, won: false };
}

export function launch(s: PBState): void {
  if (s.launched || s.over) return;
  const speed = 340 + s.level * 30;
  s.ball.vx = speed * 0.45;
  s.ball.vy = -speed * 0.89;
  s.launched = true;
}

export function stepPB(s: PBState, paddleTargetX: number): void {
  if (s.over) return;
  s.paddleX = Math.min(PB_W - s.paddleW / 2, Math.max(s.paddleW / 2, paddleTargetX));
  const b = s.ball;
  if (!s.launched) { b.x = s.paddleX; b.y = PB_PADDLE_Y - 12; return; }
  b.x += b.vx * PB_DT;
  b.y += b.vy * PB_DT;
  if (b.x < PB_BALL_R) { b.x = PB_BALL_R; b.vx = Math.abs(b.vx); }
  if (b.x > PB_W - PB_BALL_R) { b.x = PB_W - PB_BALL_R; b.vx = -Math.abs(b.vx); }
  if (b.y < PB_BALL_R) { b.y = PB_BALL_R; b.vy = Math.abs(b.vy); }
  // Paddle: reflection angle depends on hit position.
  if (b.vy > 0 && b.y + PB_BALL_R >= PB_PADDLE_Y && b.y + PB_BALL_R <= PB_PADDLE_Y + 14 && Math.abs(b.x - s.paddleX) <= s.paddleW / 2 + PB_BALL_R) {
    const speed = Math.hypot(b.vx, b.vy);
    const rel = (b.x - s.paddleX) / (s.paddleW / 2); // -1..1
    const angle = rel * (Math.PI / 3);
    b.vx = speed * Math.sin(angle);
    b.vy = -speed * Math.cos(angle);
    b.y = PB_PADDLE_Y - PB_BALL_R;
  }
  for (const br of s.bricks) {
    if (br.hp <= 0) continue;
    const cx = Math.max(br.x, Math.min(b.x, br.x + br.w));
    const cy = Math.max(br.y, Math.min(b.y, br.y + br.h));
    if ((b.x - cx) ** 2 + (b.y - cy) ** 2 > PB_BALL_R ** 2) continue;
    const overlapX = Math.min(b.x + PB_BALL_R - br.x, br.x + br.w - (b.x - PB_BALL_R));
    const overlapY = Math.min(b.y + PB_BALL_R - br.y, br.y + br.h - (b.y - PB_BALL_R));
    if (overlapX < overlapY) b.vx = -b.vx; else b.vy = -b.vy;
    br.hp--;
    s.score += br.hp <= 0 ? brickValue(br) : 10;
    break; // one brick per step keeps behaviour stable
  }
  if (b.y > PB_H + PB_BALL_R) {
    s.lives--;
    s.launched = false;
    if (s.lives <= 0) s.over = true;
  }
  if (s.bricks.every((br) => br.hp <= 0)) {
    s.score += 100;
    s.won = true;
  }
}

/** Upper bound for a reported score given the number of levels cleared (+ one partial level). */
/** Highest score possible after clearing levels, starting at level index startAt (PLY-028 deep links start later). */
export function pbMaxScoreFor(levelsCleared: number, startAt = 0): number {
  let max = 0;
  for (let i = startAt; i <= startAt + levelsCleared; i++) max += levelMaxScore(i);
  return max;
}
