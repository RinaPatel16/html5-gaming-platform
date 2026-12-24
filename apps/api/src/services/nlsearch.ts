/**
 * Natural-language search (SRC-012): turns "relaxing 5 minute games for my phone" into the catalogue's own filters.
 * It is a transparent, rule-based parser over the catalogue's metadata words, not a model: every filter it adds is
 * shown to the player as a chip with the words it came from, and the player can search the exact words instead.
 */
export interface Chip { key: string; value: string; label: string; from: string }
export interface Parsed { filters: Record<string, string>; chips: Chip[]; rest: string; confidence: 'none' | 'some' | 'all' }

type Rule = { re: RegExp; key: string; value: string | ((m: RegExpMatchArray) => string); label: string | ((v: string) => string) };
const W = (s: string) => new RegExp(`\\b(?:${s})\\b`, 'i');
const RULES: Rule[] = [
  { re: /\b(?:under|less than|within|in|max(?:imum)?|up to)?\s*(\d{1,3})\s*-?\s*(?:min|mins|minute|minutes)\b(?:\s+(?:long|or less))?/i, key: 'maxMinutes', value: (m) => String(Math.min(240, Math.max(1, Number(m[1])))), label: (v) => `Up to ${v} min` },
  { re: W('quick|short|bite-sized|fast to play'), key: 'maxMinutes', value: '5', label: 'Up to 5 min' },
  { re: W('relaxing|relaxed|relax|calm|chill|cozy|cosy|soothing|peaceful'), key: 'mood', value: 'relax', label: 'Mood: relax' },
  { re: W('focus|focused|concentrate|concentration'), key: 'mood', value: 'focus', label: 'Mood: focus' },
  { re: W('exciting|thrilling|intense|action-packed|adrenaline'), key: 'mood', value: 'excitement', label: 'Mood: excitement' },
  { re: W('competitive|compete|competition'), key: 'mood', value: 'competition', label: 'Mood: competition' },
  { re: W('brainy|brain|smart|thinking|clever|logic'), key: 'mood', value: 'brain', label: 'Mood: brain' },
  { re: W('easy|simple|beginner|gentle'), key: 'difficulty', value: 'easy', label: 'Easy' },
  { re: W('hard|difficult|challenging|tough'), key: 'difficulty', value: 'hard', label: 'Hard' },
  { re: W('two[- ]player|2[- ]player|with (?:a|my) friends?|multiplayer|together'), key: 'players', value: 'multi', label: 'More than one player' },
  { re: W('single[- ]player|solo|on my own|by myself'), key: 'players', value: 'single', label: 'Single player' },
  { re: W('(?:on|for) (?:my |a )?(?:phone|mobile)|mobile|phone'), key: 'device', value: 'mobile', label: 'Works on phones' },
  { re: W('(?:on|for) (?:my |an? )?(?:tablet|ipad)|tablet|ipad'), key: 'device', value: 'tablet', label: 'Works on tablets' },
  { re: W('(?:on|for) (?:my |a )?(?:pc|computer|laptop|desktop)'), key: 'device', value: 'desktop', label: 'Works on computers' },
  { re: W('keyboard[- ]only|without (?:a )?mouse'), key: 'accessibility', value: 'keyboard-only', label: 'Keyboard only' },
  { re: W('one[- ]hand(?:ed)?'), key: 'accessibility', value: 'one-hand', label: 'One hand' },
  { re: W('no timer|untimed|no time pressure|without (?:a )?timer|no rush'), key: 'accessibility', value: 'no-time-pressure', label: 'No time pressure' },
  { re: W('colou?r[- ]?blind(?:ness)?(?: friendly)?|colou?r[- ]friendly'), key: 'accessibility', value: 'colour-friendly', label: 'Colour friendly' },
  { re: W('screen[- ]reader'), key: 'accessibility', value: 'screen-reader-friendly', label: 'Screen reader friendly' },
  { re: W('reduced motion|no flashing|less motion'), key: 'accessibility', value: 'reduced-motion', label: 'Reduced motion' },
  { re: W('with (?:a )?(?:controller|gamepad)|controller|gamepad'), key: 'input', value: 'gamepad', label: 'Controller' },
  { re: W('touch(?:screen)?'), key: 'input', value: 'touch', label: 'Touch' },
  { re: W('for (?:little )?(?:kids|children|toddlers)|kid[- ]friendly|for my (?:son|daughter|child|kid)'), key: 'ageMax', value: '7', label: 'For young children (7 and under)' },
  { re: W('new|newest|latest|recent'), key: 'sort', value: 'newest', label: 'Newest first' },
  { re: W('popular|trending|most played'), key: 'sort', value: 'popular', label: 'Most played' },
];
const FILLER = new Set('a an the some any me my i want wanna to play playing games game that are is with something show find give looking for like please can you which good fun of and or in on'.split(' '));

/** Categories by slug and name, with simple plurals ("puzzles", "word games", "maths"). */
export function parseQuery(input: string, categories: { slug: string; name: string }[]): Parsed {
  let text = ` ${input.toLowerCase().replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim()} `;
  const filters: Record<string, string> = {};
  const chips: Chip[] = [];
  const add = (key: string, value: string, label: string, from: string) => {
    if (key === 'accessibility') {
      const list = filters.accessibility ? filters.accessibility.split(',') : [];
      if (list.includes(value)) return;
      filters.accessibility = [...list, value].join(',');
    } else if (filters[key]) return; // first match wins
    else filters[key] = value;
    chips.push({ key, value, label, from: from.trim() });
  };
  for (const r of RULES) {
    const m = text.match(r.re);
    if (!m) continue;
    const value = typeof r.value === 'function' ? r.value(m) : r.value;
    add(r.key, value, typeof r.label === 'function' ? r.label(value) : r.label, m[0]);
    text = text.replace(m[0], ' ');
  }
  const cats = [...categories].sort((a, b) => b.name.length - a.name.length);
  for (const c of cats) {
    const name = c.name.toLowerCase().replace(/&/g, 'and');
    const forms = [name, c.slug.replace(/-/g, ' '), `${name}s`, name === 'maths' ? 'math' : '', name === 'word' ? 'words' : ''].filter(Boolean);
    const hit = forms.find((f) => new RegExp(`\\b${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
    if (hit && !filters.category) { add('category', c.slug, `Category: ${c.name}`, hit); text = text.replace(new RegExp(`\\b${hit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), ' '); }
  }
  const restWords = text.split(/\s+/).filter((w) => w && !FILLER.has(w));
  const rest = restWords.join(' ');
  return { filters, chips, rest, confidence: !chips.length ? 'none' : rest ? 'some' : 'all' };
}
