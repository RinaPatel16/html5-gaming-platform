import type pg from 'pg';
import { config } from '../config';
import { captureError } from '../logger';
import { sendMail } from './mailer';
import { DEFAULT_NOTIFICATION_PREFS, inQuietHours, notificationPrefsSchema } from './engagement';

/**
 * Weekly email digest (OPS-006). Opt-in only, registered accounts with an email, at most once per 7 days,
 * never during the player's quiet hours, and only when there is something unread to say.
 * Returns the number of emails queued.
 */
export async function sendDigests(db: pg.Pool, now = new Date()): Promise<number> {
  const due = await db.query<{ user_id: string; prefs: unknown; email: string; display_name: string | null }>(
    `SELECT p.user_id, p.prefs, u.email, u.display_name FROM notification_prefs p JOIN users u ON u.id=p.user_id
     WHERE (p.prefs->>'emailDigest')::boolean IS TRUE AND u.kind <> 'guest' AND u.deleted_at IS NULL AND u.email IS NOT NULL AND u.email_verified_at IS NOT NULL
       AND (p.last_digest_at IS NULL OR p.last_digest_at < $1::timestamptz - interval '7 days') LIMIT 200`, [now]);
  let sent = 0;
  for (const row of due.rows) {
    const parsed = notificationPrefsSchema.partial().safeParse(row.prefs);
    const prefs = { ...DEFAULT_NOTIFICATION_PREFS, ...(parsed.success ? parsed.data : {}) };
    if (inQuietHours(prefs, now)) continue;
    const unread = await db.query<{ title: string; link: string | null }>(
      'SELECT title, link FROM notifications WHERE user_id=$1 AND read_at IS NULL ORDER BY id DESC LIMIT 10', [row.user_id]);
    // Claim the slot first so a second instance can't send the same digest.
    const claim = await db.query(`UPDATE notification_prefs SET last_digest_at=$2 WHERE user_id=$1
      AND (last_digest_at IS NULL OR last_digest_at < $2::timestamptz - interval '7 days')`, [row.user_id, now]);
    if (!claim.rowCount || !unread.rowCount) continue;
    const lines = unread.rows.map((n) => `- ${n.title}${n.link ? ` (${config.webOrigin}${n.link})` : ''}`).join('\n');
    await sendMail(db, {
      to: row.email, template: 'weekly_digest', subject: `Your week on ${config.brandName}`,
      text: `Hi ${row.display_name ?? 'there'},\n\nHere's what happened since your last visit:\n\n${lines}\n\nYou get this because you turned on the weekly email in your notification settings. Turn it off any time: ${config.webOrigin}/notifications\n`,
    });
    sent++;
  }
  return sent;
}

export function startDigestJob(db: pg.Pool, everyMs = 3600_000) {
  const t = setInterval(() => { sendDigests(db).catch((e) => captureError(e, { job: 'digest' })); }, everyMs);
  t.unref();
  return t;
}
