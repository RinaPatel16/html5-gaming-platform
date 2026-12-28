import { describe, expect, it } from 'vitest';
import { smtpUrlProblem } from '../src/config';

describe('SMTP_URL check', () => {
  it('accepts whole mail server lines', () => {
    expect(smtpUrlProblem('smtp://me%40example.test:key@mail.example.test:2525?requireTLS=true')).toBeNull();
    expect(smtpUrlProblem('smtps://me:key@mail.example.test')).toBeNull();
  });

  it('refuses anything else without repeating it', () => {
    for (const bad of ['only-the-key-123', 'https://only-the-key-123.example.test', 'smtp:only-the-key-123', 'smtp://']) {
      expect(smtpUrlProblem(bad)).toMatch(/must be a whole line/);
      expect(smtpUrlProblem(bad)).not.toContain('only-the-key-123');
    }
  });
});
