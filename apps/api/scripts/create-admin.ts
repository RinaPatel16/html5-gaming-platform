/**
 * Creates the admin account, or recovers it. Run on the server only (infrastructure/production/create-admin.sh).
 * The password is random and printed once. For an account that already exists, whoever holds it now loses access:
 * it gets a new password, every session ends and two-step sign-in must be set up again.
 *   tsx scripts/create-admin.ts you@example.com
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { z } from 'zod';
import { config } from '../src/config';
import { createPool, withTx } from '../src/db';
import { hashPassword } from '../src/security';

export async function createAdmin(db: pg.Pool, rawEmail: string): Promise<{ email: string; password: string; created: boolean }> {
  const email = z.string().trim().toLowerCase().email().max(254).parse(rawEmail);
  const password = randomBytes(18).toString('base64url');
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
      [`user:${id}`, { reason: 'Created or recovered from the server command line', existing: !!found }]);
    return { email, password, created: !found };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pool = createPool();
  createAdmin(pool, process.argv[2] ?? '')
    .then((a) => console.log(`${a.created ? 'Admin account created.' : 'This account already existed. It is now an admin with a new password, and it was signed out everywhere.'}

  Sign in at: ${config.webOrigin}/login
  Email:      ${a.email}
  Password:   ${a.password}

Save the password in a password manager now: it is not shown again.
After signing in, turn on two-step sign-in in your profile. The admin pages stay closed until you do.`))
    .catch((e) => { console.error(e instanceof z.ZodError ? 'Give a valid email address.' : e); process.exitCode = 1; })
    .finally(() => pool.end());
}
