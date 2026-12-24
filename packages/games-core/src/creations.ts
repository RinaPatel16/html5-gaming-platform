/**
 * Player creations (STU-011, STU-013): the data a player makes is plain, bounded JSON that our own games read.
 * No player code ever runs: levels are brick grids and mini games are settings for fixed templates.
 * The same checks run in the API (on save) and in the games (on load).
 */
export const PB_EDIT_COLS = 8;
export const PB_EDIT_MAX_ROWS = 8;
export const PB_CELLS = ['.', '1', '2', '3', 'P'] as const;

export type CreationKind = 'level' | 'mini';
export const MINI_TEMPLATES = ['catch', 'quiz'] as const;
export type MiniTemplate = (typeof MINI_TEMPLATES)[number];
export const MINI_SHAPES = ['star', 'heart', 'circle', 'square', 'leaf', 'drop'] as const;
export const MINI_THEMES = ['night', 'forest', 'ocean', 'sunset', 'candy'] as const;
export type MiniShape = (typeof MINI_SHAPES)[number];
export type MiniTheme = (typeof MINI_THEMES)[number];

export interface LevelConfig { rows: string[] }
export interface CatchConfig { template: 'catch'; theme: MiniTheme; good: MiniShape; bad: MiniShape; speed: number; seconds: number }
export interface QuizQuestion { q: string; answers: string[]; correct: number }
export interface QuizConfig { template: 'quiz'; theme: MiniTheme; secondsPerQuestion: number; questions: QuizQuestion[] }
export type MiniConfig = CatchConfig | QuizConfig;

type Check<T> = { ok: true; value: T } | { ok: false; error: string };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f<>]/.test(v);

/** A Prism Breaker level: 1 to 8 rows of 8 cells, at least one brick, at most 12 prisms. */
export function checkLevel(v: unknown): Check<LevelConfig> {
  if (!isObj(v) || !Array.isArray(v.rows)) return { ok: false, error: 'A level needs rows' };
  const rows = v.rows;
  if (rows.length < 1 || rows.length > PB_EDIT_MAX_ROWS) return { ok: false, error: `A level has 1 to ${PB_EDIT_MAX_ROWS} rows` };
  if (!rows.every((r) => typeof r === 'string' && r.length === PB_EDIT_COLS && [...r].every((c) => (PB_CELLS as readonly string[]).includes(c)))) return { ok: false, error: `Each row has ${PB_EDIT_COLS} cells of . 1 2 3 or P` };
  const all = (rows as string[]).join('');
  if (!/[123P]/.test(all)) return { ok: false, error: 'Add at least one brick' };
  if ((all.match(/P/g) ?? []).length > 12) return { ok: false, error: 'At most 12 prism bricks' };
  return { ok: true, value: { rows: rows as string[] } };
}

/** Settings for a template mini game. Every text is short and plain; the API also screens it for moderation. */
export function checkMini(v: unknown): Check<MiniConfig> {
  if (!isObj(v) || !(MINI_TEMPLATES as readonly string[]).includes(v.template as string)) return { ok: false, error: 'Pick a template' };
  if (!(MINI_THEMES as readonly string[]).includes(v.theme as string)) return { ok: false, error: 'Pick a theme' };
  if (v.template === 'catch') {
    if (!(MINI_SHAPES as readonly string[]).includes(v.good as string) || !(MINI_SHAPES as readonly string[]).includes(v.bad as string)) return { ok: false, error: 'Pick the shapes to catch and avoid' };
    if (v.good === v.bad) return { ok: false, error: 'The shape to catch and the shape to avoid must differ' };
    if (!int(v.speed, 1, 5)) return { ok: false, error: 'Speed is 1 to 5' };
    if (!int(v.seconds, 15, 90)) return { ok: false, error: 'A round lasts 15 to 90 seconds' };
    return { ok: true, value: { template: 'catch', theme: v.theme as MiniTheme, good: v.good as MiniShape, bad: v.bad as MiniShape, speed: v.speed as number, seconds: v.seconds as number } };
  }
  if (!int(v.secondsPerQuestion, 5, 30)) return { ok: false, error: 'Each question gets 5 to 30 seconds' };
  if (!Array.isArray(v.questions) || v.questions.length < 1 || v.questions.length > 15) return { ok: false, error: 'A quiz has 1 to 15 questions' };
  const questions: QuizQuestion[] = [];
  for (const [i, q] of v.questions.entries()) {
    if (!isObj(q) || !text(q.q, 120)) return { ok: false, error: `Question ${i + 1} needs text (up to 120 characters)` };
    if (!Array.isArray(q.answers) || q.answers.length < 2 || q.answers.length > 4 || !q.answers.every((a) => text(a, 60))) return { ok: false, error: `Question ${i + 1} needs 2 to 4 answers (up to 60 characters each)` };
    if (!int(q.correct, 0, q.answers.length - 1)) return { ok: false, error: `Question ${i + 1} needs a correct answer` };
    questions.push({ q: (q.q as string).trim(), answers: (q.answers as string[]).map((a) => a.trim()), correct: q.correct as number });
  }
  return { ok: true, value: { template: 'quiz', theme: v.theme as MiniTheme, secondsPerQuestion: v.secondsPerQuestion as number, questions } };
}

/** Every piece of player-written text in a creation, for moderation screening. */
export function creationText(kind: CreationKind, config: LevelConfig | MiniConfig): string {
  if (kind === 'mini' && (config as MiniConfig).template === 'quiz') return (config as QuizConfig).questions.map((q) => `${q.q}\n${q.answers.join('\n')}`).join('\n');
  return '';
}

