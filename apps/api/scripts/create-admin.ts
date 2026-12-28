/**
 * Run on the server only (infrastructure/production/create-admin.sh). The password is random and printed once.
 *   tsx scripts/create-admin.ts you@example.com
 */
import { z } from 'zod';
import { config } from '../src/config';
import { createPool } from '../src/db';
import { createAdmin } from '../src/services/createAdmin';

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
