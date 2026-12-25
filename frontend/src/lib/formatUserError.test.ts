import { describe, expect, it } from 'vitest';
import { formatNetworkOrUserError, formatUserError } from './formatUserError';
import { NetworkGuardError } from './networkGuard';

describe('formatUserError', () => {
  it('formats network guard errors calmly in the active locale', () => {
    expect(formatNetworkOrUserError(new TypeError('Failed to fetch'))).toBe('You are currently offline. Your changes are safely saved locally.');
    expect(formatNetworkOrUserError(new NetworkGuardError('captive_portal'))).toContain('campus or hotel Wi-Fi');
  });

  it('never leaks HTML error pages or raw HTTP status suffixes', () => {
    expect(formatUserError(502, '<html><body>Bad Gateway</body></html>')).toBe('The service is temporarily unavailable. Try again shortly.');
    expect(formatUserError(500, '<!DOCTYPE html><html></html>')).toBe('The service is temporarily unavailable. Try again shortly.');
    expect(formatUserError(undefined, '  <div>oops</div>')).toBe('The service is temporarily unavailable. Try again shortly.');
    expect(formatUserError(503, 'plain text')).toBe('The service is temporarily unavailable. Try again shortly.');
    expect(formatUserError(504, '')).toBe('The service is temporarily unavailable. Try again shortly.');
    expect(formatUserError(500, '')).toBe('The request failed. Try again shortly.');
    expect(formatUserError(404, '')).toBe('The request failed. Try again shortly.');
  });

  it('maps auth and rate limit statuses', () => {
    expect(formatUserError(401, '')).toBe('Your session has expired. Sign in again.');
    expect(formatUserError(429, '{"detail":"slow"}')).toBe('slow');
    expect(formatUserError(429, '{"message":"later"}')).toBe('later');
    expect(formatUserError(429, '{"detail":{"message":"nested later"}}')).toBe('nested later');
    expect(formatUserError(429, '')).toBe('Too many requests. Try again in a moment.');
  });

  it('uses a short JSON detail or message and caps the length', () => {
    expect(formatUserError(400, '{"detail":"手机号格式错误"}')).toBe('手机号格式错误');
    expect(formatUserError(400, { message: '验证码已过期' })).toBe('验证码已过期');
    expect(formatUserError(400, 'x'.repeat(300)).length).toBeLessThanOrEqual(120);
    expect(formatUserError(undefined, '')).toBe('Check your connection and try again.');
  });

  it('extracts nested FastAPI detail and message values', () => {
    expect(formatUserError(400, { detail: { detail: 'specific', message: 'general' } })).toBe('specific');
    expect(formatUserError(400, { detail: { message: 'general' } })).toBe('general');
  });
});
