/** Signs in to the mail server in SMTP_URL without sending anything, so a wrong app password shows up at setup. */
import nodemailer from 'nodemailer';
import { config } from '../src/config';

if (!config.smtpUrl) throw new Error('SMTP_URL is not set');
try {
  await nodemailer.createTransport(config.smtpUrl).verify();
  console.log('Email works: the mail server accepted the sign-in.');
} catch (e) {
  console.error(`The mail server refused: ${(e as Error).message}`);
  process.exitCode = 1;
}
