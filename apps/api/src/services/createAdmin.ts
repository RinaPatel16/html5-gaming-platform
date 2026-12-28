import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import { withTx } from '../db';
import { hashPassword } from '../security';

/**
 * Creates the admin account, or recovers it. For an account that already exists, whoever holds it now loses access:
 * it gets a new password, every session ends and two-step sign-in must be set up again.
 */
export async function createAdmin(db: pg.Pool, rawEmail: string, password = randomBytes(18).toString('base64url')): Promise<{ email: string; password: string; created: boolean }> {
  const email = z.string().trim().toLowerCase().email().max(254).parse(rawEmail);
  const hash = await hashPassword(password);
  return withTx(db, async (tx) => {
    const found = (await tx.query<{ id: string }>('SELECT id FROM users WHERE email=$1 AND deleted_at IS NULL FOR UPDATE', [email])).rows[0];
    let id = found?.id;
    if (id) {
      await tx.query(`UPDATE users SET role='admin', password_hash=$2, auth_source='password', email_verified_at=COALESCE(email_verified_at, now()),
        mfa_secret=NULL, mfa_enabled_at=NULL, mfa_last_step=NULL, suspended_at=NULL, suspended_until=NULL, suspend_reason=NULL WHERE id=$1`, [id, hash]);
      await tx.query('UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]);
      for (const t of ['mfa_recovery_codes', 'mfa_challenges', 'password_resets']) await tx.query(`DELETE FROM ${t} WHERE user_id=$1`, [id]);
    } else {
      id = (await tx.query<{ id: string }>(`INSERT INTO users(kind,email,username,display_name,password_hash,role,age_band,email_verified_at)
        VALUES ('player',$1,$2,'Joyloop team',$3,'admin','18+',now()) RETURNING id`, [email, `staff_${randomBytes(4).toString('hex')}`, hash])).rows[0]!.id;
    }
    await tx.query("INSERT INTO audit_logs(actor_id,action,target,details) VALUES (NULL,'admin.create',$1,$2)",
      [`user:${id}`, { reason: 'Created or recovered from the server settings or command line', existing: !!found }]);
    return { email, password, created: !found };
  });
}

/** Hosts without a command line (Render's free plan): makes the first admin from the settings. Does nothing once one exists. */
export async function ensureFirstAdmin(db: pg.Pool, email = process.env.ADMIN_EMAIL, password = process.env.ADMIN_PASSWORD): Promise<boolean> {
  if (!email || !password) return false;
  if (password.length < 16) throw new Error('ADMIN_PASSWORD must be at least 16 characters');
  if ((await db.query("SELECT 1 FROM users WHERE role='admin' AND deleted_at IS NULL LIMIT 1")).rowCount) return false;
  await createAdmin(db, email, password);
  return true;
}
