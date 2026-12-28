import nodemailer from 'nodemailer';
import type pg from 'pg';
import { config } from '../config';
import { log } from '../logger';

/** `secrets` are blanked in the stored copy when the email is really delivered, so staff can't read reset links. */
export interface Mail { to: string; template: string; subject: string; text: string; secrets?: string[] }

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;
function smtp() {
  if (!config.smtpUrl) return null;
  transport ??= nodemailer.createTransport(config.smtpUrl);
  return transport;
}

/**
 * Sends an email. Every message is recorded in email_outbox (for support and local testing).
 * Without SMTP_URL the message is only logged ("logged" status), which is how local development works.
 * Delivery failures are recorded, never thrown to the caller, so they can't reveal whether an account exists.
 */
export async function sendMail(db: pg.Pool, mail: Mail): Promise<void> {
  const t = smtp();
  const row = await db.query<{ id: string }>(
    'INSERT INTO email_outbox(to_addr, template, subject, body, transport) VALUES ($1,$2,$3,$4,$5) RETURNING id',
    [mail.to, mail.template, mail.subject, t ? redact(mail.text, mail.secrets) : mail.text, t ? 'smtp' : 'log']);
  const id = row.rows[0]!.id;
  if (!t) {
    if (!config.isProd && process.env.NODE_ENV !== 'test' && !process.env.VITEST) console.log(`[mail:outbox #${id}] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    await db.query("UPDATE email_outbox SET status='logged' WHERE id=$1", [id]);
    return;
  }
  try {
    await t.sendMail({ from: config.mailFrom, to: mail.to, subject: mail.subject, text: mail.text });
    await db.query("UPDATE email_outbox SET status='sent', sent_at=now() WHERE id=$1", [id]);
  } catch (e) {
    log.error('email not delivered', { template: mail.template, error: String((e as Error).message).slice(0, 500) });
    await db.query("UPDATE email_outbox SET status='failed', error=$2 WHERE id=$1", [id, String((e as Error).message).slice(0, 500)]);
  }
}

export function redact(text: string, secrets: string[] = []) {
  return secrets.reduce((t, s) => (s ? t.split(s).join('[redacted]') : t), text);
}
