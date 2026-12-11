// Progress report from the master requirements register.
// % complete = requirements with implementation_status "Tested" / all requirements that are not intentionally excluded.
// Usage: node scripts/req-stats.mjs [--md]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = join(dirname(fileURLToPath(import.meta.url)), '../docs/requirements/REQUIREMENTS.csv');
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.length > 1);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const reqs = parseCsv(readFileSync(file, 'utf8'));
const counted = reqs.filter((r) => !r.planning_status.startsWith('Intentionally Excluded'));
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const tested = counted.filter((r) => r.implementation_status === 'Tested').length;
const implemented = counted.filter((r) => r.implementation_status === 'Implemented').length;
const by = (key) => { const m = new Map(); for (const r of counted) { const k = r[key]; const e = m.get(k) ?? { total: 0, tested: 0, implemented: 0 }; e.total++; if (r.implementation_status === 'Tested') e.tested++; if (r.implementation_status === 'Implemented') e.implemented++; m.set(k, e); } return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true })); };
const md = process.argv.includes('--md');
const lines = [];
lines.push(md ? `**Overall: ${pct(tested, counted.length)}% complete** (${tested} of ${counted.length} requirements tested; ${implemented} more implemented but not yet fully tested; ${reqs.length - counted.length} intentionally excluded and tracked)` : `Overall: ${pct(tested, counted.length)}% (${tested}/${counted.length} tested, ${implemented} implemented-untested, ${reqs.length - counted.length} excluded)`);
lines.push(md ? '\n| Phase | Requirements | Tested | Implemented (untested) | % complete |\n|---|---|---|---|---|' : '\nBy phase:');
for (const [k, e] of by('phase')) lines.push(md ? `| ${k} | ${e.total} | ${e.tested} | ${e.implemented} | ${pct(e.tested, e.total)}% |` : `  Phase ${k}: ${pct(e.tested, e.total)}% (${e.tested}/${e.total}, +${e.implemented} implemented)`);
lines.push(md ? '\n| Priority | Requirements | Tested | % complete |\n|---|---|---|---|' : '\nBy priority:');
for (const [k, e] of by('priority')) lines.push(md ? `| ${k} | ${e.total} | ${e.tested} | ${pct(e.tested, e.total)}% |` : `  ${k}: ${pct(e.tested, e.total)}% (${e.tested}/${e.total})`);
console.log(lines.join('\n'));
