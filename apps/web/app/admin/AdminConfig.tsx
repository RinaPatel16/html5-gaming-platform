'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/client-api';

interface Section { key: string; title: string; kind: string; sort: number; visible: boolean }
interface Category { slug: string; name: string; description: string; sort: number; games: number }
interface Badges { newDays: number; updatedDays: number; trendingMinPlays7d: number }
interface Rewards { sessionXp: number; practiceXp: number; dailyXp: number; sessionsPerDay: number; visitXp: number; featuredBonusXp: number; questXpMultiplier: number; referralXp: number; referralMonthlyCap: number; referralGamesNeeded: number }
interface LedgerRow { id: string; amount: number; reason: string; idempotency_key: string; created_at: string; username: string | null; kind: string; user_id: string }
const REWARD_FIELDS: [keyof Rewards, string, number?][] = [
  ['sessionXp', 'XP per ranked or daily game'], ['practiceXp', 'XP per practice or challenge game'], ['dailyXp', 'Daily challenge bonus'],
  ['sessionsPerDay', 'Rewarded games per day (cap)'], ['visitXp', 'Daily visit XP'], ['featuredBonusXp', 'Featured achievement bonus'],
  ['questXpMultiplier', 'Quest XP multiplier', 0.1], ['referralXp', 'Referral XP'], ['referralMonthlyCap', 'Rewarded referrals per month'], ['referralGamesNeeded', 'Games a friend must finish'],
];

/**
 * Site configuration without a deploy: homepage sections (DIS-009), categories (SRC-002) and badge rules (DIS-034).
 * Every change needs a reason, which goes to the audit log.
 */
export function AdminConfig({ isAdmin, onChange }: { isAdmin: boolean; onChange: () => void }) {
  const [sections, setSections] = useState<Section[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [badges, setBadges] = useState<Badges | null>(null);
  const [rewards, setRewards] = useState<Rewards | null>(null);
  const [ledger, setLedger] = useState<{ items: LedgerRow[]; last7Days: { reason: string; xp: number; grants: number }[] } | null>(null);
  const [ledgerUser, setLedgerUser] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newCat, setNewCat] = useState({ slug: '', name: '' });

  const load = useCallback(async () => {
    const [s, c, b] = await Promise.all([api<{ items: Section[] }>('/admin/homepage'), api<{ items: Category[] }>('/admin/categories'), api<Badges>('/admin/settings/badges')]);
    setSections(s.items); setCats(c.items); setBadges(b);
    setRewards(await api<Rewards>('/admin/settings/rewards'));
    if (isAdmin) setLedger(await api('/admin/ledger?limit=20'));
  }, [isAdmin]);
  const searchLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    setLedger(await api(`/admin/ledger?limit=50${ledgerUser.trim() ? `&user=${encodeURIComponent(ledgerUser.trim())}` : ''}`));
  };
  useEffect(() => { void load(); }, [load]);

  async function change(label: string, fn: (reason: string) => Promise<unknown>) {
    if (reason.trim().length < 3) { setMsg({ ok: false, text: 'Write a reason for the change first (at least 3 characters).' }); return; }
    try { await fn(reason.trim()); setMsg({ ok: true, text: `${label}: saved.` }); await load(); onChange(); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
  }

  const move = (i: number, dir: -1 | 1) => {
    const a = sections[i], b = sections[i + dir];
    if (!a || !b) return;
    void change(`Moved "${a.title}"`, async (r) => {
      await api(`/admin/homepage/${a.key}`, { method: 'PATCH', body: { sort: b.sort === a.sort ? a.sort + dir : b.sort, reason: r } });
      await api(`/admin/homepage/${b.key}`, { method: 'PATCH', body: { sort: a.sort, reason: r } });
    });
  };

  return (
    <section className="card stack" aria-labelledby="cfg-h">
      <h2 id="cfg-h">Site configuration</h2>
      <div className="field" style={{ maxWidth: 480 }}>
        <label htmlFor="cfg-reason">Reason for changes</label>
        <input id="cfg-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Weekend promotion" />
        <span className="hint">Recorded in the audit log with every change below.</span>
      </div>
      {msg && <p className={msg.ok ? 'notice' : 'error-text'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}

      <h3>Homepage sections</h3>
      <table className="table"><thead><tr><th>Section</th><th>Type</th><th>Shown</th><th>Order</th></tr></thead>
        <tbody>{sections.map((s, i) => (
          <tr key={s.key}>
            <td>{s.title}</td><td className="small muted">{s.kind}</td>
            <td><button className="btn ghost small" aria-label={`${s.visible ? 'Hide' : 'Show'} section ${s.title}`} onClick={() => void change(`${s.visible ? 'Hid' : 'Showed'} "${s.title}"`, (r) => api(`/admin/homepage/${s.key}`, { method: 'PATCH', body: { visible: !s.visible, reason: r } }))}>{s.visible ? 'Shown · hide' : 'Hidden · show'}</button></td>
            <td className="row">
              <button className="btn ghost small" aria-label={`Move ${s.title} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button className="btn ghost small" aria-label={`Move ${s.title} down`} disabled={i === sections.length - 1} onClick={() => move(i, 1)}>↓</button>
            </td>
          </tr>))}</tbody></table>

      <h3>Categories</h3>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void change(`Added category "${newCat.name}"`, (r) => api('/admin/categories', { method: 'POST', body: { ...newCat, reason: r } })).then(() => setNewCat({ slug: '', name: '' })); }}>
        <label className="sr-only" htmlFor="cat-name">New category name</label>
        <input id="cat-name" placeholder="Name" value={newCat.name} onChange={(e) => setNewCat({ name: e.target.value, slug: e.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') })} />
        <label className="sr-only" htmlFor="cat-slug">New category address</label>
        <input id="cat-slug" placeholder="address-slug" value={newCat.slug} onChange={(e) => setNewCat({ ...newCat, slug: e.target.value })} />
        <button className="btn small" disabled={!newCat.slug || !newCat.name}>Add category</button>
      </form>
      <table className="table"><thead><tr><th>Name</th><th>Address</th><th>Games</th><th /></tr></thead>
        <tbody>{cats.map((c) => (
          <tr key={c.slug}><td>{c.name}</td><td className="small muted">/category/{c.slug}</td><td>{c.games}</td>
            <td className="row">
              <button className="btn ghost small" aria-label={`Rename ${c.name}`} onClick={() => { const n = window.prompt('New name', c.name)?.trim(); if (n && n !== c.name) void change(`Renamed "${c.name}"`, (r) => api(`/admin/categories/${c.slug}`, { method: 'PATCH', body: { name: n, reason: r } })); }}>Rename</button>
              {isAdmin && c.games === 0 && <button className="btn ghost small" aria-label={`Delete ${c.name}`} onClick={() => void change(`Deleted "${c.name}"`, (r) => api(`/admin/categories/${c.slug}`, { method: 'DELETE', body: { reason: r } }))}>Delete</button>}
            </td></tr>))}</tbody></table>

      <h3>Badge rules</h3>
      {badges && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void change('Badge rules', (r) => api('/admin/settings/badges', { method: 'PUT', body: { ...badges, reason: r } })); }}>
          <div className="field"><label htmlFor="b-new">“New” lasts (days)</label><input id="b-new" type="number" min={0} max={365} value={badges.newDays} onChange={(e) => setBadges({ ...badges, newDays: Number(e.target.value) })} disabled={!isAdmin} /></div>
          <div className="field"><label htmlFor="b-upd">“Updated” lasts (days)</label><input id="b-upd" type="number" min={0} max={365} value={badges.updatedDays} onChange={(e) => setBadges({ ...badges, updatedDays: Number(e.target.value) })} disabled={!isAdmin} /></div>
          <div className="field"><label htmlFor="b-tr">“Trending” needs plays in 7 days</label><input id="b-tr" type="number" min={1} value={badges.trendingMinPlays7d} onChange={(e) => setBadges({ ...badges, trendingMinPlays7d: Number(e.target.value) })} disabled={!isAdmin} /></div>
          {isAdmin && <button className="btn small">Save badge rules</button>}
        </form>
      )}
      <h3>Reward rules</h3>
      <p className="small muted">XP only. XP has no cash value, can&apos;t be bought or transferred, and changes apply to new games straight away.</p>
      {rewards && (
        <form className="row" data-testid="reward-rules" onSubmit={(e) => { e.preventDefault(); void change('Reward rules', (r) => api('/admin/settings/rewards', { method: 'PUT', body: { ...rewards, reason: r } })); }}>
          {REWARD_FIELDS.map(([k, label, step]) => (
            <div className="field" key={k}><label htmlFor={`r-${k}`}>{label}</label><input id={`r-${k}`} type="number" min={0} step={step ?? 1} value={rewards[k]} onChange={(e) => setRewards({ ...rewards, [k]: Number(e.target.value) })} disabled={!isAdmin} /></div>
          ))}
          {isAdmin && <button className="btn small">Save reward rules</button>}
        </form>
      )}
      {isAdmin && ledger && (
        <>
          <h3>Reward ledger</h3>
          <p className="small">Last 7 days: {ledger.last7Days.map((t) => `${t.reason} ${t.xp} XP (${t.grants})`).join(' · ') || 'nothing yet'}</p>
          <form className="row" onSubmit={searchLedger}>
            <div className="field"><label htmlFor="l-user">Player (username or id)</label><input id="l-user" value={ledgerUser} onChange={(e) => setLedgerUser(e.target.value)} /></div>
            <button className="btn small secondary">Search ledger</button>
          </form>
          <table className="table" data-testid="ledger"><thead><tr><th>When</th><th>Player</th><th>Reason</th><th>XP</th></tr></thead>
            <tbody>{ledger.items.map((l) => <tr key={l.id}><td className="small">{new Date(l.created_at).toLocaleString()}</td><td>{l.username ?? `${l.kind} ${l.user_id.slice(0, 8)}`}</td><td>{l.reason}</td><td>{l.amount}</td></tr>)}</tbody></table>
        </>
      )}
    </section>
  );
}
