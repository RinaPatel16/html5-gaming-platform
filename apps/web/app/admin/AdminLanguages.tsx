import { LOCALES, LOCALE_NAMES, coverage, localePath } from '@/lib/i18n';

/** Site languages and how much of the site shell each covers (ADM-013, I18N-001). Text lives in lib/i18n.ts. */
export function AdminLanguages() {
  return (
    <section className="card" data-testid="admin-languages"><h2>Languages</h2>
      <p className="small muted">Shell text (header, navigation, footer) per language. Missing text falls back to English. Page bodies and game text are English unless a game lists other languages. Non-English text is a first draft awaiting native review.</p>
      <table className="table"><thead><tr><th>Language</th><th>Code</th><th>Shell covered</th><th>Example address</th></tr></thead>
        <tbody>{LOCALES.map((l) => <tr key={l}><td lang={l}>{LOCALE_NAMES[l]}</td><td>{l}</td><td>{coverage(l)}%</td><td><a href={localePath(l, '/games')}>{localePath(l, '/games')}</a></td></tr>)}</tbody>
      </table>
    </section>
  );
}
