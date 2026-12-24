import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import type pg from 'pg';
import { setup, guest, auth } from './helpers';
import { hashPassword } from '../src/security';
import { signPartnerToken, normalisePhone } from '../src/services/phone';
import { clearTenantCache } from '../src/services/tenants';

let pool: pg.Pool; let app: Express; let admin: string;
const H = { 'x-h5-client': 'web' };
const lastCode = async (phone: string) => /(\d{6})/.exec((await pool.query('SELECT body FROM sms_outbox WHERE phone=$1 ORDER BY created_at DESC LIMIT 1', [phone])).rows[0]?.body ?? '')?.[1] ?? '';
const flag = (key: string, on: boolean) => pool.query('UPDATE feature_flags SET enabled=$2 WHERE key=$1', [key, on]);
async function player(name: string, birthYear = 1990) {
  const g = await guest(app);
  const r = await request(app).post('/api/v1/auth/register').set(H).set(auth(g.token)).send({ birthYear, email: `${name}@example.com`, password: 'a long enough password', username: name }).expect(201);
  return r.body.token as string;
}
beforeAll(async () => {
  ({ pool, app } = await setup());
  await pool.query("INSERT INTO users(kind,email,username,display_name,password_hash,role) VALUES ('player','phadm@example.com','phadm','Ph Adm',$1,'admin')", [await hashPassword('staff password 123')]);
  admin = (await request(app).post('/api/v1/auth/login').set(H).send({ email: 'phadm@example.com', password: 'staff password 123' }).expect(200)).body.token;
});
afterAll(async () => { await flag('phone-login', false); await flag('carrier-billing', false); await pool.query('DELETE FROM tenants'); clearTenantCache(); await pool.end(); });

describe('USR-011: phone sign-in', () => {
  it('a player verifies a phone, then signs in with a one-time code; codes are limited and single use', async () => {
    const tok = await player('phoneuser');
    const phone = '+919876543210';
    await request(app).post('/api/v1/me/phone/start').set(H).set(auth(tok)).send({ phone }).expect(404); // flag off
    await flag('phone-login', true);
    await request(app).post('/api/v1/me/phone/start').set(H).set(auth(tok)).send({ phone: '98765' }).expect(400);
    expect((await request(app).post('/api/v1/me/phone/start').set(H).set(auth(tok)).send({ phone: '+91 98765 43210' }).expect(202)).body.to).toBe('+91••••••••10');
    const code = await lastCode(phone);
    expect(code).toMatch(/^\d{6}$/);
    await request(app).post('/api/v1/me/phone/verify').set(H).set(auth(tok)).send({ phone, code: code === '000000' ? '111111' : '000000' }).expect(400);
    await request(app).post('/api/v1/me/phone/verify').set(H).set(auth(tok)).send({ phone, code }).expect(200);
    await request(app).post('/api/v1/me/phone/verify').set(H).set(auth(tok)).send({ phone, code }).expect(400); // used
    expect((await request(app).get('/api/v1/me/phone').set(auth(tok)).expect(200)).body.phone.masked).toBe('+91••••••••10');
    // Someone else cannot add the same number.
    const other = await player('phoneother');
    await request(app).post('/api/v1/me/phone/start').set(H).set(auth(other)).send({ phone }).expect(409);

    // Sign in: an unknown number gets the same answer but no code.
    await request(app).post('/api/v1/auth/phone/start').set(H).send({ phone: '+15550001111' }).expect(202);
    expect(await lastCode('+15550001111')).toBe('');
    await pool.query("DELETE FROM phone_codes WHERE phone=$1", [phone]); // reset the per-number limit used above
    await request(app).post('/api/v1/auth/phone/start').set(H).send({ phone }).expect(202);
    const login = await lastCode(phone);
    // Five wrong tries end the code.
    for (let i = 0; i < 5; i++) await request(app).post('/api/v1/auth/phone/verify').set(H).send({ phone, code: String((Number(login) + 1 + i) % 1_000_000).padStart(6, '0') }).expect(401);
    await request(app).post('/api/v1/auth/phone/verify').set(H).send({ phone, code: login }).expect(401);
    await request(app).post('/api/v1/auth/phone/start').set(H).send({ phone }).expect(202);
    const ok = (await request(app).post('/api/v1/auth/phone/verify').set(H).send({ phone, code: await lastCode(phone) }).expect(200)).body;
    expect(ok.user.username).toBe('phoneuser');
    // Per-number limit: 3 codes in 10 minutes.
    await request(app).post('/api/v1/auth/phone/start').set(H).send({ phone }).expect(202);
    await request(app).post('/api/v1/auth/phone/start').set(H).send({ phone }).expect(429);
    expect(normalisePhone('+1 (555) 000-1111')).toBe('+15550001111');
    // Staff can read the test outbox.
    expect((await request(app).get('/api/v1/admin/sms-outbox').set(auth(admin)).expect(200)).body.items.length).toBeGreaterThan(0);
    await request(app).get('/api/v1/admin/sms-outbox').set(auth(tok)).expect(403);
  });
});

describe('I18N-003: partner sign-in and carrier billing adapters', () => {
  it('a partner signs a short-lived assertion: a new linked account, then the same account; replays, bad signatures and under-13s are refused', async () => {
    await request(app).post('/api/v1/admin/tenants').set(H).set(auth(admin)).send({ slug: 'telco', name: 'Telco Games', hosts: ['telco.localhost:3000'], status: 'active', reason: 'sso test' }).expect(201);
    const secret = (await request(app).post('/api/v1/admin/tenants/telco/sso-secret').set(H).set(auth(admin)).send({ reason: 'partner onboarding' }).expect(200)).body.secret as string;
    clearTenantCache();
    const now = Math.floor(Date.now() / 1000);
    const claims = (extra: object = {}) => ({ iss: 'telco', sub: 'subscriber-42', birthYear: 1985, name: 'Asha', iat: now, exp: now + 120, jti: randomUUID(), ...extra });
    const first = (await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(claims(), secret) }).expect(200)).body;
    expect(first.user.displayName).toBe('Asha');
    const again = (await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(claims(), secret) }).expect(200)).body;
    expect(again.user.id).toBe(first.user.id);
    const c = claims();
    await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(c, secret) }).expect(200);
    await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(c, secret) }).expect(401); // replay
    await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(claims(), 'wrong secret') }).expect(401);
    await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(claims({ exp: now - 1 }), secret) }).expect(401);
    await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(claims({ exp: now + 3600 }), secret) }).expect(401); // too long-lived
    await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(claims({ iss: 'other' }), secret) }).expect(401);
    await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(claims({ sub: 'kid-1', birthYear: new Date().getUTCFullYear() - 9 }), secret) }).expect(403);
    const teen = (await request(app).post('/api/v1/auth/partner-sso').set(H).send({ tenant: 'telco', token: signPartnerToken(claims({ sub: 'teen-1', birthYear: new Date().getUTCFullYear() - 15 }), secret) }).expect(200)).body;
    expect((await pool.query('SELECT age_band, presence FROM users WHERE id=$1', [teen.user.id])).rows[0]).toEqual({ age_band: '13-15', presence: 'nobody' });
    expect((await pool.query("SELECT details FROM audit_logs WHERE action='tenant.sso_secret' AND target='tenant:telco'")).rows[0].details.reason).toBe('partner onboarding');
  });

  it('carrier billing (test adapter) pays a Premium test checkout after a code to the phone', async () => {
    await pool.query("UPDATE feature_flags SET enabled=true WHERE key='subscriptions'");
    const before = (await pool.query("SELECT active, price_minor, currency FROM plans WHERE id='premium-monthly'")).rows[0];
    await pool.query("UPDATE plans SET price_minor=9900, currency='INR', active=true WHERE id='premium-monthly'");
    const tok = await player('carrierbuyer');
    const co = (await request(app).post('/api/v1/me/subscription').set(H).set(auth(tok)).send({ planId: 'premium-monthly' }).expect(201)).body;
    const ref = co.checkoutUrl.split('/').pop();
    const phone = '+447700900123';
    await request(app).post(`/api/v1/payments/test/checkout/${ref}/carrier/start`).set(H).set(auth(tok)).send({ phone }).expect(404); // flag off
    await flag('carrier-billing', true);
    await request(app).post(`/api/v1/payments/test/checkout/${ref}/carrier/start`).set(H).set(auth(tok)).send({ phone }).expect(202);
    const code = await lastCode(phone);
    expect((await pool.query('SELECT body FROM sms_outbox WHERE phone=$1 ORDER BY created_at DESC LIMIT 1', [phone])).rows[0].body).toContain('no money moves');
    await request(app).post(`/api/v1/payments/test/checkout/${ref}/carrier/confirm`).set(H).set(auth(await player('carrierthief'))).send({ phone, code }).expect(400);
    const paid = (await request(app).post(`/api/v1/payments/test/checkout/${ref}/carrier/confirm`).set(H).set(auth(tok)).send({ phone, code }).expect(200)).body;
    expect(paid).toMatchObject({ outcome: 'paid', method: 'carrier' });
    expect((await request(app).get('/api/v1/me/subscription').set(auth(tok)).expect(200)).body.subscription.status).toBe('active');
    await pool.query("UPDATE feature_flags SET enabled=false WHERE key='subscriptions'");
    await pool.query("UPDATE plans SET price_minor=$1, currency=$2, active=$3 WHERE id='premium-monthly'", [before.price_minor, before.currency, before.active]);
  });
});
