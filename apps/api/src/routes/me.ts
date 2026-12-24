import { Router } from 'express';
import type pg from 'pg';
import { z } from 'zod';
import { SESSION_COOKIE, requirePlayer, requireUser } from '../auth';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config';
import { withTx } from '../db';
import { ApiError, badRequest, notFound, parse, rateLimit } from '../http';
import { saveSlotLimit } from './premium';
import { verifyPassword } from '../security';
import { levelForXp } from '../services/rewards';
import { rewardRules } from '../services/settings';
import { newSecret, base32Encode, otpauthUri, sealSecret, openSecret, verifyTotp, recoveryCodes, sha256 } from '../services/totp';
import { claimQuest, featuredAchievement, notificationPrefsSchema, prefsFor, questsFor, referralCodeFor, streakFor } from '../services/engagement';
import { GAME_COLUMNS, toCard } from './games';

const slugParam = z.string().regex(/^[a-z0-9-]{2,60}$/);
export const AVATARS = ['star', 'rocket', 'cat', 'fox', 'owl', 'panda', 'robot', 'ghost', 'flower', 'planet', 'dragon', 'whale'] as const;
export const CONSENT_POLICY_VERSION = '2026-12-13';
export const LOCALES = ['en'] as const; // more languages arrive with localisation (Phase 7)

export function meRoutes(db: pg.Pool) {
  const r = Router();

  async function gameId(slug: string): Promise<string> {
    const g = await db.query<{ id: string }>("SELECT id FROM games WHERE slug=$1 AND status='published'", [parse(slugParam, slug)]);
    if (!g.rows[0]) throw notFound('Game');
    return g.rows[0].id;
  }

  r.get('/me/profile', async (req, res) => {
    const u = requireUser(req);
    const [user, ach, stats] = await Promise.all([
      db.query('SELECT id, kind, username, display_name, avatar, xp, created_at, locale, country FROM users WHERE id=$1', [u.id]),
      db.query(`SELECT a.id, a.name, a.description, a.xp, ua.unlocked_at, g.slug AS game_slug FROM user_achievements ua JOIN achievements a ON a.id=ua.achievement_id LEFT JOIN games g ON g.id=a.game_id WHERE ua.user_id=$1 ORDER BY ua.unlocked_at DESC`, [u.id]),
      db.query(`SELECT g.slug, g.title, count(*)::int AS plays, max(s.score) FILTER (WHERE NOT s.assisted)::int AS best, sum(s.duration_ms)::bigint AS total_ms
                FROM game_sessions s JOIN games g ON g.id=s.game_id LEFT JOIN game_resets gr ON gr.user_id=s.user_id AND gr.game_id=s.game_id
                WHERE s.user_id=$1 AND s.status='finished' AND (gr.reset_at IS NULL OR s.finished_at > gr.reset_at) GROUP BY g.slug, g.title ORDER BY plays DESC`, [u.id]),
    ]);
    const row = user.rows[0]!;
    res.json({
      user: { id: row.id, kind: row.kind, username: row.username, displayName: row.display_name, avatar: row.avatar, createdAt: row.created_at, locale: row.locale },
      xp: row.xp, ...levelForXp(row.xp),
      achievements: ach.rows,
      stats: stats.rows.map((s) => ({ slug: s.slug, title: s.title, plays: s.plays, best: s.best, totalMinutes: Math.round(Number(s.total_ms ?? 0) / 60000) })),
    });
  });

  r.get('/me/favourites', async (req, res) => {
    const u = requireUser(req);
    const out = await db.query(`SELECT ${GAME_COLUMNS} FROM favourites f JOIN games g ON g.id=f.game_id WHERE f.user_id=$1 AND g.status='published' ORDER BY f.created_at DESC`, [u.id]);
    res.json({ items: out.rows.map(toCard) });
  });

  r.put('/me/favourites/:slug', rateLimit('fav', 60, 60_000), async (req, res) => {
    const u = requireUser(req);
    await db.query('INSERT INTO favourites(user_id,game_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, await gameId(req.params.slug as string)]);
    res.status(204).end();
  });

  r.delete('/me/favourites/:slug', async (req, res) => {
    const u = requireUser(req);
    await db.query('DELETE FROM favourites WHERE user_id=$1 AND game_id=$2', [u.id, await gameId(req.params.slug as string)]);
    res.status(204).end();
  });

  r.get('/me/recent', async (req, res) => {
    const u = requireUser(req);
    const out = await db.query(`SELECT ${GAME_COLUMNS}, rp.last_played_at FROM recent_plays rp JOIN games g ON g.id=rp.game_id WHERE rp.user_id=$1 AND g.status='published' ORDER BY rp.last_played_at DESC LIMIT 24`, [u.id]);
    res.json({ items: out.rows.map((r) => ({ ...toCard(r), lastPlayedAt: r.last_played_at })) });
  });

  r.get('/me/history', async (req, res) => {
    const u = requireUser(req);
    const out = await db.query(`SELECT s.id, g.slug, g.title, s.mode, s.status, s.score, s.integrity, s.assisted, s.daily_date, s.finished_at, s.duration_ms
      FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.user_id=$1 AND s.status<>'started' ORDER BY s.finished_at DESC LIMIT 100`, [u.id]);
    res.json({ items: out.rows });
  });

  /** Which save slot (1-3) a game loads for this player (PLY-026). Slot 1 unless they picked another. */
  async function activeSlot(userId: string, gid: string): Promise<number> {
    const a = await db.query<{ slot: number }>('SELECT slot FROM save_active_slot WHERE user_id=$1 AND game_id=$2', [userId, gid]);
    return a.rows[0]?.slot ?? 1;
  }
  const assertSlot = async (userId: string, slot: number) => {
    if (slot > await saveSlotLimit(db, userId)) throw new ApiError(403, 'premium_required', 'Save slots 4 to 6 are a Premium benefit. Your saves there are kept.');
  };
  const slotQuery = z.object({ slot: z.coerce.number().int().min(1).max(6).optional() });
  async function saveGame(slug: string) {
    const g = await db.query<{ id: string; capabilities: string[]; title: string }>("SELECT id, capabilities, title FROM games WHERE slug=$1 AND status='published'", [parse(slugParam, slug)]);
    if (!g.rows[0]) throw notFound('Game');
    if (!g.rows[0].capabilities.includes('save')) throw badRequest('This game does not use cloud saves');
    return g.rows[0];
  }

  /** Cloud saves, versioned with optimistic concurrency (expectedVersion) to detect conflicts. Uses the active slot unless ?slot= is given. */
  r.get('/me/saves/:slug', async (req, res) => {
    const u = requireUser(req);
    const gid = await gameId(req.params.slug as string);
    const slot = parse(slotQuery, req.query).slot ?? await activeSlot(u.id, gid);
    const out = await db.query('SELECT data, version, updated_at FROM saves WHERE user_id=$1 AND game_id=$2 AND slot=$3', [u.id, gid, slot]);
    res.json({ ...(out.rows[0] ?? { data: null, version: 0 }), slot });
  });

  r.put('/me/saves/:slug', rateLimit('save', 30, 60_000), async (req, res) => {
    const u = requireUser(req);
    const body = parse(z.object({ data: z.unknown(), expectedVersion: z.number().int().min(0), slot: z.number().int().min(1).max(6).optional() }), req.body);
    if (JSON.stringify(body.data ?? null).length > 16 * 1024) throw badRequest('Save too large (16 KB max)');
    const gid = (await saveGame(req.params.slug as string)).id;
    const slot = body.slot ?? await activeSlot(u.id, gid);
    await assertSlot(u.id, slot);
    const data = JSON.stringify(body.data ?? null);
    const out = body.expectedVersion === 0
      ? await db.query('INSERT INTO saves(user_id,game_id,slot,data,version) VALUES ($1,$2,$3,$4,1) ON CONFLICT DO NOTHING RETURNING version', [u.id, gid, slot, data])
      : await db.query('UPDATE saves SET data=$4, version=version+1, updated_at=now() WHERE user_id=$1 AND game_id=$2 AND slot=$3 AND version=$5 RETURNING version', [u.id, gid, slot, data, body.expectedVersion]);
    if (!out.rowCount) {
      const cur = await db.query('SELECT version, updated_at FROM saves WHERE user_id=$1 AND game_id=$2 AND slot=$3', [u.id, gid, slot]);
      res.status(409).json({ error: { code: 'save_conflict', message: 'A newer save exists on another device', current: cur.rows[0] ?? null } });
      return;
    }
    res.json({ version: out.rows[0].version, slot });
  });

  /** Save slots overview (PLY-026). */
  r.get('/me/saves/:slug/slots', async (req, res) => {
    const u = requireUser(req);
    const gid = (await saveGame(req.params.slug as string)).id;
    const rows = await db.query<{ slot: number; label: string | null; version: number; updated_at: string }>('SELECT slot, label, version, updated_at FROM saves WHERE user_id=$1 AND game_id=$2', [u.id, gid]);
    const active = await activeSlot(u.id, gid);
    const limit = await saveSlotLimit(db, u.id);
    const shown = Math.max(limit, ...rows.rows.map((x) => x.slot));
    // Slots 4 to 6 are a Premium benefit. Saves kept there after Premium ends stay readable and exportable, but locked.
    res.json({ active, limit, slots: Array.from({ length: shown }, (_, i) => i + 1).map((n) => {
      const s = rows.rows.find((x) => x.slot === n);
      return { slot: n, label: s?.label ?? null, used: !!s, updatedAt: s?.updated_at ?? null, version: s?.version ?? 0, locked: n > limit };
    }) });
  });

  r.put('/me/saves/:slug/active', async (req, res) => {
    const u = requireUser(req);
    const body = parse(z.object({ slot: z.number().int().min(1).max(6) }), req.body);
    await assertSlot(u.id, body.slot);
    const gid = (await saveGame(req.params.slug as string)).id;
    await db.query('INSERT INTO save_active_slot(user_id,game_id,slot) VALUES ($1,$2,$3) ON CONFLICT (user_id,game_id) DO UPDATE SET slot=$3', [u.id, gid, body.slot]);
    res.json({ active: body.slot });
  });

  r.patch('/me/saves/:slug/slots/:slot', async (req, res) => {
    const u = requireUser(req);
    const slot = parse(z.coerce.number().int().min(1).max(6), req.params.slot);
    await assertSlot(u.id, slot);
    const body = parse(z.object({ label: z.string().trim().max(40).nullable() }), req.body);
    const gid = (await saveGame(req.params.slug as string)).id;
    const out = await db.query('UPDATE saves SET label=$4 WHERE user_id=$1 AND game_id=$2 AND slot=$3', [u.id, gid, slot, body.label || null]);
    if (!out.rowCount) throw notFound('Save');
    res.json({ ok: true });
  });

  /** Download every slot of a game's save as a JSON file. */
  r.get('/me/saves/:slug/export', async (req, res) => {
    const u = requireUser(req);
    const slug = req.params.slug as string;
    const gid = (await saveGame(slug)).id;
    const rows = await db.query('SELECT slot, label, data, version, updated_at FROM saves WHERE user_id=$1 AND game_id=$2 ORDER BY slot', [u.id, gid]);
    res.setHeader('Content-Disposition', `attachment; filename="joyloop-${slug}-saves.json"`);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ format: 'joyloop-save', v: 1, game: slug, exportedAt: new Date().toISOString(), slots: rows.rows.map((s) => ({ slot: s.slot, label: s.label, data: s.data, updatedAt: s.updated_at })) });
  });

  /** Restore one slot from an exported file. Overwrites that slot (the player confirms first in the UI). */
  r.post('/me/saves/:slug/import', rateLimit('save-import', 10, 60_000), async (req, res) => {
    const u = requireUser(req);
    const slug = req.params.slug as string;
    const body = parse(z.object({
      slot: z.number().int().min(1).max(6),
      file: z.object({ format: z.literal('joyloop-save'), v: z.literal(1), game: z.string(), slots: z.array(z.object({ slot: z.number().int().min(1).max(6), label: z.string().max(40).nullable().optional(), data: z.unknown() })).min(1).max(6) }),
      fromSlot: z.number().int().min(1).max(6).optional(),
    }), req.body);
    if (body.file.game !== slug) throw badRequest('This file is a save for a different game');
    await assertSlot(u.id, body.slot);
    const src = body.file.slots.find((s) => s.slot === (body.fromSlot ?? body.file.slots[0]!.slot));
    if (!src) throw badRequest('That slot is not in the file');
    const data = JSON.stringify(src.data ?? null);
    if (data.length > 16 * 1024) throw badRequest('Save too large (16 KB max)');
    const gid = (await saveGame(slug)).id;
    const out = await db.query(`INSERT INTO saves(user_id,game_id,slot,data,version,label) VALUES ($1,$2,$3,$4,1,$5)
      ON CONFLICT (user_id,game_id,slot) DO UPDATE SET data=$4, version=saves.version+1, label=COALESCE($5, saves.label), updated_at=now() RETURNING version`, [u.id, gid, body.slot, data, src.label ?? null]);
    res.json({ slot: body.slot, version: out.rows[0].version });
  });

  /** Guests can explicitly wipe their progress (GAP-P06). */
  r.post('/me/reset', async (req, res) => {
    const u = requireUser(req);
    if (u.kind !== 'guest') throw badRequest('Only guest progress can be reset here');
    if (u.managedBy) throw badRequest('Ask your grown-up to reset this profile in Family settings.');
    await withTx(db, async (tx) => {
      for (const t of ['favourites', 'recent_plays', 'saves', 'save_active_slot', 'user_achievements', 'reward_ledger', 'quest_claims', 'notifications', 'game_ratings', 'analytics_events', 'experiment_assignments', 'support_tickets', 'game_sessions']) await tx.query(`DELETE FROM ${t} WHERE user_id=$1`, [u.id]);
      await tx.query('UPDATE users SET xp=0 WHERE id=$1', [u.id]);
    });
    res.status(204).end();
  });

  /**
   * Reset my progress in one game (USR-022): its save, recent-play entry and personal stats start again.
   * Ranked history, leaderboards, achievements and the XP ledger are not changed. The client must repeat the slug to confirm.
   */
  r.post('/me/games/:slug/reset', rateLimit('game-reset', 10, 60_000), async (req, res) => {
    const u = requireUser(req);
    const slug = parse(slugParam, req.params.slug);
    parse(z.object({ confirm: z.literal(slug, { message: 'Confirm by sending the game slug' }) }), req.body);
    const gid = await gameId(slug);
    await withTx(db, async (tx) => {
      await tx.query('DELETE FROM saves WHERE user_id=$1 AND game_id=$2', [u.id, gid]);
      await tx.query('DELETE FROM save_active_slot WHERE user_id=$1 AND game_id=$2', [u.id, gid]);
      await tx.query('DELETE FROM recent_plays WHERE user_id=$1 AND game_id=$2', [u.id, gid]);
      await tx.query('INSERT INTO game_resets(user_id,game_id,reset_at) VALUES ($1,$2,now()) ON CONFLICT (user_id,game_id) DO UPDATE SET reset_at=now()', [u.id, gid]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES ($1,'progress.reset',$2,$3)", [u.id, `user:${u.id}`, { game: slug }]);
    });
    res.status(204).end();
  });

  /** Data export (portability). */
  r.get('/me/export', async (req, res) => {
    const u = requireUser(req);
    const q = (sql: string) => db.query(sql, [u.id]).then((r) => r.rows);
    const data = {
      exportedAt: new Date().toISOString(),
      user: (await q('SELECT id, kind, email, email_verified_at, username, display_name, avatar, xp, locale, country, age_band, show_on_leaderboards, (mfa_enabled_at IS NOT NULL) AS mfa_enabled, created_at FROM users WHERE id=$1'))[0],
      consent: await q('SELECT analytics, marketing, ads, policy_version, created_at FROM consent_records WHERE user_id=$1 ORDER BY id'),
      adViews: await q('SELECT placement, issued_at, impression_at, click_at, completed_at, rewarded_xp FROM ad_views WHERE user_id=$1 ORDER BY issued_at'),
      analyticsEvents: await q('SELECT name, props, path, occurred_at FROM analytics_events WHERE user_id=$1 ORDER BY occurred_at'),
      newsletter: await q(`SELECT status, consent_text, created_at, confirmed_at, unsubscribed_at FROM newsletter_subscriptions WHERE email=(SELECT email FROM users WHERE id=$1)`),
      items: await q('SELECT item_id, source_ref, granted_at FROM user_items WHERE user_id=$1 ORDER BY granted_at'),
      creations: await q("SELECT kind, title, config, status, plays, created_at FROM creations WHERE author_id=$1 ORDER BY created_at"),
      gameData: await q("SELECT g.slug AS game, d.key, d.value, d.updated_at FROM game_data d JOIN games g ON g.id=d.game_id WHERE d.user_id=$1 AND d.scope='live' ORDER BY g.slug, d.key"),
      forumThreads: await q("SELECT id, category, title, body, status, created_at FROM forum_threads WHERE author_id=$1 AND status <> 'removed' ORDER BY created_at"),
      forumPosts: await q("SELECT id, thread_id, body, status, created_at FROM forum_posts WHERE author_id=$1 AND status <> 'removed' ORDER BY created_at"),
      reviews: await q("SELECT g.slug AS game, r.body, r.status, r.helpful, r.created_at FROM game_reviews r JOIN games g ON g.id=r.game_id WHERE r.user_id=$1 AND r.status <> 'removed'"),
      ideas: await q("SELECT title, body, status, votes, created_at FROM feature_ideas WHERE author_id=$1 AND status <> 'removed'"),
      pollVotes: await q('SELECT poll_id, option, created_at FROM poll_votes WHERE user_id=$1'),
      contentReports: await q('SELECT kind, target_id, reason, note, created_at FROM content_reports WHERE reporter_id=$1'),
      seasons: await q('SELECT season_id, points FROM season_points WHERE user_id=$1'),
      seasonClaims: await q('SELECT season_id, kind, ref, claimed_at FROM season_claims WHERE user_id=$1 ORDER BY claimed_at'),
      tournaments: await q('SELECT t.slug, e.seed, e.registered_at FROM tournament_entries e JOIN tournaments t ON t.id=e.tournament_id WHERE e.user_id=$1 ORDER BY e.registered_at'),
      eventRsvps: await q('SELECT e.slug, r.created_at FROM event_rsvps r JOIN live_events e ON e.id=r.event_id WHERE r.user_id=$1'),
      roomGames: await q(`SELECT rr.code, g.slug AS game, rr.winner, rr.reason, array_position(rr.players, $1) - 1 AS my_seat, rr.finished_at FROM room_results rr JOIN games g ON g.id=rr.game_id WHERE $1 = ANY(rr.players) ORDER BY rr.finished_at`),
      friends: await q(`SELECT u.username, f.created_at FROM friendships f JOIN users u ON u.id=f.friend_id WHERE f.user_id=$1`),
      blocked: await q(`SELECT u.username, b.created_at FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=$1`),
      groups: await q(`SELECT g.slug, g.kind, g.name, m.role, m.joined_at FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=$1`),
      follows: await q('SELECT kind, target, created_at FROM follows WHERE user_id=$1'),
      familyProfiles: await q("SELECT u.display_name, u.avatar, u.age_band, u.created_at, f.daily_minutes, f.bedtime_start, f.bedtime_end, f.timezone, f.picks_only FROM users u LEFT JOIN family_settings f ON f.user_id=u.id WHERE u.managed_by=$1 AND u.deleted_at IS NULL"),
      familyDevices: await q('SELECT label, created_at, last_used_at FROM family_devices WHERE parent_id=$1 AND revoked_at IS NULL'),
      wishlist: await q('SELECT upcoming_slug, created_at FROM wishlists WHERE user_id=$1'),
      playlists: await q("SELECT p.code, p.title, p.description, p.shared, p.created_at, array(SELECT g.slug FROM playlist_games pg JOIN games g ON g.id=pg.game_id WHERE pg.playlist_id=p.id ORDER BY pg.sort) AS games FROM playlists p WHERE p.owner_id=$1"),
      mediaShares: await q("SELECT m.id, g.slug AS game, m.kind, m.mime, m.bytes, m.caption, m.credit, m.status, m.consent_at, m.created_at FROM media_shares m JOIN games g ON g.id=m.game_id WHERE m.user_id=$1 AND m.status <> 'removed'"),
      reportsMade: await q(`SELECT p.reason, p.note, p.status, p.created_at FROM player_reports p WHERE p.reporter_id=$1`),
      supportRequests: await q(`SELECT t.category, t.subject, t.status, t.bug, t.created_at, (SELECT json_agg(json_build_object('staff', m.staff, 'body', m.body, 'at', m.created_at) ORDER BY m.id) FROM support_messages m WHERE m.ticket_id=t.id) AS messages FROM support_tickets t WHERE t.user_id=$1 ORDER BY t.created_at`),
      experiments: await q('SELECT experiment_key, variant, assigned_at FROM experiment_assignments WHERE user_id=$1'),
      favourites: await q('SELECT g.slug, f.created_at FROM favourites f JOIN games g ON g.id=f.game_id WHERE f.user_id=$1'),
      sessions: await q('SELECT g.slug, s.mode, s.status, s.score, s.integrity, s.assisted, s.started_at, s.finished_at FROM game_sessions s JOIN games g ON g.id=s.game_id WHERE s.user_id=$1'),
      achievements: await q('SELECT achievement_id, unlocked_at FROM user_achievements WHERE user_id=$1'),
      rewards: await q('SELECT kind, amount, reason, created_at FROM reward_ledger WHERE user_id=$1'),
      saves: await q('SELECT g.slug, s.slot, s.label, s.data, s.version, s.updated_at FROM saves s JOIN games g ON g.id=s.game_id WHERE s.user_id=$1'),
      quests: await q('SELECT quest_id, period_key, xp, claimed_at FROM quest_claims WHERE user_id=$1'),
      notifications: await q('SELECT kind, title, body, link, created_at, read_at FROM notifications WHERE user_id=$1'),
      notificationPrefs: (await q('SELECT prefs FROM notification_prefs WHERE user_id=$1'))[0]?.prefs ?? null,
      referrals: await q('SELECT created_at, rewarded_at FROM referrals WHERE referrer_id=$1'),
      ratings: await q('SELECT g.slug, r.value, r.updated_at FROM game_ratings r JOIN games g ON g.id=r.game_id WHERE r.user_id=$1'),
      personalisation: (await q('SELECT personalised, personalisation_reset_at FROM users WHERE id=$1'))[0],
    };
    res.setHeader('Content-Disposition', 'attachment; filename="my-data.json"');
    res.json(data);
  });

  /** Account deletion: requires password; anonymises the user and removes personal data. */
  r.delete('/me', rateLimit('delete-account', 5, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const { password } = parse(z.object({ password: z.string().min(1).max(200) }), req.body);
    const row = await db.query('SELECT password_hash FROM users WHERE id=$1', [u.id]);
    if (!(await verifyPassword(password, row.rows[0]?.password_hash ?? null))) throw badRequest('Password is incorrect');
    let mediaIds: string[] = [];
    await withTx(db, async (tx) => {
      for (const t of ['favourites', 'recent_plays', 'saves', 'save_active_slot', 'password_resets', 'notifications', 'notification_prefs', 'email_verifications', 'mfa_recovery_codes', 'mfa_challenges', 'consent_records', 'analytics_events', 'experiment_assignments', 'support_tickets']) await tx.query(`DELETE FROM ${t} WHERE user_id=$1`, [u.id]);
      await tx.query('DELETE FROM email_outbox WHERE to_addr=(SELECT email FROM users WHERE id=$1)', [u.id]);
      await tx.query('DELETE FROM newsletter_subscriptions WHERE email=(SELECT email FROM users WHERE id=$1)', [u.id]);
      await tx.query('DELETE FROM friendships WHERE user_id=$1 OR friend_id=$1', [u.id]);
      await tx.query('DELETE FROM friend_requests WHERE from_id=$1 OR to_id=$1', [u.id]);
      await tx.query('DELETE FROM blocks WHERE blocker_id=$1 OR blocked_id=$1', [u.id]);
      await tx.query('DELETE FROM friend_challenges WHERE from_id=$1 OR to_id=$1', [u.id]);
      await tx.query('DELETE FROM player_reports WHERE reporter_id=$1', [u.id]);
      await tx.query('UPDATE users SET friend_code=NULL, playing_game_id=NULL, last_seen_at=NULL, equipped_frame=NULL, equipped_title=NULL WHERE id=$1', [u.id]);
      for (const t of ['user_items', 'season_points', 'season_claims', 'event_rsvps', 'poll_votes', 'feature_votes', 'review_votes']) await tx.query(`DELETE FROM ${t} WHERE user_id=$1`, [u.id]);
      // Community writing is removed with the account (SOC-013, GD-015, SOC-014).
      await tx.query("UPDATE forum_threads SET status='removed' WHERE author_id=$1", [u.id]);
      await tx.query("UPDATE forum_posts SET status='removed' WHERE author_id=$1", [u.id]);
      await tx.query("UPDATE game_reviews SET status='removed' WHERE user_id=$1", [u.id]);
      await tx.query("UPDATE feature_ideas SET status='removed' WHERE author_id=$1", [u.id]);
      await tx.query('DELETE FROM content_reports WHERE reporter_id=$1', [u.id]);
      await tx.query("DELETE FROM tournament_entries e USING tournaments t WHERE t.id=e.tournament_id AND t.status='scheduled' AND e.user_id=$1", [u.id]);
      // Teams and clubs (SOC-006, SOC-007): an owned group passes to its longest-serving officer or member, or closes if empty.
      for (const g of (await tx.query<{ id: string }>("SELECT id FROM groups WHERE owner_id=$1 AND status <> 'removed'", [u.id])).rows) {
        const next = (await tx.query<{ user_id: string }>("SELECT user_id FROM group_members WHERE group_id=$1 AND user_id <> $2 ORDER BY array_position(ARRAY['officer','member'], role), joined_at LIMIT 1", [g.id, u.id])).rows[0];
        if (next) {
          await tx.query("UPDATE group_members SET role='owner' WHERE group_id=$1 AND user_id=$2", [g.id, next.user_id]);
          await tx.query('UPDATE groups SET owner_id=$2 WHERE id=$1', [g.id, next.user_id]);
        } else await tx.query("UPDATE groups SET status='removed' WHERE id=$1", [g.id]);
      }
      for (const t of ['group_members', 'follows', 'wishlists', 'game_data', 'push_subscriptions']) await tx.query(`DELETE FROM ${t} WHERE user_id=$1`, [u.id]);
      await tx.query('DELETE FROM creations WHERE author_id=$1', [u.id]);
      await tx.query('DELETE FROM playlists WHERE owner_id=$1', [u.id]);
      await tx.query('UPDATE ad_views SET user_id=NULL WHERE user_id=$1', [u.id]);
      // Nothing renews for a deleted account; payment records are kept (without the account link) for accounting.
      await tx.query("UPDATE subscriptions SET status='canceled', canceled_at=now() WHERE user_id=$1 AND status IN ('pending','active','past_due')", [u.id]);
      await tx.query('DELETE FROM entitlements WHERE user_id=$1', [u.id]);
      // Family (UX-008): child profiles go with the parent account; trusted devices stop working.
      await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE managed_by=$1)', [u.id]);
      await tx.query('DELETE FROM family_settings WHERE user_id IN (SELECT id FROM users WHERE managed_by=$1)', [u.id]);
      await tx.query('UPDATE users SET display_name=NULL, deleted_at=now() WHERE managed_by=$1 AND deleted_at IS NULL', [u.id]);
      await tx.query('UPDATE family_devices SET revoked_at=now() WHERE parent_id=$1 AND revoked_at IS NULL', [u.id]);
      await tx.query('DELETE FROM family_picks WHERE parent_id=$1', [u.id]);
      await tx.query('UPDATE users SET family_pin_hash=NULL WHERE id=$1', [u.id]);
      mediaIds = (await tx.query<{ id: string }>("UPDATE media_shares SET status='removed' WHERE user_id=$1 AND status <> 'removed' RETURNING id", [u.id])).rows.map((m) => m.id);
      await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [u.id]);
      await tx.query('UPDATE users SET email=NULL, username=NULL, display_name=NULL, password_hash=NULL, referral_code=NULL, mfa_secret=NULL, mfa_enabled_at=NULL, country=NULL, age_band=NULL, kind=\'guest\', deleted_at=now() WHERE id=$1', [u.id]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target) VALUES ($1,'account.delete',$2)", [u.id, `user:${u.id}`]);
    });
    for (const id of mediaIds) await unlink(join(config.mediaDir, id)).catch(() => undefined); // shared files go too (SOC-016)
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  });

  /** Quests (GAM-006): daily, weekly and monthly goals measured from finished games. */
  r.get('/me/quests', async (req, res) => {
    const u = requireUser(req);
    const today = new Date().toISOString().slice(0, 10);
    const f = featuredAchievement(today);
    const a = await db.query('SELECT a.id, a.name, a.description, g.slug AS game_slug, EXISTS (SELECT 1 FROM user_achievements ua WHERE ua.user_id=$2 AND ua.achievement_id=a.id) AS unlocked FROM achievements a LEFT JOIN games g ON g.id=a.game_id WHERE a.id=$1', [f, u.id]);
    res.json({ quests: await questsFor(db, u.id), featuredAchievement: a.rows[0] ? { ...a.rows[0], bonusXp: rewardRules.featuredBonusXp } : null });
  });

  r.post('/me/quests/:id/claim', rateLimit('quest-claim', 30, 60_000), async (req, res) => {
    const u = requireUser(req);
    const id = parse(z.string().regex(/^[a-z0-9-]{2,40}$/), req.params.id);
    const out = await withTx(db, async (tx) => {
      await tx.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [u.id]);
      return claimQuest(tx, u.id, id);
    });
    if ('error' in out) throw badRequest(out.error === 'unknown' ? 'That quest is not active right now' : 'That quest is not complete yet');
    res.json({ xpAwarded: out.xp, coinsAwarded: out.coins ?? 0, alreadyClaimed: out.xp === 0 });
  });

  /** Play streak and daily visit (GAM-005). Non-punitive: nothing is lost when a streak ends. */
  r.get('/me/streak', async (req, res) => {
    const u = requireUser(req);
    const today = new Date().toISOString().slice(0, 10);
    const visit = await db.query('SELECT 1 FROM reward_ledger WHERE idempotency_key=$1', [`visit:${u.id}:${today}`]);
    res.json({ ...(await streakFor(db, u.id)), visitRewardClaimed: !!visit.rowCount, visitXp: rewardRules.visitXp });
  });

  /** Notifications centre (DIS-004 / OPS-006). */
  r.get('/me/notifications', rateLimit('notifications', 120, 60_000), async (req, res) => {
    const u = requireUser(req);
    const [items, unread] = await Promise.all([
      db.query('SELECT id, kind, title, body, link, created_at, read_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 30', [u.id]),
      db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [u.id]),
    ]);
    res.json({ items: items.rows.map((n) => ({ ...n, id: String(n.id) })), unread: unread.rows[0].n });
  });

  r.post('/me/notifications/read', rateLimit('notifications-read', 60, 60_000), async (req, res) => {
    const u = requireUser(req);
    const body = parse(z.object({ ids: z.array(z.string().regex(/^\d{1,18}$/)).max(100).optional() }), req.body ?? {});
    if (body.ids?.length) await db.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL AND id = ANY($2::bigint[])', [u.id, body.ids]);
    else await db.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [u.id]);
    res.status(204).end();
  });

  r.get('/me/notification-prefs', async (req, res) => {
    const u = requireUser(req);
    res.json(await prefsFor(db, u.id));
  });

  r.put('/me/notification-prefs', rateLimit('notification-prefs', 30, 60_000), async (req, res) => {
    const u = requireUser(req);
    const body = parse(notificationPrefsSchema.partial(), req.body);
    if (body.emailDigest && u.kind === 'guest') throw badRequest('Create an account to get email updates');
    const prefs = { ...(await prefsFor(db, u.id)), ...body };
    await db.query('INSERT INTO notification_prefs(user_id,prefs,updated_at) VALUES ($1,$2,now()) ON CONFLICT (user_id) DO UPDATE SET prefs=$2, updated_at=now()', [u.id, prefs]);
    res.json(prefs);
  });

  /** Invite friends (GAM-010). Registered players only; rewards are XP after the friend plays. */
  r.get('/me/referral', async (req, res) => {
    const u = requirePlayer(req);
    const code = await referralCodeFor(db, u.id);
    const stats = await db.query('SELECT count(*)::int AS joined, count(rewarded_at)::int AS rewarded FROM referrals WHERE referrer_id=$1', [u.id]);
    res.json({ code, path: `/register?ref=${code}`, joined: stats.rows[0].joined, rewarded: stats.rows[0].rewarded,
      rules: { xp: rewardRules.referralXp, gamesNeeded: rewardRules.referralGamesNeeded, monthlyCap: rewardRules.referralMonthlyCap } });
  });

  /**
   * Privacy choices (SEC-013). Strictly necessary storage is always on; analytics and marketing are off until chosen.
   * Signed-in and guest choices are recorded (append-only) with the policy version, so we can show what was agreed and when.
   */
  r.get('/me/consent', async (req, res) => {
    const u = requireUser(req);
    const row = (await db.query('SELECT analytics, marketing, ads, policy_version, created_at FROM consent_records WHERE user_id=$1 ORDER BY id DESC LIMIT 1', [u.id])).rows[0];
    res.json(row ? { analytics: row.analytics, marketing: row.marketing, ads: row.ads, policyVersion: row.policy_version, decidedAt: row.created_at, current: row.policy_version === CONSENT_POLICY_VERSION }
      : { analytics: false, marketing: false, ads: false, policyVersion: null, decidedAt: null, current: false });
  });
  r.put('/me/consent', rateLimit('consent', 20, 60_000), async (req, res) => {
    const u = requireUser(req);
    const body = parse(z.object({ analytics: z.boolean(), marketing: z.boolean(), ads: z.boolean().default(false) }), req.body);
    await db.query('INSERT INTO consent_records(user_id,analytics,marketing,ads,policy_version) VALUES ($1,$2,$3,$4,$5)', [u.id, body.analytics, body.marketing, body.ads, CONSENT_POLICY_VERSION]);
    // Withdrawing ad consent unlinks past ad views from the account (MON-002); rewarded views keep their link only for the reward record.
    if (!body.ads) await db.query('UPDATE ad_views SET user_id=NULL WHERE user_id=$1 AND rewarded_xp = 0', [u.id]);
    // Withdrawing analytics consent also erases the analytics events already collected (ANA-001).
    const erased = body.analytics ? 0 : (await db.query('DELETE FROM analytics_events WHERE user_id=$1', [u.id])).rowCount ?? 0;
    res.json({ ...body, policyVersion: CONSENT_POLICY_VERSION, erasedEvents: erased });
  });

  /** Profile settings (USR-014): built-in avatars only (no uploads to moderate), country, language and leaderboard privacy. */
  r.get('/me/settings', async (req, res) => {
    const u = requirePlayer(req);
    const row = (await db.query('SELECT display_name, avatar, country, locale, show_on_leaderboards, age_band, email, email_verified_at, mfa_enabled_at FROM users WHERE id=$1', [u.id])).rows[0];
    res.json({ displayName: row.display_name, avatar: row.avatar, country: row.country, locale: row.locale, showOnLeaderboards: row.show_on_leaderboards, ageBand: row.age_band,
      email: row.email, emailVerified: !!row.email_verified_at, mfaEnabled: !!row.mfa_enabled_at, avatars: AVATARS, locales: LOCALES });
  });

  r.patch('/me/settings', rateLimit('settings', 30, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const body = parse(z.object({
      displayName: z.string().trim().min(1).max(40).optional(),
      avatar: z.enum(AVATARS).optional(),
      country: z.string().regex(/^[A-Z]{2}$/).nullable().optional(),
      locale: z.enum(LOCALES).optional(),
      showOnLeaderboards: z.boolean().optional(),
    }), req.body);
    const cols: Record<string, string> = { displayName: 'display_name', avatar: 'avatar', country: 'country', locale: 'locale', showOnLeaderboards: 'show_on_leaderboards' };
    for (const [k, v] of Object.entries(body)) if (v !== undefined) await db.query(`UPDATE users SET ${cols[k]}=$2 WHERE id=$1`, [u.id, v]);
    res.status(204).end();
  });

  /** Two-step sign-in (USR-013). Setup returns a secret for the authenticator app; it is only active after a correct code. */
  r.post('/me/mfa/setup', rateLimit('mfa', 10, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const row = (await db.query('SELECT email, mfa_enabled_at FROM users WHERE id=$1', [u.id])).rows[0];
    if (row.mfa_enabled_at) throw badRequest('Two-step sign-in is already on');
    const secret = newSecret();
    await db.query('UPDATE users SET mfa_secret=$2, mfa_last_step=NULL WHERE id=$1', [u.id, sealSecret(secret)]);
    const b32 = base32Encode(secret);
    res.json({ secret: b32, otpauthUri: otpauthUri(b32, row.email ?? u.username ?? 'player') });
  });

  r.post('/me/mfa/enable', rateLimit('mfa', 10, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
    const codes = await withTx(db, async (tx) => {
      const row = (await tx.query('SELECT mfa_secret, mfa_enabled_at FROM users WHERE id=$1 FOR UPDATE', [u.id])).rows[0];
      if (!row.mfa_secret || row.mfa_enabled_at) throw badRequest('Start setup first');
      const step = verifyTotp(openSecret(row.mfa_secret), code, null);
      if (step === null) throw badRequest('That code is not right. Check the time on your device and try again.');
      await tx.query('UPDATE users SET mfa_enabled_at=now(), mfa_last_step=$2 WHERE id=$1', [u.id, step]);
      await tx.query('DELETE FROM mfa_recovery_codes WHERE user_id=$1', [u.id]);
      const list = recoveryCodes();
      for (const c of list) await tx.query('INSERT INTO mfa_recovery_codes(user_id,code_hash) VALUES ($1,$2)', [u.id, sha256(c)]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target) VALUES ($1,'mfa.enable',$2)", [u.id, `user:${u.id}`]);
      return list;
    });
    res.json({ enabled: true, recoveryCodes: codes });
  });

  r.post('/me/mfa/disable', rateLimit('mfa', 10, 60_000), async (req, res) => {
    const u = requirePlayer(req);
    const body = parse(z.object({ password: z.string().min(1).max(200), code: z.string().regex(/^\d{6}$/) }), req.body);
    await withTx(db, async (tx) => {
      const row = (await tx.query('SELECT password_hash, mfa_secret, mfa_last_step, mfa_enabled_at FROM users WHERE id=$1 FOR UPDATE', [u.id])).rows[0];
      if (!row.mfa_enabled_at) throw badRequest('Two-step sign-in is not on');
      if (!(await verifyPassword(body.password, row.password_hash))) throw badRequest('Password is incorrect');
      if (verifyTotp(openSecret(row.mfa_secret), body.code, row.mfa_last_step === null ? null : Number(row.mfa_last_step)) === null) throw badRequest('That code is not right');
      await tx.query('UPDATE users SET mfa_secret=NULL, mfa_enabled_at=NULL, mfa_last_step=NULL WHERE id=$1', [u.id]);
      await tx.query('DELETE FROM mfa_recovery_codes WHERE user_id=$1', [u.id]);
      await tx.query("INSERT INTO audit_logs(actor_id,action,target) VALUES ($1,'mfa.disable',$2)", [u.id, `user:${u.id}`]);
    });
    res.status(204).end();
  });

  r.post('/games/:slug/reports', rateLimit('report', 10, 60_000), async (req, res) => {
    const body = parse(z.object({ kind: z.enum(['broken', 'performance', 'controls', 'content', 'copyright', 'other']), message: z.string().trim().min(3).max(1000) }), req.body);
    const out = await db.query<{ id: string }>('INSERT INTO reports(game_id,user_id,kind,message) VALUES ($1,$2,$3,$4) RETURNING id', [await gameId(req.params.slug as string), req.user?.id ?? null, body.kind, body.message]);
    res.status(201).json({ id: out.rows[0]!.id, message: 'Thanks. Our team reviews every report.' });
  });

  return r;
}
